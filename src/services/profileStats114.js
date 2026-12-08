'use strict';
const crypto = require('crypto');
const uint = v => Math.max(0, Math.min(0xffffffff, Math.trunc(Number(v) || 0)));
// Native MatchAccountStats/PlayerDetailedStats, OB50. This ledger is independent
// of rank points so casual matches are recorded without awarding ranked RP.
function createService(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS wing114_match_history (
    source_id TEXT NOT NULL, account_id INTEGER NOT NULL, match_id TEXT NOT NULL,
    end_time INTEGER NOT NULL, game_mode INTEGER NOT NULL, match_mode INTEGER NOT NULL,
    group_mode INTEGER NOT NULL, season INTEGER NOT NULL, payload TEXT NOT NULL,
    PRIMARY KEY(source_id,account_id));
    CREATE INDEX IF NOT EXISTS wing114_history_player ON wing114_match_history(account_id,end_time DESC);`);
  const insert = db.prepare('INSERT OR IGNORE INTO wing114_match_history VALUES (?,?,?,?,?,?,?,?,?)');
  const rows = db.prepare('SELECT * FROM wing114_match_history WHERE account_id=? ORDER BY end_time DESC,source_id DESC');
  function record(source, uid, details, now = Math.floor(Date.now()/1000), season = 0) {
    const s = details.matchStatsObj || details.stats, income = details.incomeObj || details.income || {};
    if (!source || !uid || !s) throw new Error('Resultado de partida incompleto');
    // Client IDs are server-assigned uint64; preserve the original bus ID too.
    const id = (BigInt('0x'+crypto.createHash('sha256').update(String(source)).digest('hex').slice(0,16)) & 0x7fffffffffffffffn).toString();
    const value = { match_id: id, account_id: Number(uid), create_time: Math.max(0, now-uint(s.survival_time)), end_time: now, income, stats: s };
    return insert.run(String(source),uid,id,now,uint(s.game_mode),uint(s.match_mode),uint(s.group_mode),uint(season),JSON.stringify(value)).changes;
  }
  function history(uid) { return rows.all(uid).slice(0,100).map(r=>JSON.parse(r.payload)); }
  function detail(uid,id) {
    const r=db.prepare('SELECT payload FROM wing114_match_history WHERE account_id=? AND match_id=?').get(uid,String(id));
    if (!r) return null;
    const v=JSON.parse(r.payload);return {income:v.income,stats:v.stats};
  }
  function selected(uid, mode, game = 1, season = 0) {
    return rows.all(uid).filter(r=>r.game_mode===game && (!mode || r.match_mode===mode) && (!season || r.season===season)).map(r=>JSON.parse(r.payload).stats);
  }
  function aggregate(uid,list) {
    const sum=k=>list.reduce((n,s)=>n+uint(s[k]),0);
    const wins=list.filter(s=>s.rank===1).length;
    return {account_id:uid,games_played:list.length,wins,kills:sum('kills'),detailed_stats:{
      deaths:sum('deaths'),top10_times:list.filter(s=>s.rank>0 && s.rank<=10).length,
      top_n_times:list.filter(s=>s.rank>0 && s.rank<=3).length,distance_travelled:sum('moving_distance'),
      survival_time:sum('survival_time'),revives:sum('revival_count'),highest_kills:Math.max(0,...list.map(s=>uint(s.kills))),
      damage:sum('damage'),road_kills:sum('vehicle_kills'),headshots:sum('headshot_count'),headshot_kills:sum('headshot_kills'),
      knock_down:sum('knockdown_count'),pick_ups:sum('pickup_count')}};
  }
  function overview(uid,mode) {
    const list=selected(uid,Number(mode));
    return Object.fromEntries([['solo_stats',0],['duo_stats',1],['quad_stats',3]].map(([key,g])=>[key,aggregate(uid,list.filter(s=>s.group_mode===g))]));
  }
  function cs(uid,mode=0,season=0) {
    const list=selected(uid,Number(mode),15,Number(season)),a=aggregate(uid,list),d=a.detailed_stats;
    return {cs_stats:{account_id:uid,games_played:a.games_played,wins:a.wins,kills:a.kills,detailed_stats:{
      damage:d.damage,deaths:d.deaths,head_shot_kills:d.headshot_kills,knock_downs:d.knock_down,revivals:d.revives,
      one_game_most_kills:d.highest_kills,one_game_most_damage:Math.max(0,...list.map(s=>uint(s.damage))),
      mvp_count:list.reduce((n,s)=>n+uint(s.mvp_count),0),assists:list.reduce((n,s)=>n+uint(s.assists),0)}}};
  }
  function seasonStats(uid,season,game=1) {
    const list=selected(uid,game===1?2:6,game,season),a=aggregate(uid,list),d=a.detailed_stats;
    return {account_id:uid,season_id:season,games_played:a.games_played,wins:a.wins,kills:a.kills,
      max_rank:Math.max(0,...list.map(s=>uint(s.season_rank))),max_ranking_points:Math.max(0,...list.map(s=>uint(s.ranking_points))),
      damage:d.damage,survival_time:d.survival_time,moving_distance:d.distance_travelled,revivals:d.revives,
      deaths:d.deaths,head_shot_kills:d.headshot_kills,road_kills:d.road_kills,one_game_most_kills:d.highest_kills,
      one_game_most_damage:Math.max(0,...list.map(s=>uint(s.damage))),
      top_10_percent_times:list.filter(s=>s.rank>0 && s.rank<=Math.max(1,Math.ceil(uint(s.player_count)/10))).length,
      top_50_percent_times:list.filter(s=>s.rank>0 && s.rank<=Math.max(1,Math.ceil(uint(s.player_count)/2))).length};
  }
  return {record,history,detail,overview,cs,seasonStats};
}
let live;function current(){return live ||= createService(require('../db/accounts').db);}
module.exports={createService,current};
