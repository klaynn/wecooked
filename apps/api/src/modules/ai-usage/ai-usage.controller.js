const { asyncHandler } = require('../../shared/http/async-handler');
const { sendSuccess } = require('../../shared/http/response');
const aiUsageService = require('./ai-usage.service');

const getUsage = asyncHandler(async (req, res) => {
  sendSuccess(res, await aiUsageService.getUsage(req.auth));
});

module.exports = { getUsage };
