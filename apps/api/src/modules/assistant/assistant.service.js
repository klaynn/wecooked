const { loadEnv } = require('../../config/env');
const { AppError } = require('../../shared/errors/app-error');
const openAiProvider = require('./openai.provider');
const {
  OFF_TOPIC_REPLY,
  SCOPE_CLASSIFIER_INSTRUCTIONS,
  isObviouslyOffTopic,
  buildScopeContext,
  parseScopeVerdict,
} = require('./assistant-scope');

function notConfiguredError() {
  return new AppError('The cooking assistant is not configured.', {
    statusCode: 503,
    code: 'ASSISTANT_NOT_CONFIGURED',
  });
}

// The assistant stays free of persistence: whoever wires the API registers a usage
// listener here (see routes/v1.routes.js) and is told about each billable provider call.
let usageListener = null;
function setUsageListener(listener) {
  usageListener = typeof listener === 'function' ? listener : null;
}

function createAssistantService({
  getConfig = () => loadEnv().openai,
  requestReply = openAiProvider.requestAssistantReply,
  log = (entry) => console.info(entry),
  now = Date.now,
  recordUsage = (entry) => usageListener?.(entry),
} = {}) {
  // Usage bookkeeping must never break or slow a chat reply.
  const spend = (feature) => {
    Promise.resolve().then(() => recordUsage({ feature, credits: 1 })).catch(() => {});
  };
  return async function chat(messages) {
    const startedAt = now();
    let failureCategory;
    try {
      const config = getConfig();
      if (!config.apiKey || !config.model) {
        failureCategory = 'not_configured';
        throw notConfiguredError();
      }
      const lastUser = messages.at(-1)?.content;
      if (isObviouslyOffTopic(lastUser)) {
        log({ event: 'assistant.chat', outcome: 'refused', reason: 'blocklist', latencyMs: Math.max(0, now() - startedAt) });
        return OFF_TOPIC_REPLY;
      }
      const verdict = await requestReply({
        apiKey: config.apiKey,
        model: config.model,
        messages: buildScopeContext(messages),
        instructions: SCOPE_CLASSIFIER_INSTRUCTIONS,
        maxOutputTokens: 200,
      });
      spend('Assistant scope check');
      if (!parseScopeVerdict(verdict)) {
        log({ event: 'assistant.chat', outcome: 'refused', reason: 'classifier', latencyMs: Math.max(0, now() - startedAt) });
        return OFF_TOPIC_REPLY;
      }
      const reply = await requestReply({
        apiKey: config.apiKey,
        model: config.model,
        messages,
      });
      spend('Cooking assistant');
      log({ event: 'assistant.chat', outcome: 'success', latencyMs: Math.max(0, now() - startedAt) });
      return reply;
    } catch (error) {
      if (!failureCategory) {
        failureCategory = error?.code === 'ASSISTANT_TIMEOUT' ? 'timeout' : 'provider_unavailable';
      }
      log({
        event: 'assistant.chat',
        outcome: 'failure',
        latencyMs: Math.max(0, now() - startedAt),
        category: failureCategory,
      });
      if (
        error instanceof AppError &&
        ['ASSISTANT_NOT_CONFIGURED', 'ASSISTANT_TIMEOUT', 'ASSISTANT_UNAVAILABLE'].includes(error.code)
      ) {
        throw error;
      }
      throw new AppError('The cooking assistant is temporarily unavailable.', {
        statusCode: 503,
        code: 'ASSISTANT_UNAVAILABLE',
      });
    }
  };
}

const chat = createAssistantService();

module.exports = { createAssistantService, chat, setUsageListener };
