const { asyncHandler } = require('../../shared/http/async-handler');
const { sendSuccess } = require('../../shared/http/response');
const service = require('./catalog-insights.service');

const getSubstitutionGaps = asyncHandler(async (req, res) => {
  sendSuccess(res, await service.getSubstitutionGaps());
});

const getOverview = asyncHandler(async (req, res) => {
  sendSuccess(res, await service.getOverview());
});

module.exports = { getSubstitutionGaps, getOverview };
