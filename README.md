# polymarket-copy-signals

Telegram alerts the moment a top-20 Polymarket trader opens a new position. No trading, no signing, no hot wallet — just signals. You decide whether to act.

**What it does:**
- Pulls the top N traders from Polymarket's leaderboard (filtered by lifetime volume to skip lottery winners)
- Polls each tracked wallet every 30s for new trades
- Sends a Telegram message for every qualifying BUY (configurable size threshold)
- Flags 🔥 **CONSENSUS** signals — when 3+ tracked wallets buy the same outcome within 60 minutes
- Dashboard at `/?key=...` for live monitoring and controls

---

## 1. Telegram bot setup (3 min)

1. On Telegram, search `@BotFather`, send `/newbot`
2. Pick a name + username — copy the **HTTP API token**
3. Send any message to your new bot (e.g. "hi") — required so it can DM you back
4. Open `https://api.telegram.org/bot<YOUR_TOKEN>/getUpdates` in a browser
5. Find `"chat":{"id": <NUMBER>}` — that's your `TELEGRAM_CHAT_ID`

## 2. Local test (5 min)

```bash
git clone <this repo>
cd polymarket-copy-signals
npm install
cp .env.example .env
# edit .env — paste TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, set DASHBOARD_KEY
npm start
```

Visit `http://localhost:3000/?key=YOUR_DASHBOARD_KEY` and click **Send test Telegram**. If it lands, you're wired up.

The first leaderboard refresh runs automatically on boot. Signals start flowing after the first poll cycle (~30s).

## 3. Deploy to Railway

1. Push this repo to GitHub
2. Railway → New Project → Deploy from GitHub
3. Add environment variables (everything in `.env.example`)
4. **Add a Volume** mounted at `/data` and set `DB_PATH=/data/signals.sqlite` — Railway's filesystem is ephemeral; without a volume, your tracked wallets and signal history reset on every deploy
5. Done. Open the Railway-provided URL with `?key=...`

---

## Tuning knobs

All in `.env`:

| Variable | Default | What it does |
|---|---|---|
| `TRACK_TOP_N` | 20 | How many top traders to monitor |
| `LEADERBOARD_TIME_PERIOD` | MONTH | DAY / WEEK / MONTH / ALL |
| `LEADERBOARD_CATEGORY` | OVERALL | Or POLITICS, SPORTS, CRYPTO, etc. |
| `MIN_WALLET_VOLUME_USD` | 50000 | Filters lottery-winner wallets |
| `MIN_TRADE_USDC` | 500 | Skip exploratory dust trades |
| `ALERT_ON_SELLS` | false | Set true to also alert on closes |
| `CONSENSUS_MIN_WALLETS` | 3 | How many wallets = 🔥 consensus |
| `CONSENSUS_WINDOW_MIN` | 60 | Time window for consensus detection |
| `POLL_INTERVAL_SEC` | 30 | Tradeoff: speed vs API politeness |

Change in dashboard? Not yet — restart after editing `.env`.

---

## How the consensus signal works

When wallet A opens a BUY on a market, the system looks back `CONSENSUS_WINDOW_MIN` minutes. If 2 or more *other* tracked wallets also bought the same outcome on the same market in that window, the signal is flagged 🔥. These are usually the most actionable — they mean multiple high-P/L traders independently arrived at the same trade.

## How signal deduplication works

Each signal is keyed by `transactionHash + asset + wallet`. Once a row exists, it's never re-fired. Per-wallet `last_seen_ts` advances after every poll so historic trades stop being re-scanned.

## What it does NOT do

- Place trades. Build the execution layer at your own risk; this app intentionally has no signing key.
- Detect SELLs by default (toggle in `.env`).
- Track wallets outside the leaderboard. To track a specific wallet manually, insert directly into the `wallets` table (`active=1`) with `last_seen_ts=` current unix timestamp.

## API endpoints

All require `?key=YOUR_DASHBOARD_KEY`.

- `GET /api/status` — health + config snapshot
- `GET /api/wallets` — tracked wallets
- `GET /api/signals?limit=50&consensus=1` — recent signals
- `POST /api/pause` — toggle monitoring
- `POST /api/refresh-leaderboard` — pull latest top N now
- `POST /api/test-telegram` — verify Telegram setup
- `GET /health` — public, no key required

## Polymarket APIs used

- `GET https://data-api.polymarket.com/v1/leaderboard` — trader rankings
- `GET https://data-api.polymarket.com/activity` — per-wallet trade activity

No auth required; both are public endpoints. If you hit rate limits, increase `POLL_INTERVAL_SEC`.
