// Builds public/data/demo.json: a made-up vault to try the site with (open it with ?demo, it lives
// under its own storage key, so a real vault is never touched). Deterministic: a seeded random
// generator picks the same relics, parts, mods and mastered items every run.
// Needs public/data/items.json, mods.json and farm.json. Run with: node scripts/build-demo.mjs
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = async (f) => JSON.parse(await readFile(path.join(ROOT, 'public', 'data', f), 'utf8'));

// Mulberry32: small, seeded, good enough to pick sample data.
let seed = 20261206;
const rand = () => {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const int = (a, b) => a + Math.floor(rand() * (b - a + 1));
const pick = (xs, n) => {
  const pool = [...xs];
  const out = [];
  while (out.length < n && pool.length) out.push(pool.splice(Math.floor(rand() * pool.length), 1)[0]);
  return out;
};

async function main() {
  const [items, mods, farm] = await Promise.all([read('items.json'), read('mods.json'), read('farm.json')]);
  const must = (ok, what) => {
    if (!ok) throw new Error(`demo: ${what} is not in the game data`);
  };

  // Relics: some dropping today, some vaulted, with a few refined ones.
  const farmable = Object.keys(items.relics).filter((r) => items.relics[r].farmable);
  const vaulted = Object.keys(items.relics).filter((r) => !items.relics[r].farmable);
  const relics = {};
  for (const r of [...pick(farmable, 18), ...pick(vaulted, 10)]) {
    const c = { intact: int(1, 6) };
    if (rand() < 0.25) c.radiant = int(1, 2);
    if (rand() < 0.15) c.exceptional = 1;
    relics[r] = c;
  }

  // Wishlist: two sets whose relics drop today and two vaulted ones.
  const dropping = new Set(farmable);
  const setFarmable = (s) => items.sets[s].parts.some((p) => (items.parts[p.name]?.relics ?? []).some((r) => dropping.has(r)));
  const sets = Object.keys(items.sets).filter((s) => items.sets[s].category === 'Warframe' || items.sets[s].category === 'Primary');
  const wishlist = [...pick(sets.filter(setFarmable), 2), ...pick(sets.filter((s) => !setFarmable(s)), 2)];
  // Sets that show every case on the Wishlist: Burston (an expensive part whose relics are cheap: buy
  // relics), Citrine (a part and relic nobody sells: farm it), Loki
  // (vaulted: buy the part) and Acceltra (every part owned: ready to build).
  for (const s of ['Burston Prime', 'Citrine Prime', 'Loki Prime', 'Acceltra Prime']) {
    must(items.sets[s], s);
    if (!wishlist.includes(s)) wishlist.push(s);
  }

  // Prime parts: one of each part for half the wishlist, plus spares to sell or trade for ducats.
  const parts = {};
  for (const s of wishlist) for (const p of items.sets[s].parts) if (rand() < 0.45) parts[p.name] = p.count;
  for (const p of pick(Object.keys(items.parts).filter((p) => items.parts[p].sets.length), 35)) parts[p] = (parts[p] ?? 0) + int(1, 3);

  for (const p of items.sets['Acceltra Prime'].parts) parts[p.name] = Math.max(parts[p.name] ?? 0, p.count);
  for (const p of ['Burston Prime Receiver', 'Citrine Prime Chassis Blueprint']) delete parts[p];
  // Enough relics for Burston's blueprint that cracking them alone passes 90%: the Crack case.
  for (const r of items.parts['Burston Prime Blueprint'].relics.slice(0, 2)) relics[r] = { ...relics[r], intact: 8 };
  delete parts['Burston Prime Blueprint'];

  // Made-up prices, only in the demo, so the Wishlist shows Relics and Farm winning too (with real
  // prices buying the part nearly always wins). Merged over the real prices.
  const prices = {
    'Burston Prime Receiver': { sell: 400, sellMed: 420, buy: 350, sellers: 5 },
    // Farming wins when nobody sells the part or its relic: the only way left is to farm it.
    'Citrine Prime Chassis Blueprint': { sell: null, sellMed: null, buy: null, sellers: 0 },
    'Neo C11 Relic': { sell: null, sellMed: null, buy: null, sellers: 0 },
  };

  // Resources: some of what prime sets cost.
  const resources = {};
  for (const r of pick(farm.resources, 10)) resources[r] = int(1, 40) * 50;

  // Mastery: about a third of everything.
  const mastered = {};
  for (const m of items.mastery) if (rand() < 0.33) mastered[m.id] = true;

  // Mods: the usual frame and weapon mods at real ranks, and spare copies of common ones.
  const known = [
    ['Serration', 10], ['Split Chamber', 5], ['Point Strike', 3], ['Vital Sense', 5], ['Hornet Strike', 10], ['Pressure Point', 5],
    ['Vitality', 10], ['Redirection', 10], ['Steel Fiber', 10], ['Intensify', 5], ['Streamline', 5], ['Continuity', 5],
    ['Flow', 5], ['Stretch', 5], ['Fleeting Expertise', 5], ['Narrow Minded', 6], ['Overextended', 3], ['Primed Continuity', 10],
    ['Corrosive Projection', 5], ['Rush', 5], ['Enemy Sense', 5], ['Augur Message', 5], ['Augur Secrets', 3], ['Transient Fortitude', 6],
    ['Blind Rage', 7], ['Constitution', 3], ['Adaptation', 10], ['Rolling Guard', 3], ['Primed Reach', 5], ['Blood Rush', 7],
    ['Weeping Wounds', 10], ['Condition Overload', 5], ['Organ Shatter', 5], ['True Steel', 5], ['Heavy Caliber', 6], ['Infected Clip', 5],
  ];
  const modRanks = {};
  for (const [n, r] of known) {
    must(mods.mods[n], n);
    modRanks[n] = Math.min(r, mods.mods[n].max);
  }
  for (const n of pick(Object.keys(mods.mods).filter((m) => mods.mods[m].r === 'C' || mods.mods[m].r === 'U'), 90))
    if (!(n in modRanks)) modRanks[n] = int(0, Math.min(3, mods.mods[n].max));
  const modSpares = {};
  // Spares per rank: mostly unranked, a few at max rank so the Market shows both prices.
  for (const n of pick(Object.keys(modRanks), 40)) {
    modSpares[n] = { 0: int(1, 4) };
    if (int(0, 3) === 0) modSpares[n][mods.mods[n].max] = 1;
  }

  // Arcanes, in copies (21 make a rank 5).
  // Your copy's rank (one serves every build), and spares at their ranks.
  const arcanes = { 'Arcane Energize': 5, 'Arcane Grace': 3, 'Molt Augmented': 2, 'Arcane Guardian': 5, 'Primary Merciless': 5, 'Arcane Avenger': 1 };
  const arcSpares = { 'Arcane Guardian': { 0: 4 }, 'Arcane Grace': { 0: 2, 1: 1 }, 'Arcane Energize': { 5: 1 } };
  for (const a of Object.keys(arcanes)) must(mods.arcanes[a], a);

  // Builds: a finished Loki, a Loki still to plan, and a weapon.
  const pols = (item) => {
    const it = mods.items[item];
    must(it, item);
    return { n: Array.from({ length: 8 }, (_, i) => it.p?.[i] ?? ''), top: it.a ?? '', x: it.x ?? '' };
  };
  const slot = (name, rank, i) => ({ name, rank, slot: 'n', pos: i });
  const builds = [
    {
      id: 'demo-loki', item: 'Loki Prime', name: 'Invisible Loki', link: '', pols: pols('Loki Prime'),
      mods: [
        { name: 'Corrosive Projection', rank: 5, slot: 'aura' },
        slot('Primed Continuity', 10, 0), slot('Narrow Minded', 10, 1), slot('Fleeting Expertise', 5, 2), slot('Streamline', 5, 3),
        slot('Vitality', 10, 4), slot('Flow', 5, 5), slot('Augur Message', 5, 6), slot('Constitution', 3, 7),
      ],
      arcanes: [{ name: 'Arcane Energize', rank: 5 }, { name: 'Molt Augmented', rank: 5 }],
      shards: [{ color: 'Azure', tau: false, done: true }, { color: 'Azure', tau: false, done: true }, { color: 'Violet', tau: true, done: false }],
      forma: 2, potato: 'done', cond: [],
    },
    {
      id: 'demo-loki-2', item: 'Loki Prime', name: 'Loki tank', link: '', pols: pols('Loki Prime'),
      mods: [slot('Adaptation', 10, 0), slot('Rolling Guard', 10, 1), slot('Redirection', 10, 2), slot('Steel Fiber', 10, 3)],
      arcanes: [{ name: 'Arcane Guardian', rank: 5 }], shards: [], forma: 0, potato: 'need', cond: [],
    },
    {
      id: 'demo-soma', item: 'Soma Prime', name: 'Soma crit', link: '', pols: pols('Soma Prime'),
      mods: [slot('Serration', 10, 0), slot('Split Chamber', 5, 1), slot('Point Strike', 5, 2), slot('Vital Sense', 5, 3), slot('Heavy Caliber', 10, 4)],
      arcanes: [{ name: 'Primary Merciless', rank: 5 }], shards: [], forma: 1, potato: 'need', cond: [],
    },
  ];
  for (const b of builds) for (const m of b.mods) must(mods.mods[m.name], m.name);
  // Missing gear that drops from missions, so Missions and Where to farm show the Builds goal:
  // Vital Sense for the Soma, and Arcane Avenger for the Loki tank (you own none of either).
  delete modRanks['Vital Sense'];
  if (modSpares['Vital Sense']) delete modSpares['Vital Sense'];
  delete arcanes['Arcane Avenger'];
  builds[1].arcanes.push({ name: 'Arcane Avenger', rank: 3 });

  const demo = {
    v: 1, arcV: 2, relics, parts, resources, wishlist, mastered, mods: modRanks, modSpares, arcanes, arcSpares, builds,
    wallet: { endo: 40000, credits: 1500000 }, settings: { ducatRatio: 10 }, savedAt: 0,
  };
  const out = { ...demo, demoPrices: prices };
  await writeFile(path.join(ROOT, 'public', 'data', 'demo.json'), JSON.stringify(out));
  console.log(
    `demo.json: ${Object.keys(relics).length} relics, ${Object.keys(parts).length} parts, ${wishlist.length} wishlist sets, ` +
      `${Object.keys(mastered).length} mastered, ${Object.keys(modRanks).length} mods, ${builds.length} builds`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
