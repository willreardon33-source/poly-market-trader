// lib/winrate.js — compute realized win rate for a wallet
//
// A "trade" = a closed position on a single market (conditionId). Closed means
// one of: REDEEM event exists (held to resolution + got paid), fully sold via
// SELL events, or last activity on that market is older than 60 days (market
// resolved against them — no payout, no exit).
//
// PnL = (sells + redeems) - buys.  Win if PnL > 0, Loss if PnL < 0.
const { getUserActivity } = require('./polymarket');

const RESOLVED_AFTER_DAYS = 60;

async function computeWinRate(walletAddress, { limit = 500 } = {}) {
  let activity;
  try {
    // No type filter — we need TRADE + REDEEM events
    activity = await getUserActivity(walletAddress, { limit, type: null });
  } catch {
    return { winRate: 0, closedTrades: 0, sampleSize: 0 };
  }
  if (!activity.length) return { winRate: 0, closedTrades: 0, sampleSize: 0 };

  const cutoff = Math.floor(Date.now() / 1000) - RESOLVED_AFTER_DAYS * 86400;

  // Bucket per market (conditionId). One market = one position outcome.
  const markets = new Map();
  for (const a of activity) {
    const cid = a.conditionId;
    if (!cid) continue;
    if (!markets.has(cid)) {
      markets.set(cid, {
        buyShares: 0, buyUsd: 0,
        sellShares: 0, sellUsd: 0,
        redeemUsd: 0,
        hasRedeem: false,
        lastTs: 0,
      });
    }
    const m = markets.get(cid);
    const shares = Number(a.size) || 0;
    const usd = Number(a.usdcSize) || 0;
    const ts = Number(a.timestamp) || 0;
    if (ts > m.lastTs) m.lastTs = ts;

    if (a.type === 'TRADE' && a.side === 'BUY') {
      m.buyShares += shares; m.buyUsd += usd;
    } else if (a.type === 'TRADE' && a.side === 'SELL') {
      m.sellShares += shares; m.sellUsd += usd;
    } else if (a.type === 'REDEEM') {
      m.redeemUsd += usd;
      m.hasRedeem = true;
    }
  }

  let wins = 0;
  let losses = 0;

  for (const m of markets.values()) {
    if (m.buyUsd === 0) continue; // no entry → nothing to score

    const fullySold = m.buyShares > 0 && m.sellShares >= m.buyShares * 0.9;
    const aged = m.lastTs > 0 && m.lastTs < cutoff;
    const closed = m.hasRedeem || fullySold || aged;
    if (!closed) continue;

    const pnl = (m.sellUsd + m.redeemUsd) - m.buyUsd;
    if (pnl > 0) wins++;
    else if (pnl < 0) losses++;
    // pnl === 0 → ignore (rare)
  }

  const closedTrades = wins + losses;
  const winRate = closedTrades > 0 ? wins / closedTrades : 0;
  return { winRate, closedTrades, sampleSize: activity.length };
}

module.exports = { computeWinRate };
