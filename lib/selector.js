// lib/selector.js — picks which wallets to track from leaderboard
// Pulls candidates from multiple Polymarket leaderboard categories (e.g.
// OVERALL, POLITICS, CRYPTO, ECONOMICS), dedupes by wallet, computes win rate
// from full trade+redeem history, and keeps wallets that clear the threshold.
const db = require('./db');
const { getLeaderboard } = require('./polymarket');
const { computeWinRate } = require('./winrate');

async function refreshTrackedWallets(cfg) {
  const {
    trackTopN,
    timePeriod,
    categories,
    category,
    minVolumeUsd,
    minWinRate = 0.65,
    minClosedTrades = 10,
  } = cfg;

  const cats = (categories && categories.length) ? categories : [category || 'OVERALL'];

  console.log(`[leaderboard] pulling candidates from: ${cats.join(', ')}`);

  // Fetch top 50 by VOL for each category (one API call per category — small)
  const buckets = await Promise.all(
    cats.map(async (cat) => {
      const rows = await getLeaderboard({ category: cat, timePeriod, orderBy: 'VOL', limit: 50, offset: 0 });
      return rows.map(r => ({ ...r, _category: cat }));
    })
  );

  // Dedupe by proxyWallet — keep first occurrence (earliest category wins the tag,
  // but we also concat tags to show which lists they appear on)
  const byAddr = new Map();
  for (const list of buckets) {
    for (const t of list) {
      const addr = t.proxyWallet;
      if (!addr) continue;
      if (!byAddr.has(addr)) {
        byAddr.set(addr, { ...t, _categories: [t._category] });
      } else {
        const existing = byAddr.get(addr);
        if (!existing._categories.includes(t._category)) existing._categories.push(t._category);
      }
    }
  }

  const candidates = [...byAddr.values()]
    .filter(t => (Number(t.vol) || 0) >= minVolumeUsd);

  console.log(`[leaderboard] ${candidates.length} unique candidates clear $${minVolumeUsd.toLocaleString()} volume floor — computing win rates…`);

  // Compute win rate per candidate (sequential — polite to the API)
  const enriched = [];
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    const stats = await computeWinRate(c.proxyWallet);
    enriched.push({
      ...c,
      _vol: Number(c.vol) || 0,
      _pnl: Number(c.pnl) || 0,
      _winRate: stats.winRate,
      _closedTrades: stats.closedTrades,
    });
    if ((i + 1) % 10 === 0) console.log(`[leaderboard]   ${i + 1}/${candidates.length}`);
  }

  const filtered = enriched
    .filter(t => t._closedTrades >= minClosedTrades && t._winRate >= minWinRate)
    .sort((a, b) => b._winRate - a._winRate)
    .slice(0, trackTopN);

  console.log(
    `[leaderboard] ${filtered.length} wallets meet ${(minWinRate * 100).toFixed(0)}%+ win rate ` +
    `(min ${minClosedTrades} closed trades)`
  );

  // Mark all existing wallets inactive, then re-activate the new set
  db.run('UPDATE wallets SET active = 0');

  const now = Math.floor(Date.now() / 1000);
  filtered.forEach((t, i) => {
    const rank = i + 1;
    const catTag = (t._categories || []).join(',');
    const existing = db.get('SELECT address FROM wallets WHERE address = ?', [t.proxyWallet]);
    if (existing) {
      db.run(
        `UPDATE wallets SET username = ?, pnl = ?, vol = ?, rank = ?,
                            win_rate = ?, closed_trades = ?, category = ?, active = 1
         WHERE address = ?`,
        [t.userName || '', t._pnl, t._vol, rank, t._winRate, t._closedTrades, catTag, t.proxyWallet]
      );
    } else {
      db.run(
        `INSERT INTO wallets
          (address, username, pnl, vol, rank, win_rate, closed_trades, category, last_seen_ts, added_at, active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
        [t.proxyWallet, t.userName || '', t._pnl, t._vol, rank, t._winRate, t._closedTrades, catTag, now, now]
      );
    }
  });

  return filtered.length;
}

function getActiveWallets() {
  return db.all('SELECT * FROM wallets WHERE active = 1 ORDER BY rank ASC');
}

module.exports = { refreshTrackedWallets, getActiveWallets };
