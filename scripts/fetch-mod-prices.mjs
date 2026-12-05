// Fetches warframe.market prices for every tradable mod in public/data/mods.json, unranked and at
// max rank, and writes public/data/modprices.json for the "Mods you could sell" list.
//
// Kept apart from fetch-prices.mjs because it makes two requests per mod (about 2,800, around 18
// minutes at warframe.market's limit of 3 requests per second), and the prime part prices should
// stay quick for the Refresh prices button. The site only reads the resulting JSON.
//
// Output: { generatedAt, source, mods: { name: { slug, max, r0: price, top: price } } }
//   price: { sell: cheapest live seller, sellMed: median of the five cheapest, buy: best live buy order }
//   r0 is unranked, top is at max rank (absent when the mod has no ranks). A failed mod keeps its
//   previous entry with stale: true.
//
// Usage: node scripts/fetch-mod-prices.mjs [--limit N]
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MODS = path.join(ROOT, 'public', 'data', 'mods.json');
const OUT = path.join(ROOT, 'public', 'data', 'modprices.json');
const API = 'https://api.warframe.market/v2';
const HEADERS = {
  Accept: 'application/json',
  Language: 'en',
  Platform: 'pc',
  Crossplay: 'true',
  'User-Agent': 'LokisVault (+https://github.com/DPaess/LokisVault)',
};
const DELAY_MS = 380; // about 2.6 requests per second

const limitArg = process.argv.indexOf('--limit');
const LIMIT = limitArg > 0 ? Number(process.argv[limitArg + 1]) : Infinity;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

async function get(url, attempt = 1) {
  const res = await fetch(url, { headers: HEADERS });
  if (res.status === 429 || res.status >= 500) {
    if (attempt > 5) throw new Error(`${url} -> HTTP ${res.status} after retries`);
    await sleep(2000 * attempt);
    return get(url, attempt + 1);
  }
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  return res.json();
}

// Only players who are online or in game can actually trade, and only orders at the asked rank count.
const isLive = (o) => ['ingame', 'online'].includes(o?.user?.status);
const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
};
function summarize(top, rank) {
  const data = top?.data ?? {};
  const at = (o) => isLive(o) && (o.rank ?? 0) === rank;
  const sell = (data.sell || []).filter(at).map((o) => o.platinum).sort((a, b) => a - b);
  const buy = (data.buy || []).filter(at).map((o) => o.platinum).sort((a, b) => b - a);
  if (!sell.length && !buy.length) return null;
  return { sell: sell[0] ?? null, sellMed: median(sell.slice(0, 5)), buy: buy[0] ?? null };
}

async function main() {
  const ours = JSON.parse(await readFile(MODS, 'utf8')).mods;
  const byNorm = new Map(Object.keys(ours).map((n) => [norm(n), n]));

  const catalog = (await get(`${API}/items`))?.data ?? [];
  if (!Array.isArray(catalog) || !catalog.length) throw new Error('Unexpected /v2/items response shape');
  const wanted = [];
  for (const it of catalog) {
    if (!it?.tags?.includes('mod')) continue;
    const name = byNorm.get(norm(it?.i18n?.en?.name ?? ''));
    if (name) wanted.push({ name, slug: it.slug, max: it.maxRank ?? ours[name].max ?? 0 });
  }
  console.log(`Matched ${wanted.length} of ${Object.keys(ours).length} mods on warframe.market`);

  let previous = {};
  try {
    previous = JSON.parse(await readFile(OUT, 'utf8')).mods ?? {};
  } catch {}

  const mods = {};
  let failures = 0;
  const list = wanted.slice(0, LIMIT);
  for (const [i, { name, slug, max }] of list.entries()) {
    try {
      const entry = { slug, max };
      const r0 = summarize(await get(`${API}/orders/item/${slug}/top?rank=0`), 0);
      if (r0) entry.r0 = r0;
      await sleep(DELAY_MS);
      if (max > 0) {
        const top = summarize(await get(`${API}/orders/item/${slug}/top?rank=${max}`), max);
        if (top) entry.top = top;
        await sleep(DELAY_MS);
      }
      mods[name] = entry;
    } catch (err) {
      failures++;
      if (previous[name]) mods[name] = { ...previous[name], stale: true };
      console.warn(`! ${name}: ${err.message}`);
    }
    if ((i + 1) % 100 === 0) console.log(`${i + 1}/${list.length}`);
  }
  if (failures > list.length / 2) throw new Error(`Too many failures (${failures}), keeping the previous modprices.json`);

  // A run cut short with --limit keeps the mods it did not reach.
  const out = LIMIT < Infinity ? { ...previous, ...mods } : mods;
  await writeFile(OUT, JSON.stringify({ generatedAt: new Date().toISOString(), source: 'warframe.market v2, live orders only', mods: out }));
  console.log(`modprices.json: ${Object.keys(out).length} mods, ${failures} failures`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
