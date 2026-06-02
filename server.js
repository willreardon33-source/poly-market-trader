// server.js — entry point
require('dotenv').config();
const express = require('express');
const path = require('path');
const cron = require('node-cron');

const db = require('./lib/db');
const { refreshTrackedWallets, getActiveWallets } = require('./lib/selector');
const { pollAll, computeConsensus } = require('./lib/monitor');
const { getMarketEndDate } = require('./lib/polymarket');
const telegram = require('./lib/telegram');

// ------- Config from env -------
const cfg = {
  trackTopN: Number(process.env.TRACK_TOP_N) || 20,
  timePeriod: process.env.LEADERBOARD_TIME_PERIOD || 'MONTH',
  category: process.env.LEADERBOARD_CATEGORY || 'OVERALL',
  categories: (process.env.LEADERBOARD_CATEGORIES || 'OVERALL').split(',').map(s => s.trim()).filter(Boolean),
  orderBy: process.env.LEADERBOARD_ORDER_BY || 'PNL',
  refreshHourUtc: Number(process.env.LEADERBOARD_REFRESH_HOUR_UTC || 8),
  minVolumeUsd: Number(process.env.MIN_WALLET_VOLUME_USD) || 50000,
  minWinRate: Number(process.env.MIN_WIN_RATE) || 0.65,
  minClosedTrades: Number(process.env.MIN_CLOSED_TRADES) || 10,
  minTradeUsdc: Number(process.env.MIN_TRADE_USDC) || 500,
  maxTradePrice: Number(process.env.MAX_TRADE_PRICE) || 0.93,
  minDaysToResolution: Number(process.env.MIN_DAYS_TO_RESOLUTION) || 3,
  alertOnSells: String(process.env.ALERT_ON_SELLS || 'false').toLowerCase() === 'true',
  consensusMinWallets: Number(process.env.CONSENSUS_MIN_WALLETS) || 3,
  consensusWindowMin: Number(process.env.CONSENSUS_WINDOW_MIN) || 60,
  pollIntervalSec: Number(process.env.POLL_INTERVAL_SEC) || 30,
  port: Number(process.env.PORT) || 3000,
  dbPath: process.env.DB_PATH || './data/signals.sqlite',
  dashKey: process.env.DASHBOARD_KEY || 'changeme',
};

let paused = false;
let lastPollAt = null;
let lastError = null;

// ------- Signal handler -------
async function handleNewSignal(signalId) {
  const sig = db.get('SELECT * FROM signals WHERE id = ?', [signalId]);
  if (!sig) return;

  // Skip near-certain bets where the upside is tiny
  if (Number(sig.price) > cfg.maxTradePrice) return;

  // Skip markets that resolve too soon (filters out same-day sports bets)
  if (cfg.minDaysToResolution > 0 && sig.condition_id) {
    const endDate = await getMarketEndDate(sig.condition_id);
    if (endDate) {
      const daysOut = (endDate.getTime() - Date.now()) / 86400000;
      if (daysOut < cfg.minDaysToResolution) return;
    }
  }

  // Count distinct wallets that bought the same outcome within the window
  const count = computeConsensus(signalId, cfg.consensusWindowMin);

  // Only fire Telegram when consensus threshold is met. Signal is still stored in DB.
  if (count < cfg.consensusMinWallets) return;

  const rows = db.all(
    `SELECT DISTINCT username, wallet FROM signals
     WHERE condition_id = ? AND outcome = ? AND side = 'BUY'
       AND ts >= ? AND ts <= ?`,
    [sig.condition_id, sig.outcome, sig.ts - cfg.consensusWindowMin * 60, sig.ts]
  );
  const consensusWallets = rows.map(r => r.username || (r.wallet ? r.wallet.slice(0, 8) : ''));

  const text = telegram.buildMessage(sig, consensusWallets);
  const ok = await telegram.send(text);
  if (ok) {
    db.run('UPDATE signals SET notified = 1 WHERE id = ?', [signalId]);
  }
}

// ------- Polling loop -------
async function pollLoop() {
  if (paused) return;
  try {
    lastError = null;
    const n = await pollAll(cfg, handleNewSignal);
    lastPollAt = new Date().toISOString();
    if (n > 0) console.log(`[poll] ${n} new trade(s) detected`);
  } catch (err) {
    lastError = err.message;
    console.error('[poll] error:', err.message);
  }
}

async function dailyRefresh() {
  try {
    const n = await refreshTrackedWallets(cfg);
    console.log(`[leaderboard] refreshed — tracking ${n} wallets`);
  } catch (err) {
    console.error('[leaderboard] refresh failed:', err.message);
  }
}

// ------- Express app -------
const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Simple dashboard auth via ?key=
function auth(req, res, next) {
  if (req.query.key === cfg.dashKey || req.headers['x-dash-key'] === cfg.dashKey) {
    return next();
  }
  return res.status(401).json({ error: 'unauthorized' });
}

app.get('/api/status', auth, (req, res) => {
  const walletCount = db.all('SELECT COUNT(*) AS c FROM wallets WHERE active = 1')[0].c;
  const signalCount = db.all('SELECT COUNT(*) AS c FROM signals')[0].c;
  res.json({
    paused,
    lastPollAt,
    lastError,
    walletCount,
    signalCount,
    cfg: { ...cfg, dashKey: undefined },
  });
});

app.get('/api/wallets', auth, (req, res) => {
  res.json(getActiveWallets());
});

// Top trades to consider today — ranked by smart-money score across last 24h of signals.
// Score = wallet_count*100 + avg_win_rate*50 + log10(total_usdc) — weights consensus
// most heavily, then trader quality, then size.
app.get('/api/top-trades', auth, (req, res) => {
  const windowSec = Number(req.query.windowHours || 24) * 3600;
  const since = Math.floor(Date.now() / 1000) - windowSec;
  const rows = db.all(
    `SELECT
       s.condition_id,
       s.outcome,
       MAX(s.title)        AS title,
       MAX(s.event_slug)   AS event_slug,
       AVG(s.price)        AS avg_price,
       SUM(s.usdc_size)    AS total_usdc,
       COUNT(DISTINCT s.wallet) AS wallet_count,
       AVG(COALESCE(w.win_rate, 0)) AS avg_win_rate,
       MAX(s.ts)           AS latest_ts,
       GROUP_CONCAT(DISTINCT COALESCE(NULLIF(s.username,''), s.wallet)) AS traders
     FROM signals s
     LEFT JOIN wallets w ON w.address = s.wallet
     WHERE s.side = 'BUY' AND s.ts >= ?
     GROUP BY s.condition_id, s.outcome`,
    [since]
  );
  const scored = rows.map(r => ({
    ...r,
    score: r.wallet_count * 100
         + (r.avg_win_rate || 0) * 50
         + Math.log10((r.total_usdc || 0) + 1),
  }));
  scored.sort((a, b) => b.score - a.score);
  res.json(scored.slice(0, 3));
});

app.get('/api/signals', auth, (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 50, 200);
  const consensusOnly = req.query.consensus === '1';
  const where = consensusOnly ? `WHERE consensus_count >= ${cfg.consensusMinWallets}` : '';
  const rows = db.all(
    `SELECT * FROM signals ${where} ORDER BY ts DESC LIMIT ?`,
    [limit]
  );
  res.json(rows);
});

app.post('/api/pause', auth, (req, res) => {
  paused = !paused;
  res.json({ paused });
});

app.post('/api/refresh-leaderboard', auth, async (req, res) => {
  try {
    const n = await refreshTrackedWallets(cfg);
    res.json({ ok: true, tracking: n });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/test-telegram', auth, async (req, res) => {
  const ok = await telegram.send('✅ Test message from polymarket-copy-signals — Telegram is wired up correctly.');
  res.json({ ok });
});

app.get('/health', (req, res) => res.json({ ok: true }));

// ------- Bootstrap -------
(async () => {
  await db.init(cfg.dbPath);
  telegram.init(process.env.TELEGRAM_BOT_TOKEN, process.env.TELEGRAM_CHAT_ID);

  // Initial leaderboard load if empty
  const existing = db.all('SELECT COUNT(*) AS c FROM wallets WHERE active = 1')[0].c;
  if (existing === 0) {
    console.log('[boot] no tracked wallets — fetching leaderboard…');
    await dailyRefresh();
  } else {
    console.log(`[boot] ${existing} tracked wallets loaded`);
  }

  app.listen(cfg.port, () => {
    console.log(`[server] listening on :${cfg.port}`);
    console.log(`[server] dashboard: http://localhost:${cfg.port}/?key=${cfg.dashKey}`);
  });

  // Schedule: refresh leaderboard daily at configured hour
  cron.schedule(`0 ${cfg.refreshHourUtc} * * *`, dailyRefresh, { timezone: 'UTC' });

  // Schedule: poll for new trades
  setInterval(pollLoop, cfg.pollIntervalSec * 1000);

  // Fire one poll immediately on boot
  setTimeout(pollLoop, 5000);
})();
