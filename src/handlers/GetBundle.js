'use strict';
// The native response describes real bundle contents from the 1.114.1 OBB.
// Its schema is registered by ZZNativeCatalog114 during router initialization.
module.exports = {
  endpoint: 'GetBundle',
  reqType: null,
  resType: 'wingcatalog.F_proto_CSGetBundleRes',
  handler: () => require('../services/nativeCatalog114').bundles()
};
