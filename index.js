// Gold rate bot: reads BAJUS prices (taka per gram) every 5 minutes, saves them only when they change.
// Storage: Cloudflare D1. Site rebuild: a Cloudflare Pages deploy hook is called after a saved change.

const PAGES_DEFAULT = ['https://www.bajus.org/gold-price', 'https://www.bajus.org/'];
const KEYS = ['k22', 'k21', 'k18', 'sn'];
const WINDOW = 60000;          // characters of HTML read from the first price keyword (keeps CPU time low)
const BIG_CHANGE = 0.15;       // a jump above 15% must be seen twice in a row before it is saved
const BN = '০১২৩৪৫৬৭৮৯';

// ---------- parsing ----------
const NUM = '(\\d[\\d,]*(?:\\.\\d+)?)';
const TEMPER = '(?:(?!\\bKARAT\\b|\\bTRADITIONAL\\b)[\\s\\S]){0,160}?';
// English table: "22 KARAT Gold ... 17,460 BDT/GRAM" and "TRADITIONAL Gold 11,675 BDT/GRAM"
const RE_EN = new RegExp(`(?<!\\d)(22|21|18)\\s*KARAT\\s*(GOLD|SILVER)\\b${TEMPER}${NUM}\\s*BDT\\s*\\/?\\s*(?:GRAM|GM)\\b`, 'gi');
const RE_EN_T = new RegExp(`\\bTRADITIONAL\\s*(GOLD|SILVER)\\b${TEMPER}${NUM}\\s*BDT\\s*\\/?\\s*(?:GRAM|GM)\\b`, 'gi');
// Bengali lines: "২২ ক্যা: ক্যাডমিয়াম (হলমার্ককৃত) প্রতি গ্রাম স্বর্ণের মূল্য : ১২০০৮/-"
const BN_STOP = '(?:(?<!\\d)(?:22|21|18)\\s*ক্যা|সনাতন)';
const RE_BN = new RegExp(`(?<!\\d)(?:(22|21|18)\\s*ক্যা|(সনাতন))(?:(?!${BN_STOP})[\\s\\S]){0,120}?(স্বর্ণ|সোনা|র[ুূ]পা)[^\\d]{0,40}?${NUM}`, 'g');

export function htmlToText(html) {
  return html
    .replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/(p|div|li|tr|td|th|h[1-6]|section|article|span)>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&amp;/gi, '&')
    .replace(/[০-৯]/g, d => String(BN.indexOf(d)))
    .replace(/[ \t\r\f\v\u00a0]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .normalize('NFC');
}

const toInt = s => Math.round(parseFloat(String(s).replace(/,/g, '')));
const complete = o => (KEYS.every(k => Number.isFinite(o[k])) ? { k22: o.k22, k21: o.k21, k18: o.k18, sn: o.sn } : null);

export function parseBajus(html) {
  const first = html.search(/(?:22|21|18|২২|২১|১৮)\s*(?:<[^>]{0,80}>\s*)*(?:KARAT|ক্যা)/i);
  const start = first < 0 ? 0 : Math.max(0, first - 1500);
  const text = htmlToText(html.slice(start, start + WINDOW));
  const got = { gold: {}, silver: {} };
  const put = (metal, key, val) => { if (got[metal][key] === undefined && Number.isFinite(val)) got[metal][key] = val; };
  for (const m of text.matchAll(RE_EN)) put(m[2].toLowerCase() === 'gold' ? 'gold' : 'silver', 'k' + m[1], toInt(m[3]));
  for (const m of text.matchAll(RE_EN_T)) put(m[1].toLowerCase() === 'gold' ? 'gold' : 'silver', 'sn', toInt(m[2]));
  for (const m of text.matchAll(RE_BN)) put(/স্বর্ণ|সোনা/.test(m[3]) ? 'gold' : 'silver', m[1] ? 'k' + m[1] : 'sn', toInt(m[4]));
  return { gold: complete(got.gold), silver: complete(got.silver), partial: got, firstHit: first, sample: text.slice(0, 240) };
}

// ---------- validation and change decision ----------
export function validate(gold, silver) {
  const errors = [], warnings = [];
  if (!gold) { errors.push('gold prices not found'); return { errors, warnings, silverOk: false }; }
  for (const k of KEYS) if (!(gold[k] >= 500 && gold[k] <= 1000000)) errors.push(`gold ${k} out of range: ${gold[k]}`);
  if (!(gold.k22 > gold.k21 && gold.k21 > gold.k18 && gold.k18 > gold.sn)) errors.push('gold order is not 22 > 21 > 18 > traditional');
  const r21 = gold.k21 / gold.k22, r18 = gold.k18 / gold.k22, rsn = gold.sn / gold.k22;
  if (!(r21 > 0.85 && r21 < 0.99)) errors.push('gold 21K/22K ratio unusual');
  if (!(r18 > 0.7 && r18 < 0.9)) errors.push('gold 18K/22K ratio unusual');
  if (!(rsn > 0.5 && rsn < 0.8)) errors.push('gold traditional/22K ratio unusual');
  let silverOk = false;
  if (silver) {
    const ok = KEYS.every(k => silver[k] >= 5 && silver[k] <= 100000) && silver.k22 >= silver.k21 && silver.k21 >= silver.k18 && silver.k18 >= silver.sn;
    if (ok) silverOk = true; else warnings.push('silver prices look wrong, ignored');
  }
  return { errors, warnings, silverOk };
}

const rowGold = r => ({ k22: r.g22, k21: r.g21, k18: r.g18, sn: r.gsn });
const rowSilver = r => (r.s22 == null ? null : { k22: r.s22, k21: r.s21, k18: r.s18, sn: r.ssn });
const same = (a, b) => !!a && !!b && KEYS.every(k => a[k] === b[k]);

// prev: latest saved row or null; returns {action:'none'|'save'|'hold', reason}
export function decide(prev, gold, silver, pendingSig) {
  const sig = JSON.stringify([gold, silver]);
  if (!prev) return { action: 'save', reason: 'first reading', sig };
  const goldChanged = !same(rowGold(prev), gold);
  const silverChanged = !!silver && !!rowSilver(prev) && !same(rowSilver(prev), silver);
  const silverNew = !!silver && !rowSilver(prev);
  if (!goldChanged && !silverChanged && !silverNew) return { action: 'none', reason: 'no change', sig };
  const pg = rowGold(prev);
  const jump = Math.max(...KEYS.map(k => Math.abs(gold[k] - pg[k]) / pg[k]));
  if (jump > BIG_CHANGE && pendingSig !== sig) return { action: 'hold', reason: `jump ${(jump * 100).toFixed(1)}% needs a second matching reading`, sig };
  return { action: 'save', reason: goldChanged ? 'gold changed' : 'silver changed', sig };
}

// ---------- fetching ----------
async function fetchPage(url, env) {
  const t0 = Date.now(), ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 10000);
  try {
    const res = await fetch(url, { headers: { 'User-Agent': env.BOT_UA || 'GoldRateBot/1.0', 'Accept': 'text/html,*/*;q=0.8', 'Accept-Language': 'bn,en;q=0.8' }, signal: ctl.signal, redirect: 'follow' });
    const text = await res.text();
    return { url, status: res.status, ok: res.ok, ms: Date.now() - t0, bytes: text.length, text };
  } catch (e) {
    return { url, status: 0, ok: false, ms: Date.now() - t0, error: String((e && e.message) || e) };
  } finally { clearTimeout(timer); }
}

// ---------- storage ----------
const latestRow = env => env.DB.prepare('SELECT * FROM prices ORDER BY id DESC LIMIT 1').first();
async function getMeta(env, key) {
  const r = await env.DB.prepare('SELECT value FROM meta WHERE key = ?').bind(key).first();
  try { return r ? JSON.parse(r.value) : null; } catch { return null; }
}
const setMeta = (env, key, val) => env.DB.prepare('INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(key, JSON.stringify(val)).run();

async function notify(env, text) {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) return;
  try {
    await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text }) });
  } catch { /* alerts are best effort */ }
}

const fmtGold = g => `22K ${g.k22} | 21K ${g.k21} | 18K ${g.k18} | Sonaton ${g.sn} (taka per gram)`;

// ---------- one check ----------
export async function run(env, { dry = false } = {}) {
  const now = new Date().toISOString();
  const urls = env.SOURCE_URLS ? env.SOURCE_URLS.split(',').map(s => s.trim()).filter(Boolean) : PAGES_DEFAULT;
  const pages = [];
  let gold = null, silver = null, goldFrom = null;
  for (const u of urls) {
    const r = await fetchPage(u, env);
    const rep = { url: u, status: r.status, ok: r.ok, ms: r.ms, error: r.error };
    if (r.ok) {
      const p = parseBajus(r.text);
      rep.found = { gold: !!p.gold, silver: !!p.silver, goldPartial: Object.keys(p.partial.gold).length, silverPartial: Object.keys(p.partial.silver).length };
      if (!p.gold && !p.silver) { rep.firstHit = p.firstHit; rep.sample = p.sample; }
      if (!gold && p.gold) { gold = p.gold; goldFrom = u; }
      if (!silver && p.silver) silver = p.silver;
    }
    pages.push(rep);
    if (gold && silver) break;
  }
  const v = validate(gold, silver);
  if (!v.silverOk) silver = null;
  const report = { checkedAt: now, pages, gold, silver, warnings: v.warnings, errors: v.errors, action: 'none', dry };

  if (dry) { report.ok = v.errors.length === 0; return report; }

  const prevStatus = (await getMeta(env, 'status')) || { failCount: 0 };
  const status = { checkedAt: now, ok: false, failCount: prevStatus.failCount || 0, lastError: null, pages, pending: null, lastChangeAt: prevStatus.lastChangeAt || null, hook: null };

  if (v.errors.length) {
    status.failCount += 1;
    status.lastError = v.errors.join('; ');
    if (status.failCount === 3 || status.failCount === 36) await notify(env, `Gold bot: ${status.failCount} failed checks in a row. ${status.lastError}`);
    await setMeta(env, 'status', status);
    report.ok = false; report.failCount = status.failCount;
    return report;
  }

  const prev = await latestRow(env);
  const d = decide(prev, gold, silver, prevStatus.pending);
  report.action = d.action; report.reason = d.reason;
  status.ok = true; status.failCount = 0;

  if (d.action === 'hold') status.pending = d.sig;
  if (d.action === 'save') {
    const s = silver || (prev ? rowSilver(prev) : null);
    await env.DB.prepare('INSERT INTO prices(changed_at, g22, g21, g18, gsn, s22, s21, s18, ssn, source) VALUES(?,?,?,?,?,?,?,?,?,?)')
      .bind(now, gold.k22, gold.k21, gold.k18, gold.sn, s ? s.k22 : null, s ? s.k21 : null, s ? s.k18 : null, s ? s.sn : null, goldFrom).run();
    status.lastChangeAt = now;
    if (env.DEPLOY_HOOK_URL) {
      try { const h = await fetch(env.DEPLOY_HOOK_URL, { method: 'POST' }); status.hook = h.status; }
      catch (e) { status.hook = 'error: ' + String((e && e.message) || e); }
    }
    await notify(env, `New BAJUS price: ${fmtGold(gold)}`);
  }
  if ((prevStatus.failCount || 0) >= 3) await notify(env, 'Gold bot: reading BAJUS works again.');
  await setMeta(env, 'status', status);
  report.ok = true; report.hook = status.hook;
  return report;
}

// ---------- http api ----------
const json = (data, { status = 200, cache = 60 } = {}) => new Response(JSON.stringify(data), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*', 'cache-control': cache ? `public, max-age=${cache}` : 'no-store' },
});

export default {
  async scheduled(_event, env, ctx) { ctx.waitUntil(run(env)); },

  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/rates.json') {
      const row = await latestRow(env);
      if (!row) return json({ error: 'no data yet' }, { status: 404, cache: 0 });
      const st = await getMeta(env, 'status');
      return json({ changedAt: row.changed_at, checkedAt: st ? st.checkedAt : null, gold: rowGold(row), silver: rowSilver(row) });
    }
    if (url.pathname === '/history.json') {
      const { results } = await env.DB.prepare('SELECT changed_at, g22, g21, g18, gsn, s22, s21, s18, ssn FROM prices ORDER BY id ASC LIMIT 5000').all();
      return json({ cols: ['t', 'g22', 'g21', 'g18', 'gsn', 's22', 's21', 's18', 'ssn'], rows: results.map(r => [r.changed_at, r.g22, r.g21, r.g18, r.gsn, r.s22, r.s21, r.s18, r.ssn]) });
    }
    if (url.pathname === '/status') {
      const st = await getMeta(env, 'status');
      return json(st || { note: 'no check has run yet' }, { cache: 0 });
    }
    if (url.pathname === '/run') {
      const key = url.searchParams.get('key');
      if (!env.ADMIN_KEY || key !== env.ADMIN_KEY) return json({ error: 'forbidden' }, { status: 403, cache: 0 });
      return json(await run(env, { dry: url.searchParams.get('dry') === '1' }), { cache: 0 });
    }
    return json({ name: 'gold-bd-bot', endpoints: ['/rates.json', '/history.json', '/status'] }, { cache: 0 });
  },
};
