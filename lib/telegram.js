// lib/telegram.js — format and send Telegram alerts
const TelegramBot = require('node-telegram-bot-api');

let bot = null;
let chatId = null;

function init(token, chat) {
  if (!token || !chat) {
    console.warn('[telegram] not configured — alerts disabled');
    return;
  }
  bot = new TelegramBot(token, { polling: false });
  chatId = chat;
}

function marketUrl(sig) {
  if (!sig.event_slug) return 'https://polymarket.com';
  return `https://polymarket.com/event/${sig.event_slug}`;
}

function fmtUsd(n) {
  const v = Number(n) || 0;
  if (v >= 1000) return `$${(v / 1000).toFixed(1)}k`;
  return `$${v.toFixed(0)}`;
}

function fmtPct(n) {
  return `${(Number(n) * 100).toFixed(0)}¢`;
}

function buildMessage(sig, consensusWallets = []) {
  const isConsensus = consensusWallets.length >= 2;
  const head = isConsensus
    ? `🔥 *CONSENSUS BUY* (${consensusWallets.length} wallets)`
    : `📈 *${sig.side}* by top trader`;

  const trader = sig.username ? `@${sig.username}` : sig.wallet.slice(0, 8) + '…';

  const lines = [
    head,
    '',
    `*Market:* ${sig.title || '(unknown)'}`,
    `*Outcome:* ${sig.outcome} @ ${fmtPct(sig.price)}`,
    `*Size:* ${fmtUsd(sig.usdc_size)} (${(Number(sig.size) || 0).toFixed(0)} shares)`,
    `*Trader:* ${trader}`,
  ];

  if (isConsensus && consensusWallets.length > 1) {
    const others = consensusWallets
      .filter(w => w !== (sig.username || sig.wallet))
      .slice(0, 4)
      .map(w => `@${w}`)
      .join(', ');
    if (others) lines.push(`*Also bought by:* ${others}`);
  }

  lines.push('', `[Open market →](${marketUrl(sig)})`);

  return lines.join('\n');
}

async function send(text) {
  if (!bot || !chatId) return false;
  try {
    await bot.sendMessage(chatId, text, {
      parse_mode: 'Markdown',
      disable_web_page_preview: false,
    });
    return true;
  } catch (err) {
    console.error('[telegram] send error:', err.message);
    return false;
  }
}

module.exports = { init, send, buildMessage };
