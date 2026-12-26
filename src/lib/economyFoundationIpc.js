// Thin IPC registration for the generic Gegenschlag economy foundation (estimate/forecast/
// observe/strategy/smooth + vision status). Renderer input is whitelisted/validated main-side so
// the renderer can only send bounded economy requests; secrets/errors are redacted by the service.
const {
  normalizeEstimateInput,
  normalizeForecastInput,
  normalizeObserveInput,
  normalizeStrategyInput,
  normalizeSmoothInput,
  normalizeSessionSmoothInput
} = require('./gegenschlagEconomy');

function registerEconomyFoundationIpc({ handle, service } = {}) {
  if (typeof handle !== 'function') throw new Error('registerEconomyFoundationIpc needs an IPC handle function.');
  if (!service) throw new Error('registerEconomyFoundationIpc needs the Gegenschlag service.');

  handle('economyLive:visionStatus', () => service.visionStatus());
  handle('economyLive:strategy', raw => service.economyStrategy(normalizeStrategyInput(raw)));
  handle('economyLive:estimate', raw => service.economyEstimate(normalizeEstimateInput(raw)));
  handle('economyLive:forecast', raw => service.economyForecast(normalizeForecastInput(raw)));
  handle('economyLive:observe', raw => service.economyObserve(normalizeObserveInput(raw)));
  handle('economyLive:smooth', raw => service.economySmooth(normalizeSmoothInput(raw)));
  handle('economyLive:sessionSmooth', raw => service.sessionSmooth(normalizeSessionSmoothInput(raw)));
}

module.exports = { registerEconomyFoundationIpc };
