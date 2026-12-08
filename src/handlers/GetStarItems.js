'use strict';

// The 1.99.1 vault requests its favourites before completing initialization.
// This server has no saved favourites yet. CSGetStarItemsRes contains only a
// repeated star_items field: an empty list has the same wire form as Empty.
// This does not change the owned inventory or the equipped cosmetics.
module.exports = {
  endpoint: 'GetStarItems',
  reqType: 'Empty',
  resType: 'Empty',
  handler() { return {}; }
};
