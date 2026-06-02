// public/app.js — dashboard client
const KEY = new URLSearchParams(location.search).get('key') || '';
let consensusOnly = false;

function el(id) { return document.getElementById(id); }
function fmtUsd(n) {
  const v = Number(n) || 0;
  if (v >= 1e6) return '$' + (v / 1e6).toFixed(2) + 'M';
  if (v >= 1e3) return '$' + (v / 1e3).toFixed(1) + 'k';
  return '$' + v.toFixed(0);
}
function fmtPct(p) { return Math.round((Number(p) || 0) * 100) + '¢'; }
function timeAgo(ts) {
  const s = Math.floor(Date.now() / 1000) - Number(ts);
  if (s < 60) return s + 's ago';
  if (s < 3600) return Math.floor(s / 60) + 'm ago';
  if (s < 86400) return Math.floor(s / 3600) + 'h ago';
  return Math.floor(s / 86400) + 'd ago';
}
function shorten(addr) { return addr ? addr.slice(0, 6) + '…' + addr.slice(-4) : ''; }

async function api(path, opts = {}) {
  const url = path + (path.includes('?') ? '&' : '?') + 'key=' + encodeURIComponent(KEY);
  const r = await fetch(url, opts);
  if (!r.ok) throw new Error(r.status + ' ' + (await r.text()));
  return r.json();
}

async function loadStatus() {
  try {
    const s = await api('/api/status');
    el('walletCount').textContent = s.walletCount;
    el('walletCountInline').textContent = '[' + s.walletCount + ']';
    el('signalCount').textContent = s.signalCount;
    el('lastPoll').textContent = s.lastPollAt ? new Date(s.lastPollAt).toLocaleTimeString() : '—';
    el('pollInterval').textContent = (s.cfg.pollIntervalSec || 30) + 's';

    const dot = document.querySelector('#statusDot .pulse');
    dot.classList.remove('paused', 'error');
    if (s.paused) {
      dot.classList.add('paused');
      el('statusText').textContent = 'paused';
    } else if (s.lastError) {
      dot.classList.add('error');
      el('statusText').textContent = 'error: ' + s.lastError;
    } else {
      el('statusText').textContent = 'live';
    }

    el('btnPause').textContent = s.paused ? 'Resume monitor' : 'Pause monitor';
    el('btnPause').classList.toggle('danger', !s.paused);
    el('errBox').innerHTML = '';
  } catch (e) {
    el('errBox').innerHTML = '<div class="err">Status error: ' + e.message + ' &nbsp;|&nbsp; check ?key= in URL</div>';
  }
}

async function loadSignals() {
  try {
    const rows = await api('/api/signals?limit=50' + (consensusOnly ? '&consensus=1' : ''));
    el('sigCount').textContent = '[' + rows.length + ']';
    if (!rows.length) {
      el('signalsBox').innerHTML = '<div class="empty">no signals yet — they appear as tracked wallets place new buys</div>';
      return;
    }
    const html = ['<table><thead><tr>',
      '<th>when</th><th>trader</th><th>market</th><th>outcome</th><th class="num">price</th><th class="num">size</th><th>side</th><th></th>',
      '</tr></thead><tbody>'];
    for (const r of rows) {
      const url = r.event_slug ? 'https://polymarket.com/event/' + r.event_slug : '#';
      const consensus = r.consensus_count >= 2
        ? ` <span class="pill consensus">🔥 ${r.consensus_count}x</span>`
        : '';
      html.push('<tr>',
        '<td class="dim">', timeAgo(r.ts), '</td>',
        '<td>', r.username ? '@' + r.username : shorten(r.wallet), '</td>',
        '<td>', (r.title || '').slice(0, 60), consensus, '</td>',
        '<td>', r.outcome || '', '</td>',
        '<td class="num">', fmtPct(r.price), '</td>',
        '<td class="num">', fmtUsd(r.usdc_size), '</td>',
        '<td><span class="pill ', r.side === 'BUY' ? 'buy' : 'sell', '">', r.side, '</span></td>',
        '<td><a href="', url, '" target="_blank">open ↗</a></td>',
        '</tr>');
    }
    html.push('</tbody></table>');
    el('signalsBox').innerHTML = html.join('');
  } catch (e) {
    el('signalsBox').innerHTML = '<div class="err">' + e.message + '</div>';
  }
}

async function loadWallets() {
  try {
    const rows = await api('/api/wallets');
    if (!rows.length) {
      el('walletsBox').innerHTML = '<div class="empty">no tracked wallets — click "Refresh leaderboard"</div>';
      return;
    }
    const html = ['<table><thead><tr>',
      '<th>rank</th><th>username</th><th class="num">win %</th><th class="num">trades</th><th>category</th><th>address</th><th class="num">P/L</th><th class="num">volume</th><th class="dim">last seen</th>',
      '</tr></thead><tbody>'];
    for (const r of rows) {
      const winPct = (Number(r.win_rate) || 0) * 100;
      html.push('<tr>',
        '<td>#', r.rank || '?', '</td>',
        '<td>', r.username ? '@' + r.username : '<span class="muted">—</span>', '</td>',
        '<td class="num">', winPct.toFixed(1), '%</td>',
        '<td class="num">', r.closed_trades || 0, '</td>',
        '<td class="dim" style="font-size:10px;">', (r.category || '').toLowerCase(), '</td>',
        '<td class="dim"><a href="https://polymarket.com/profile/', r.address, '" target="_blank">', shorten(r.address), '</a></td>',
        '<td class="num">', fmtUsd(r.pnl), '</td>',
        '<td class="num">', fmtUsd(r.vol), '</td>',
        '<td class="dim">', r.last_seen_ts ? timeAgo(r.last_seen_ts) : '—', '</td>',
        '</tr>');
    }
    html.push('</tbody></table>');
    el('walletsBox').innerHTML = html.join('');
  } catch (e) {
    el('walletsBox').innerHTML = '<div class="err">' + e.message + '</div>';
  }
}

// Controls
el('btnPause').onclick = async () => {
  el('btnPause').disabled = true;
  try { await api('/api/pause', { method: 'POST' }); await loadStatus(); } catch (e) { alert(e.message); }
  el('btnPause').disabled = false;
};
el('btnRefresh').onclick = async () => {
  el('btnRefresh').disabled = true;
  el('btnRefresh').textContent = 'refreshing…';
  try { await api('/api/refresh-leaderboard', { method: 'POST' }); await loadWallets(); await loadStatus(); }
  catch (e) { alert(e.message); }
  el('btnRefresh').disabled = false;
  el('btnRefresh').textContent = 'Refresh leaderboard now';
};
el('btnTest').onclick = async () => {
  el('btnTest').disabled = true;
  try {
    const r = await api('/api/test-telegram', { method: 'POST' });
    alert(r.ok ? '✅ sent — check Telegram' : '❌ Telegram not configured. Set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID in .env');
  } catch (e) { alert(e.message); }
  el('btnTest').disabled = false;
};
el('btnAll').onclick = () => {
  consensusOnly = false;
  el('btnAll').classList.add('primary'); el('btnConsensus').classList.remove('primary');
  loadSignals();
};
el('btnConsensus').onclick = () => {
  consensusOnly = true;
  el('btnConsensus').classList.add('primary'); el('btnAll').classList.remove('primary');
  loadSignals();
};

async function loadTopTrades() {
  try {
    const rows = await api('/api/top-trades');
    if (!rows.length) {
      el('topTradesBox').innerHTML = '<div class="empty">no qualifying trades in the last 24h — top traders haven\'t aligned on anything yet</div>';
      return;
    }
    const html = ['<div style="display:grid; gap:12px;">'];
    rows.forEach((r, i) => {
      const url = r.event_slug ? 'https://polymarket.com/event/' + r.event_slug : '#';
      const traders = (r.traders || '').split(',').filter(Boolean).map(t => '@' + t).join(', ');
      const winPct = ((r.avg_win_rate || 0) * 100).toFixed(0);
      html.push(
        '<div style="background:var(--bg-2); border:1px solid var(--line); border-left:3px solid var(--accent); padding:14px 18px;">',
          '<div style="display:flex; justify-content:space-between; gap:16px; margin-bottom:8px;">',
            '<div style="font-family:var(--display); font-weight:700; font-size:16px; color:var(--accent);">#', i + 1, '  ', (r.title || '(unknown market)').slice(0, 80), '</div>',
            '<div style="color:var(--warn); font-family:var(--display); font-weight:700; font-size:14px; white-space:nowrap;">score ', r.score.toFixed(1), '</div>',
          '</div>',
          '<div style="display:flex; gap:24px; font-size:12px; color:var(--dim); margin-bottom:8px; flex-wrap:wrap;">',
            '<div><span class="muted">outcome:</span> <span style="color:var(--text);">', r.outcome, ' @ ', fmtPct(r.avg_price), '</span></div>',
            '<div><span class="muted">wallets:</span> <span style="color:var(--good);">', r.wallet_count, ' buying</span></div>',
            '<div><span class="muted">avg win:</span> <span style="color:var(--text);">', winPct, '%</span></div>',
            '<div><span class="muted">total size:</span> <span style="color:var(--text);">', fmtUsd(r.total_usdc), '</span></div>',
            '<div><span class="muted">latest:</span> ', timeAgo(r.latest_ts), '</div>',
          '</div>',
          '<div style="font-size:11px; color:var(--dim); margin-bottom:8px;">traders: ', traders, '</div>',
          '<a href="', url, '" target="_blank"><button class="primary">open on polymarket ↗</button></a>',
        '</div>'
      );
    });
    html.push('</div>');
    el('topTradesBox').innerHTML = html.join('');
  } catch (e) {
    el('topTradesBox').innerHTML = '<div class="err">' + e.message + '</div>';
  }
}

// Boot + auto-refresh
loadStatus(); loadTopTrades(); loadSignals(); loadWallets();
setInterval(loadStatus, 10000);
setInterval(loadTopTrades, 30000);
setInterval(loadSignals, 15000);
setInterval(loadWallets, 60000);
