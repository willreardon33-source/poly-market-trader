// lib/monitor.js — polls tracked wallets and surfaces new trades as signals
const db = require('./db');
const { getUserActivity } = require('./polymarket');
const { getActiveWallets } = require('./selector');

// Build a stable unique ID per trade so we never double-count
function signalId(activity) {
  // transactionHash + asset is unique per fill leg
  return `${activity.transactionHash || 'no-tx'}_${activity.asset || 'no-asset'}_${activity.proxyWallet}`;
}

async function pollWallet(wallet, cfg, onNewSignal) {
  let activity;
  try {
    activity = await getUserActivity(wallet.address, { limit: 25, type: 'TRADE' });
  } catch (err) {
    const status = err?.response?.status;
    console.warn(`[monitor] ${wallet.username || wallet.address}: API error ${status || err.code || err.message}`);
    return 0;
  }

  if (!activity.length) return 0;

  // Process oldest -> newest so last_seen_ts moves forward correctly
  activity.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));

  let newCount = 0;
  let maxTs = wallet.last_seen_ts || 0;

  for (const a of activity) {
    const ts = Number(a.timestamp) || 0;
    if (ts <= (wallet.last_seen_ts || 0)) continue; // already processed
    if (a.type !== 'TRADE') continue;

    // Filters
    if (a.side === 'SELL' && !cfg.alertOnSells) continue;
    const usdc = Number(a.usdcSize) || 0;
    if (usdc < cfg.minTradeUsdc) continue;

    const id = signalId(a);
    const exists = db.get('SELECT id FROM signals WHERE id = ?', [id]);
    if (exists) {
      if (ts > maxTs) maxTs = ts;
      continue;
    }

    db.run(
      `INSERT INTO signals
        (id, wallet, username, condition_id, asset, title, outcome, side, price, size, usdc_size, event_slug, tx_hash, ts, consensus_count, notified, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
      [
        id,
        a.proxyWallet,
        wallet.username || '',
        a.conditionId || '',
        a.asset || '',
        a.title || '',
        a.outcome || '',
        a.side || '',
        Number(a.price) || 0,
        Number(a.size) || 0,
        usdc,
        a.eventSlug || '',
        a.transactionHash || '',
        ts,
        1,
        Math.floor(Date.now() / 1000),
      ]
    );

    newCount++;
    if (ts > maxTs) maxTs = ts;

    if (onNewSignal) await onNewSignal(id);
  }

  if (maxTs > (wallet.last_seen_ts || 0)) {
    db.run('UPDATE wallets SET last_seen_ts = ? WHERE address = ?', [maxTs, wallet.address]);
  }

  return newCount;
}

// Compute consensus for a signal: how many DIFFERENT tracked wallets bought the same
// (conditionId, outcome) within the window. Updates the signal row.
function computeConsensus(signalId, windowMin) {
  const sig = db.get('SELECT * FROM signals WHERE id = ?', [signalId]);
  if (!sig) return 1;
  const since = sig.ts - windowMin * 60;
  const row = db.get(
    `SELECT COUNT(DISTINCT wallet) AS c FROM signals
     WHERE condition_id = ? AND outcome = ? AND side = 'BUY' AND ts >= ? AND ts <= ?`,
    [sig.condition_id, sig.outcome, since, sig.ts]
  );
  const count = (row && row.c) || 1;
  db.run('UPDATE signals SET consensus_count = ? WHERE id = ?', [count, signalId]);
  return count;
}

async function pollAll(cfg, onNewSignal) {
  const wallets = getActiveWallets();
  let total = 0;
  // Sequential to be polite to the public API
  for (const w of wallets) {
    total += await pollWallet(w, cfg, onNewSignal);
  }
  return total;
}

module.exports = { pollAll, pollWallet, computeConsensus };
