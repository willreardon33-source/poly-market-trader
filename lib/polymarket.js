// lib/polymarket.js — Polymarket Data API client
// Docs: https://docs.polymarket.com
const axios = require('axios');

const BASE = 'https://data-api.polymarket.com';

const client = axios.create({
  baseURL: BASE,
  timeout: 15000,
  headers: { 'User-Agent': 'polymarket-copy-signals/1.0' },
});

// Get trader leaderboard
// https://docs.polymarket.com/api-reference/core/get-trader-leaderboard-rankings
async function getLeaderboard({
  category = 'OVERALL',
  timePeriod = 'MONTH',
  orderBy = 'PNL',
  limit = 50,
  offset = 0,
} = {}) {
  const { data } = await client.get('/v1/leaderboard', {
    params: { category, timePeriod, orderBy, limit, offset },
  });
  return data; // [{ rank, proxyWallet, userName, vol, pnl, ... }]
}

// Get user activity (trades, splits, merges, redeems, etc)
// https://docs.polymarket.com/api-reference/core/get-user-activity
async function getUserActivity(walletAddress, {
  limit = 50,
  type = 'TRADE',
  start = null,
  sortDirection = 'DESC',
} = {}) {
  const params = {
    user: walletAddress,
    limit,
    sortBy: 'TIMESTAMP',
    sortDirection,
  };
  // Only filter by type when explicitly requested; pass null/'' to get all types
  if (type) params.type = type;
  if (start) params.start = start;
  const { data } = await client.get('/activity', { params });
  return Array.isArray(data) ? data : []; // [{ proxyWallet, timestamp, conditionId, type, size, usdcSize, price, side, title, slug, eventSlug, outcome, ... }]
}

// Get market metadata (incl. endDate) from the Gamma API, cached by conditionId.
// Markets don't move resolution dates often, so a 1-hour TTL is plenty.
const GAMMA = 'https://gamma-api.polymarket.com';
const marketCache = new Map(); // conditionId -> { endDate: Date|null, fetchedAt: number }
const MARKET_TTL_MS = 60 * 60 * 1000;

async function getMarketEndDate(conditionId) {
  if (!conditionId) return null;
  const cached = marketCache.get(conditionId);
  if (cached && Date.now() - cached.fetchedAt < MARKET_TTL_MS) return cached.endDate;
  try {
    const { data } = await axios.get(`${GAMMA}/markets`, {
      params: { conditionId },
      timeout: 10000,
    });
    const list = Array.isArray(data) ? data : [];
    const endStr = list[0] && list[0].endDate;
    const endDate = endStr ? new Date(endStr) : null;
    marketCache.set(conditionId, { endDate, fetchedAt: Date.now() });
    return endDate;
  } catch {
    marketCache.set(conditionId, { endDate: null, fetchedAt: Date.now() });
    return null;
  }
}

module.exports = { getLeaderboard, getUserActivity, getMarketEndDate };
