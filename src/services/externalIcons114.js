'use strict';

// 1.114.1 EAccount.ExternalIconStatus / ExternalIconShowType, not item IDs.
const p = require('./pending114');
const validEnum = value => {
  if (!Number.isInteger(value) || value < 0 || value > 2) p.fail('Opção de foto externa inválida');
  return value;
};

function updateStatus(request, ctx) {
  const status = validEnum(request.status);
  return p.mutate(ctx, account => {
    if (status === 2 && !account.external_icon) p.fail('Esta conta não possui foto externa');
    account.external_icon_status = status;
    return {};
  });
}

function updateShowType(request, ctx) {
  const showType = validEnum(request.show_type);
  return p.mutate(ctx, account => {
    account.external_icon_show_type = showType;
    return {};
  });
}

function iconFor(account, caller) {
  const id = Number(account.uid || account.account_id);
  const status = [0,1,2].includes(account.external_icon_status) ? account.external_icon_status : 0;
  const showType = [0,1,2].includes(account.external_icon_show_type) ? account.external_icon_show_type : 0;
  const visible = id === caller || (status === 2 && (showType === 2 ||
    (showType === 1 && (account.friends || []).some(friend => Number(friend) === caller))));
  return {external_icon:visible ? String(account.external_icon || '') : '',
    status:visible ? status : 0, show_type:showType};
}

async function getBundle(request, ctx) {
  const requested = request.account_ids || [];
  if (!Array.isArray(requested) || requested.length > 128) p.fail('Lista de jogadores inválida');
  const ids = [...new Set(requested.map(p.uid))];
  const caller = p.uid(ctx.account.uid || ctx.account.account_id);
  const accounts = await require('../db/repo').getRepo().getByIds(ids);
  const byId = new Map(accounts.map(a => [Number(a.uid || a.account_id), a]));
  return { external_infos: ids.flatMap(id => {
    const account = byId.get(id);
    if (!account) return [];
    return [{account_id:id, icon_info:iconFor(account, caller)}];
  })};
}

module.exports = { updateStatus, updateShowType, getBundle, iconFor };
