// Builds public/data/mods.json for the Builds tab from @wfcd/items, plus image paths from DE's
// Public Export (ExportManifest). The images are never downloaded here: the site loads them from
// content.warframe.com in the browser. If DE's export cannot be read, the previous paths are kept.
//   mods:    name -> { t: type, c: compatible with, r: rarity, max: max rank, p: polarity,
//                      dr: base drain (negative for auras and stances, which add capacity), x: fits the
//                      exilus slot, e: effects at max rank, s: the mod's text at max rank (one
//                      line each, the site scales the signed numbers to the rank), w: wiki page,
//                      d: best drop sources }
//   arcanes: name -> { t: type, r: rarity (C U R L, C when unknown), max: max rank, w, d }
//   every mod, arcane and item also has i: its image path under PublicExport (or null)
//   arcanes also keep s: the text at each rank (lines deduplicated), for the hover zoom
//   img:     { sets: prime set -> image path, resources: resource -> image path, shards: "Crimson" or
//            "Tauforged Crimson" -> image path, misc: Forma, Orokin Reactor, Orokin Catalyst -> image path,
//            relics: "Lith Radiant" -> image path, mastery: mastery id -> image path }
//            for the Wishlist, Resources and Builds
//            and Resources tabs (needs items.json and farm.json, which are read if present)
//   items:   frames and weapons a build can be for -> { c: category, p: innate slot polarities,
//            a: aura or stance polarity, x: exilus polarity, cap: max rank, s: base stats }
// Run with: node scripts/build-mods.mjs
import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'public', 'data', 'mods.json');
const ITEMS_DIR = path.join(ROOT, 'node_modules', '@wfcd', 'items');
const load = (file) => require(path.join(ITEMS_DIR, 'data', 'json', file));
const EXPORT_BASE = 'https://content.warframe.com/PublicExport';

// uniqueName -> image path, from DE's export manifest. The index is LZMA compressed and Node has
// no LZMA, so python3 decodes it (as in build-farm.mjs).
async function loadImages() {
  const get = async (url) => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
    return res;
  };
  const code = 'import lzma,sys;sys.stdout.buffer.write(lzma.LZMADecompressor(format=lzma.FORMAT_ALONE).decompress(sys.stdin.buffer.read()))';
  const lzma = Buffer.from(await (await get(`${EXPORT_BASE}/index_en.txt.lzma`)).arrayBuffer());
  const index = execFileSync('python3', ['-I', '-c', code], { input: lzma }).toString('utf8');
  const read = async (prefix, key) => {
    const name = index.split(/\s+/).find((line) => line.startsWith(prefix));
    if (!name) throw new Error(`${prefix} is not listed in the export index`);
    // DE's exports can hold raw control characters, which JSON.parse rejects.
    return JSON.parse((await (await get(`${EXPORT_BASE}/Manifest/${name}`)).text()).replace(/[\u0000-\u001f]/g, ' '))[key];
  };
  const manifest = new Map((await read('ExportManifest', 'Manifest')).map((x) => [x.uniqueName, x.textureLocation]));
  // Resources by name, as the Resources tab names them ("Rubedo" -> /Lotus/Types/Items/MiscItems/Rubedo).
  const resources = new Map();
  for (const r of await read('ExportResources_en', 'ExportResources')) if (!resources.has(r.name.toLowerCase())) resources.set(r.name.toLowerCase(), r.uniqueName);
  return { manifest, resources };
}
const readJson = async (file) => {
  try {
    return JSON.parse(await readFile(path.join(ROOT, 'public', 'data', file), 'utf8'));
  } catch {
    return null;
  }
};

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

// Effects the Builds tab can add up, read from the mod's text at max rank ("+55% Ability Strength",
// "On Kill:\n+30% Multishot for 20s. Stacks up to 5x."). Each is [stat, value, conditional, stacks].
// Text the tab cannot use (most augments, "chance to…") is left out.
const STAT_KEYS = [
  [/^Ability Strength$/, 'str'],
  [/^Ability Duration$/, 'dur'],
  [/^Ability Efficiency$/, 'eff'],
  [/^Ability Range$/, 'rng'],
  [/^Health$/, 'hp'],
  [/^Shield Capacity$/, 'sh'],
  [/^Armor$/, 'ar'],
  [/^Energy Max$/, 'en'],
  [/^Sprint Speed$/, 'spd'],
  [/^(?:Melee )?Damage$/, 'dmg'],
  [/^Multishot$/, 'ms'],
  [/^Critical Chance(?: \(x2 for Heavy Attacks\))?$/, 'cc'],
  [/^Critical Damage$/, 'cm'],
  [/^Status Chance$/, 'sc'],
  [/^(?:Fire Rate(?: \(x2 for Bows\))?|Attack Speed)$/, 'fr'],
  [/^Magazine Capacity$/, 'mag'],
  [/^Reload Speed$/, 'rl'],
  [/^(Impact|Puncture|Slash|Heat|Cold|Electricity|Toxin|Radiation|Magnetic|Blast|Corrosive|Gas|Viral)$/, (m) => m[1].toLowerCase()],
];
const CONDITION = /^on |when|while|stacks|combo|for \d|after|per |during|if /i;
function effects(item) {
  const top = item.levelStats?.at(-1)?.stats ?? [];
  const out = [];
  for (const entry of top) {
    const lines = entry.replace(/<[^>]+>/g, '').split(/\\n|\n/).map((l) => l.trim()).filter(Boolean);
    const header = lines.length > 1 && /:$/.test(lines[0]);
    const stacks = Number(entry.match(/Stacks up to (\d+)x/i)?.[1] ?? 1);
    for (const line of header ? lines.slice(1) : lines) {
      const m = line.match(/^([+-]?\d+(?:\.\d+)?)%\s+(.+)$/);
      if (!m) continue;
      let label = m[2];
      let tail = '';
      const cut = label.match(/\s+(for \d.*|when .*|while .*|stacks .*|on .*)$|\.\s.*$|\.$/i);
      if (cut) {
        tail = cut[0];
        label = label.slice(0, cut.index);
      }
      const hit = STAT_KEYS.find(([re]) => re.test(label));
      if (!hit) continue;
      const key = typeof hit[1] === 'function' ? hit[1](label.match(hit[0])) : hit[1];
      const cond = header || CONDITION.test(tail);
      out.push([key, Number(m[1]), cond ? 1 : 0, cond ? stacks : 1]);
    }
  }
  return out;
}

// The card text at max rank, as the game shows it on the full card: tags removed, one line each.
const modText = (item) =>
  (item.levelStats?.at(-1)?.stats ?? [])
    .flatMap((entry) => entry.replace(/<[^>]+>/g, '').split(/\\n|\n/))
    .map((l) => l.trim())
    .filter(Boolean);

// Several records share a name: starter and hidden variants live under Beginner, Intermediate and
// Expert folders (an "Expert" Point Strike has +275% at rank 10, the real one +150% at rank 5).
// Keep the regular one: tradable, outside those folders, then the highest rank.
function pick(records) {
  const byName = new Map();
  for (const r of records) {
    const prev = byName.get(r.name);
    const score = (x) =>
      (x.tradable ? 1000 : 0) +
      (/\/(Beginner|Intermediate|Expert)\//.test(x.uniqueName) && !/^Primed /.test(x.name) ? 0 : 500) +
      (x.fusionLimit ?? x.levelStats?.length ?? 0) +
      (x.drops?.length ? 1 : 0);
    if (!prev || score(r) > score(prev)) byName.set(r.name, r);
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

async function main() {
  const pkg = JSON.parse(await readFile(path.join(ITEMS_DIR, 'package.json'), 'utf8'));
  let previous = null;
  try {
    previous = JSON.parse(await readFile(OUT, 'utf8'));
  } catch {}
  let images = null;
  try {
    images = await loadImages();
  } catch (err) {
    console.warn(`Images: keeping the previous paths, DE's export could not be read (${err.message})`);
  }
  const img = (table, x) => (images ? images.manifest.get(x.uniqueName) ?? null : previous?.[table]?.[x.name]?.i ?? null);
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
      e: effects(m),
      s: modText(m),
      i: img('mods', m),
      w: m.wikiaUrl ?? null,
      d: bestDrops(m),
    };
  }
  const arcanes = {};
  for (const a of pick(load('Arcanes.json'))) {
    // levelStats has one entry per rank including rank 0. A few records lack it: those are rank 5.
    const ranks = a.levelStats?.length ? a.levelStats.length - 1 : 5;
    arcanes[a.name] = { t: (a.type ?? 'Arcane').replace(/ Arcane$/, ''), r: RARITY[a.rarity] ?? 'C', max: ranks, i: img('arcanes', a), w: a.wikiaUrl ?? null, d: bestDrops(a), s: (a.levelStats ?? []).map((l) => [...new Set((l.stats ?? []).join('\n').replace(/\\n/g, '\n').split('\n'))].join('\n')) };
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
        i: img('items', it),
        s,
      };
    }
  }

  // Pictures for the Wishlist (each prime set's frame or weapon) and the Resources tab.
  const extra = { sets: {}, resources: {}, shards: {}, misc: {}, relics: {}, mastery: {} };
  if (images) {
    // Archon shards for Builds: DE names them after the Archon (Amar is Crimson) and Mythic is Tauforged.
    const SHARD_CODES = { Crimson: 'Amar', Azure: 'Boreal', Amber: 'Nira', Emerald: 'Green', Topaz: 'Orange', Violet: 'Violet' };
    for (const [color, code] of Object.entries(SHARD_CODES)) {
      const base = `/Lotus/Types/Gameplay/NarmerSorties/ArchonCrystal${code}`;
      const i = images.manifest.get(base);
      const t = images.manifest.get(`${base}Mythic`);
      if (i) extra.shards[color] = i;
      if (t) extra.shards[`Tauforged ${color}`] = t;
    }
    // Relic icons for the Relics tab, per era and refinement ("Lith Radiant"), as the game shows them:
    // bronze Intact, silver Exceptional, gold Flawless, platinum Radiant.
    const ERAS = { Lith: 'T1VoidProjection', Meso: 'T2VoidProjection', Neo: 'T3VoidProjection', Axi: 'T4VoidProjection', Requiem: 'T5VoidProjectionImmortal' };
    const REFS = { Intact: 'Bronze', Exceptional: 'Silver', Flawless: 'Gold', Radiant: 'Platinum' };
    for (const [era, code] of Object.entries(ERAS))
      for (const [ref, metal] of Object.entries(REFS)) {
        const i = images.manifest.get(`/Lotus/Types/Game/Projections/${code}A${metal}`);
        if (i) extra.relics[`${era} ${ref}`] = i;
      }
    // Forma, Orokin Reactor and Catalyst for the Finish this build tiles.
    for (const [name, id] of [['Forma', 'Forma'], ['Orokin Reactor', 'OrokinReactor'], ['Orokin Catalyst', 'OrokinCatalyst']]) {
      const i = images.manifest.get(`/Lotus/Types/Items/MiscItems/${id}`);
      if (i) extra.misc[name] = i;
    }
    // Every masterable item's picture for the Mastery grid, keyed by its id (DE's uniqueName).
    for (const m of (await readJson('items.json'))?.mastery ?? []) {
      const i = images.manifest.get(m.id);
      if (i) extra.mastery[m.id] = i;
    }
    for (const [name, set] of Object.entries((await readJson('items.json'))?.sets ?? {})) {
      const i = images.manifest.get(set.id);
      if (i) extra.sets[name] = i;
    }
    for (const name of (await readJson('farm.json'))?.resources ?? []) {
      const i = images.manifest.get(images.resources.get(name.toLowerCase()));
      if (i) extra.resources[name] = i;
    }
  } else if (previous?.img) Object.assign(extra, previous.img);

  const out = { generatedAt: new Date().toISOString(), source: `@wfcd/items ${pkg.version}`, imageBase: EXPORT_BASE, mods, arcanes, items, img: extra };
  if (previous && JSON.stringify({ ...previous, generatedAt: null }) === JSON.stringify({ ...out, generatedAt: null })) {
    console.log('mods.json unchanged');
    return;
  }
  await writeFile(OUT, JSON.stringify(out));
  const withImage = (o) => Object.values(o).filter((x) => x.i).length;
  console.log(
    `mods.json: ${Object.keys(mods).length} mods (${withImage(mods)} with images), ${Object.keys(arcanes).length} arcanes ` +
      `(${withImage(arcanes)}), ${Object.keys(items).length} frames and weapons (${withImage(items)}), ` +
      `images for ${Object.keys(extra.sets).length} prime sets, ${Object.keys(extra.resources).length} resources and ${Object.keys(extra.shards).length} shards`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
