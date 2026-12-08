const { createBaseApp, finalizeApp } = require('./base');

// Live serves the version endpoint and the expansion/download CDN.
// Keep both URL layouts: newer clients use the url from ver.php, while
// some APK/localconfig builds request /live/ABHotUpdates directly.
module.exports = function createLiveApp() {
  const app = createBaseApp();
  app.use('/live', require('../routes/version'));
  const expansion = require('../routes/expansionAssets')();
  const assets = require('../routes/gameAssets')();
  for (const prefix of ['/assets/ABHotUpdates', '/live/ABHotUpdates']) {
    app.use(prefix, expansion, assets);
  }
  return finalizeApp(app, 'live');
};
