const { asyncHandler } = require('../../shared/http/async-handler');
const { sendSuccess } = require('../../shared/http/response');
const analyticsService = require('./analytics.service');
const forecastService = require('./forecast.service');
const activityService = require('./activity.service');

const getOverview = asyncHandler(async (req, res) => {
  const periodEndUtc = new Date();
  const data = await analyticsService.getOverview(req.auth, periodEndUtc);
  sendSuccess(res, data);
});

const getForecast = asyncHandler(async (req, res) => {
  sendSuccess(res, await forecastService.getForecast(req.auth));
});

const getActivity = asyncHandler(async (req, res) => {
  sendSuccess(res, await activityService.getActivity(req.auth));
});

const getRecipeFavorites = asyncHandler(async (req, res) => {
  sendSuccess(res, await activityService.getRecipeFavorites(req.auth));
});

module.exports = { getOverview, getForecast, getActivity, getRecipeFavorites };
