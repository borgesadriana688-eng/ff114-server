'use strict';
// Client 1.114.1 RankingTopMaster supports seven divisions. The panel and
// native BR/CS responses share the same existing server bands.
const { levels } = require('../services/rankMaster114');
module.exports = { buildRankMasterLevels: levels };
