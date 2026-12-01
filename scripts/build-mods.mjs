// Builds public/data/mods.json for the Builds tab from @wfcd/items (no network needed):
//   mods:    name -> { t: type, c: compatible with, r: rarity, max: max rank, p: polarity,
//                      dr: base drain (negative for auras and stances, which add capacity), x: fits the
//                      exilus slot, w: wiki page, d: best drop sources }
//   arcanes: name -> { t: type, max: max rank, w, d }
//   items:   frames and weapons a build can be for -> { c: category, p: innate slot polarities,
//            a: aura or stance polarity, x: exilus polarity, cap: max rank, s: base stats }
// Run with: node scripts/build-mods.mjs
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'public', 'data', 'mods.json');
const ITEMS_DIR = path.join(ROOT, 'node_modules', '@wfcd', 'items');
const load = (file) => require(path.join(ITEMS_DIR, 'data', 'json', file));

const RARITY = { Common: 'C', Uncommon: 'U', Rare: 'R', Legendary: 'L' };
// Not mods you hunt for a build: Focus schools, internal set bonus entries, Rivens (each one is unique).
const SKIP_TYPE = /Focus Way|Riven|Transmutation|Peculiar/;

// The three most likely places to get it, from DE's drop tables. Some records carry drops of
// another item (Serration lists Spectral Serration), so only drops of the item itself count.
const bestDrops = (item) =>
  (item.drops ?? [])
    .filter((d) => d.type === item.name && d.chance > 0)
    .sort((a, b) => b.chance - a.chance)
    .filter((d, i, all) => all.findIndex((x) => x.location === d.location) === i)
    .slice(0, 3)
    .map((d) => [d.location, Math.round(d.chance * 100) / 100]);

// Several records share a name (Conclave and starter copies): keep the tradable one with the
// highest rank, which is the one players build with.
function pick(records) {
  const byName = new Map();
  for (const r of records) {
    const prev = byName.get(r.name);
    const score = (x) => (x.tradable ? 1000 : 0) + (x.fusionLimit ?? x.levelStats?.length ?? 0) + (x.drops?.length ? 1 : 0);
    if (!prev || score(r) > score(prev)) byName.set(r.name, r);
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

async function main() {
  const pkg = JSON.parse(await readFile(path.join(ITEMS_DIR, 'package.json'), 'utf8'));
  const mods = {};
  for (const m of pick(load('Mods.json').filter((m) => RARITY[m.rarity] && !SKIP_TYPE.test(m.type ?? '')))) {
    mods[m.name] = {
      t: m.type.replace(/ Mod$/, ''),
      c: m.compatName ?? null,
      r: RARITY[m.rarity],
      max: m.fusionLimit ?? 0,
      p: m.polarity ?? null,
      dr: m.baseDrain ?? 0,
      x: Boolean(m.isUtility || m.isExilus),
      w: m.wikiaUrl ?? null,
      d: bestDrops(m),
    };
  }
  const arcanes = {};
  for (const a of pick(load('Arcanes.json'))) {
    // levelStats has one entry per rank including rank 0. A few records lack it: those are rank 5.
    const ranks = a.levelStats?.length ? a.levelStats.length - 1 : 5;
    arcanes[a.name] = { t: (a.type ?? 'Arcane').replace(/ Arcane$/, ''), max: ranks, w: a.wikiaUrl ?? null, d: bestDrops(a) };
  }

  // Frames and weapons, with what capacity and stats need. Base stats are at max rank.
  const items = {};
  const num = (v, d = 3) => (typeof v === 'number' ? Math.round(v * 10 ** d) / 10 ** d : null);
  const ITEM_FILES = { 'Warframes.json': 'Warframe', 'Primary.json': 'Primary', 'Secondary.json': 'Secondary', 'Melee.json': 'Melee' };
  for (const [file, c] of Object.entries(ITEM_FILES)) {
    for (const it of pick(load(file).filter((x) => c !== 'Warframe' || x.type === 'Warframe'))) {
      const s =
        c === 'Warframe'
          ? { hp: it.health, sh: it.shield, ar: it.armor, en: it.power, spd: num(it.sprintSpeed) }
          : {
              dmg: Object.fromEntries(
                Object.entries(it.damage ?? {}).filter(([k, v]) => k !== 'total' && v > 0).map(([k, v]) => [k, num(v)]),
              ),
              cc: num(it.criticalChance),
              cm: num(it.criticalMultiplier),
              sc: num(it.procChance),
              fr: num(it.fireRate),
              ms: num(it.multishot) ?? 1,
              mag: it.magazineSize ?? null,
              rl: num(it.reloadTime),
              ...(c === 'Melee' ? { rng: num(it.range) } : {}),
            };
      items[it.name] = {
        c,
        t: it.type,
        p: it.polarities ?? [],
        a: (c === 'Warframe' ? it.aura : it.stancePolarity) ?? null,
        x: it.exilusPolarity ?? null,
        cap: it.maxLevelCap ?? 30,
        s,
      };
    }
  }

  const out = { generatedAt: new Date().toISOString(), source: `@wfcd/items ${pkg.version}`, mods, arcanes, items };
  let previous = null;
  try {
    previous = JSON.parse(await readFile(OUT, 'utf8'));
  } catch {}
  if (previous && JSON.stringify({ ...previous, generatedAt: null }) === JSON.stringify({ ...out, generatedAt: null })) {
    console.log('mods.json unchanged');
    return;
  }
  await writeFile(OUT, JSON.stringify(out));
  console.log(`mods.json: ${Object.keys(mods).length} mods, ${Object.keys(arcanes).length} arcanes, ${Object.keys(items).length} frames and weapons`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
