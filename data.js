// Loads prices for the build. With PUBLIC_RATES_API set (the bot's address) the real data is used,
// and the build FAILS if the bot cannot be reached, so Cloudflare keeps the previous good deployment live.
// Without it (local work) the sample file is used and the page says so.
import sample from '../data/sample.json';

async function getJson(url, tries = 3) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`${url} answered ${res.status}`);
      return await res.json();
    } catch (e) {
      last = e;
      await new Promise(r => setTimeout(r, 2000));
    }
  }
  throw last;
}

export async function loadData() {
  const api = (import.meta.env.PUBLIC_RATES_API || '').replace(/\/$/, '');
  if (!api) return { ...sample, sample: true, liveApi: '' };
  const rates = await getJson(api + '/rates.json');
  const hist = await getJson(api + '/history.json');
  const live = import.meta.env.PUBLIC_LIVE_REFRESH === 'true' ? api : '';
  return { ...rates, history: hist.rows, sample: false, liveApi: live };
}
