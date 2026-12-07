// Loki's Vault: all UI logic. Vanilla ES module, no build step.
// Game data comes from data/items.json and data/prices.json (built by scripts/).
// The player's inventory lives in localStorage under STORE_KEY.

import { readScreens, combinePasses, createFuzzy } from './ocr.js';

// ?demo in the address opens a made-up vault (data/demo.json) under its own key, with sync off, so
// the real vault is never touched. Added 2026-12-06 so Danilo can try features on sample data.
const DEMO = new URLSearchParams(location.search).has('demo');
const STORE_KEY = DEMO ? 'lokisvault:demo' : 'lokisvault:v1';
const REFS = ['intact', 'exceptional', 'flawless', 'radiant'];
const REF_LABEL = { intact: 'Intact', exceptional: 'Exceptional', flawless: 'Flawless', radiant: 'Radiant' };

const view = document.getElementById('view');
let DATA = null; // items.json
let FARM = null; // farm.json: recipes, planet resources, mission rewards (null if it could not load)
let MODS = null; // mods.json: mods, arcanes, frames and weapons for the Builds tab (null if it could not load)
let PRICES = {}; // prices.json -> prices
let PRICES_AT = null;
let MODPRICES = {}; // modprices.json -> mods: name -> { slug, max, r0, top } (unranked and maxed prices)
let MODPRICES_AT = null;
let ARCPRICES = {}; // modprices.json -> arcanes: same shape as MODPRICES
let state = null;
const ui = {}; // per tab filters and transient UI state, not persisted

// ---- Helpers ---------------------------------------------------------------

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const fmtNum = (n, digits = 0) => (n == null ? '–' : Number(n).toLocaleString('en', { maximumFractionDigits: digits }));
const fmtP = (n, digits = 0) => (n == null ? '–' : `${fmtNum(n, digits)}p`);
const fmtD = (n, digits = 0) => (n == null ? '–' : `${fmtNum(n, digits)} d`);
const fmtPct = (n) => (n == null ? '–' : `${fmtNum(n, 1)}%`);
const pct = (a, b) => (b ? Math.min(100, (a / b) * 100) : 0);
const bar = (a, b) => `<div class="bar"><span style="width:${pct(a, b).toFixed(1)}%"></span></div>`;

const priceEntry = (name) => PRICES[name] ?? null;
// A built item used as an ingredient (Bronco Prime for Akbronco Prime) trades as its set.
const priceKey = (name) => (PRICES[name] || !DATA?.parts[name]?.built ? name : `${name} Set`);
// The price is the cheapest seller who is in game right now (as of the daily refresh).
const priceOf = (name) => PRICES[priceKey(name)]?.sell ?? PRICES[priceKey(name)]?.sellMed ?? null;
const setPrice = (set) => priceOf(`${set} Set`);
const relicPrice = (relic) => priceOf(`${relic} Relic`);
const marketUrl = (name) => (PRICES[priceKey(name)]?.slug ? `https://warframe.market/items/${PRICES[priceKey(name)].slug}` : null);
// Opens the item's warframe.market page in a new tab, where you place the sell order yourself.
const sellLink = (name) =>
  marketUrl(name)
    ? `<a class="sell-link" href="${esc(marketUrl(name))}" target="_blank" rel="noopener" title="Open ${esc(name)} on warframe.market to list it for sale">Sell ↗</a>`
    : '';

function toast(msg, undoable = false) {
  document.querySelector('.toast')?.remove();
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  if (undoable) {
    const b = document.createElement('button');
    b.className = 'small';
    b.textContent = 'Undo';
    b.addEventListener('click', () => {
      el.remove();
      undo();
    });
    el.append(' ', b);
  }
  document.body.append(el);
  setTimeout(() => el.remove(), undoable ? 7000 : 2400);
}

// Browsers can block a page's dialogs (after "Prevent this page from creating additional dialogs",
// or in some in-app browsers). confirm() then answers Cancel at once without showing anything, so
// the button seems dead. An answer faster than anyone can click means the dialog was blocked:
// say so, and return null so callers can tell it apart from a real Cancel.
// Confirmations use the site's own dialog, not the browser's (Danilo, 2026-12-06): a box over the
// page with the question and two buttons. Resolves true for the confirm button, false for Cancel,
// Escape or a click outside. Options: ok (the confirm button's words), cancel, danger (red button).
function ask(message, { ok = 'OK', cancel = 'Cancel', danger = false } = {}) {
  return new Promise((resolve) => {
    const back = document.createElement('div');
    back.className = 'ask-back';
    back.innerHTML = `<div class="ask-box" role="alertdialog" aria-modal="true" aria-labelledby="ask-msg">
      <p id="ask-msg">${esc(message).replace(/\n/g, '<br>')}</p>
      <div class="ask-btns"><button type="button" data-a="no">${esc(cancel)}</button><button type="button" data-a="yes" class="${danger ? 'danger-solid' : 'primary'}">${esc(ok)}</button></div>
    </div>`;
    const done = (v) => {
      removeEventListener('keydown', key, true);
      back.remove();
      resolve(v);
    };
    const key = (e) => {
      if (e.key === 'Escape') (e.preventDefault(), done(false));
      if (e.key === 'Enter') (e.preventDefault(), done(true));
    };
    back.addEventListener('click', (e) => {
      if (e.target === back || e.target.dataset.a === 'no') done(false);
      else if (e.target.dataset.a === 'yes') done(true);
    });
    addEventListener('keydown', key, true);
    document.body.append(back);
    back.querySelector('[data-a=yes]').focus();
  });
}

// ---- State -----------------------------------------------------------------

const emptyState = () => ({
  v: 1,
  savedAt: 0,
  relics: {},
  parts: {},
  resources: {},
  wishlist: [],
  mastered: {},
  mods: {}, // mod name -> rank of your copy (0 counts: you own it unranked)
  modSpares: {}, // mod name -> { rank: count } copies beyond yours, kept per rank (what you could sell)
  arcanes: {}, // arcane name -> rank of your copy, shared by every build like a mod (0 counts)
  arcSpares: {}, // arcane name -> { rank: count } copies beyond yours
  arcV: 2, // arcanes hold a rank since 2026-12-06 (they held copies before)
  builds: [],
  wallet: {}, // { endo, credits }
  settings: { ducatRatio: 10 },
});

// Accepts anything JSON shaped and returns a clean state, dropping unknown names and zero counts.
function sanitize(raw) {
  const s = emptyState();
  if (!raw || typeof raw !== 'object') return s;
  for (const [name, counts] of Object.entries(raw.relics ?? {})) {
    if (!DATA.relics[name] || !counts) continue;
    const c = {};
    for (const r of REFS) if (Number(counts[r]) > 0) c[r] = Math.floor(Number(counts[r]));
    if (Object.keys(c).length) s.relics[name] = c;
  }
  for (const [name, n] of Object.entries(raw.parts ?? {})) {
    if (DATA.parts[name] && Number(n) > 0) s.parts[name] = Math.floor(Number(n));
  }
  // Without farm.json the names cannot be checked, and dropping them would lose the counts.
  for (const [name, n] of Object.entries(raw.resources ?? {})) {
    if (Number(n) > 0 && (!FARM || FARM.resources.includes(name))) s.resources[name] = Math.floor(Number(n));
  }
  // Mods you own, by rank. 0 is a real rank here, so only missing or invalid values are dropped.
  for (const [name, r] of Object.entries(raw.mods ?? {})) {
    if (r == null || r === '' || !(Number(r) >= 0) || (MODS && !MODS.mods[name])) continue;
    s.mods[name] = Math.min(Math.floor(Number(r)), MODS?.mods[name]?.max ?? 99);
  }
  // Spares are kept per rank since 2026-12-06 (Danilo): a plain number from before is unranked spares.
  for (const [name, v] of Object.entries(raw.modSpares ?? {})) {
    if (MODS && !MODS.mods[name]) continue;
    const by = cleanSpares(typeof v === 'object' ? v : { 0: v }, MODS?.mods[name]?.max ?? 99);
    if (by) s.modSpares[name] = by;
  }
  s.builds = (Array.isArray(raw.builds) ? raw.builds : []).map(cleanBuild).filter(Boolean);
  // Every build has a name (Danilo, 2026-12-06): unnamed ones get their item and a number.
  for (const b of s.builds) if (!b.name) b.name = nextBuildName(b.item, s.builds);
  // Arcane copies are one collection since 2026-12-05. Older saves kept them per build: add those up.
  const arcSrc = raw.arcanes && typeof raw.arcanes === 'object' ? raw.arcanes
    : (Array.isArray(raw.builds) ? raw.builds : []).flatMap((b) => (Array.isArray(b?.arcanes) ? b.arcanes : [])).reduce((acc, a) => {
        if (a?.name && Number(a.have) > 0) acc[a.name] = (acc[a.name] ?? 0) + Number(a.have);
        return acc;
      }, {});
  // Since 2026-12-06 an arcane is your copy at a rank plus spares per rank, one copy serving every
  // build (Danilo). Older saves held copies: the most copies make your rank, the rest become spares
  // at the highest ranks they make.
  const newArc = raw.arcV === 2;
  for (const [name, v] of Object.entries(arcSrc)) {
    const info = MODS?.arcanes[name];
    if (MODS && !info) continue;
    const max = info?.max ?? 5;
    if (newArc) {
      if (v == null || v === '' || !(Number(v) >= 0)) continue;
      s.arcanes[name] = Math.min(Math.floor(Number(v)), max);
      continue;
    }
    let left = Math.floor(Number(v));
    if (!(left > 0)) continue;
    const take = () => {
      const r = Math.min(arcaneRankOf(left), max);
      left -= arcaneCopies(r);
      return r;
    };
    s.arcanes[name] = take();
    const sp = {};
    while (left > 0) {
      const r = take();
      sp[r] = (sp[r] ?? 0) + 1;
    }
    if (Object.keys(sp).length) s.arcSpares[name] = sp;
  }
  for (const [name, v] of Object.entries(newArc ? raw.arcSpares ?? {} : {})) {
    if (MODS && !MODS.arcanes[name]) continue;
    const by = cleanSpares(v, MODS?.arcanes[name]?.max ?? 5);
    if (by) s.arcSpares[name] = by;
  }
  // Your copy is your highest ranked one (it is what the cards show and what builds use): a spare
  // ranked above it trades places with it.
  for (const [own, spares] of [[s.mods, s.modSpares], [s.arcanes, s.arcSpares]])
    for (const [name, by] of Object.entries(spares)) {
      const top = Math.max(...Object.keys(by).map(Number));
      if (own[name] != null && top <= own[name]) continue;
      if (own[name] != null) by[own[name]] = (by[own[name]] ?? 0) + 1;
      own[name] = top;
      if (!(by[top] -= 1)) delete by[top];
      if (!Object.keys(by).length) delete spares[name];
    }
  for (const k of ['endo', 'credits']) if (Number(raw.wallet?.[k]) > 0) s.wallet[k] = Math.floor(Number(raw.wallet[k]));
  s.wishlist = [...new Set((Array.isArray(raw.wishlist) ? raw.wishlist : []).filter((n) => DATA.sets[n]))];
  for (const [id, v] of Object.entries(raw.mastered ?? {})) if (v) s.mastered[id] = true;
  const ratio = Number(raw.settings?.ducatRatio);
  if (ratio > 0) s.settings.ducatRatio = ratio;
  const below = Number(raw.settings?.dissolveBelow);
  if (below > 0) s.settings.dissolveBelow = below; // mods priced under this many plat: dissolve
  if (raw.settings?.cards === 'compact') s.settings.cards = 'compact'; // mod cards: full (default) or compact
  if ([80, 95].includes(Number(raw.settings?.relicSure))) s.settings.relicSure = Number(raw.settings.relicSure); // buy part or relics, 90 when absent
  s.savedAt = Number(raw.savedAt) > 0 ? Number(raw.savedAt) : 0;
  return s;
}

function loadState() {
  try {
    return sanitize(JSON.parse(localStorage.getItem(STORE_KEY) || 'null'));
  } catch {
    return emptyState();
  }
}

function writeLocal() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(state));
    return true;
  } catch {
    toast('Could not save: browser storage is unavailable');
    return false;
  }
}

// Every change goes through here. savedAt lets sync tell which copy is newer.
function save(msg, undoable = false) {
  state = sanitize({ ...state, savedAt: Date.now() });
  if (!writeLocal()) return;
  if (msg) toast(msg, undoable);
  schedulePush();
}

// Undo: a copy of the vault is kept before each change that removes or overwrites something.
// It lives in memory only, so it covers this visit to the site.
const undoStack = [];
function checkpoint() {
  undoStack.push(JSON.stringify(state));
  if (undoStack.length > 20) undoStack.shift();
}
function undo() {
  const prev = undoStack.pop();
  if (!prev) return toast('Nothing to undo');
  state = sanitize(JSON.parse(prev));
  save('Undone');
  render();
}

// ---- Derived inventory -----------------------------------------------------

const relicTotal = (name) => sum(REFS.map((r) => state.relics[name]?.[r] ?? 0));
const bestRef = (name) => [...REFS].reverse().find((r) => state.relics[name]?.[r] > 0) ?? 'intact';
const owned = (part) => state.parts[part] ?? 0;

// Parts needed by the wishlist: part name -> total count across wishlist sets.
function needs() {
  const need = {};
  for (const set of state.wishlist) for (const p of DATA.sets[set]?.parts ?? []) need[p.name] = (need[p.name] ?? 0) + p.count;
  return need;
}
const missingOf = (need, part) => Math.max(0, (need[part] ?? 0) - owned(part));
const spareOf = (need, part) => Math.max(0, owned(part) - (need[part] ?? 0));

const setComplete = (set) => DATA.sets[set].parts.every((p) => owned(p.name) >= p.count);

// Chance, in percent, that one opening at a refinement gives a part your wishlist still needs.
const wantedChance = (name, ref, need) =>
  sum(DATA.relics[name].rewards.filter((w) => missingOf(need, w.item) > 0).map((w) => w.chance[ref] ?? 0));

// What a relic gives per opening (one fissure run) for each goal, and what refining it adds per
// 100 Void Traces spent. Refining raises rare drops and lowers common ones, so for some relics and
// goals it adds nothing.
const RELIC_GOALS = {
  wanted: { label: 'Wanted', of: (r, ref, need) => wantedChance(r, ref, need), fmt: (v) => fmtPct(v) },
  plat: { label: 'Plat', of: (r, ref) => relicEV(r, ref).plat, fmt: (v) => fmtP(v, 1) },
  ducats: { label: 'Ducats', of: (r, ref) => relicEV(r, ref).ducats, fmt: (v) => fmtD(v, 1) },
};
const TRACE_COST = { exceptional: 25, flawless: 50, radiant: 100 };
// Best gain per 100 traces over Intact, across the three upgrades (0 when refining does not help).
function upgradeGain(name, goal, need) {
  const of = (ref) => RELIC_GOALS[goal].of(name, ref, need);
  const base = of('intact');
  return Math.max(0, ...Object.entries(TRACE_COST).map(([ref, cost]) => ((of(ref) - base) / cost) * 100));
}

// The most valuable single reward a relic can give, in plat.
const topDrop = (name) => Math.max(0, ...DATA.relics[name].rewards.map((w) => priceOf(w.item) ?? 0));

// Expected value of opening one relic at a refinement, in plat and ducats.
function relicEV(name, ref) {
  let plat = 0;
  let ducats = 0;
  for (const w of DATA.relics[name].rewards) {
    const c = (w.chance[ref] ?? 0) / 100;
    plat += c * (priceOf(w.item) ?? 0);
    ducats += c * (DATA.parts[w.item]?.ducats ?? 0);
  }
  return { plat, ducats };
}

const masteryItems = () => DATA.mastery;
const masteryXp = (items) => sum(items.map((m) => m.xp));

// ---- Views -----------------------------------------------------------------

const VIEWS = {};
const ACTIONS = {}; // click handlers: data-action
const CHANGES = {}; // change handlers: data-change
const FORMS = {}; // submit handlers: data-form
const INPUTS = {}; // live input handlers: data-input (debounced)

const head = (title, text) => `<div class="head"><div><h2>${esc(title)}</h2>${text ? `<p>${text}</p>` : ''}</div></div>`;
const stat = (label, value, sub = '', extra = '') =>
  `<div class="stat"><div class="label">${esc(label)}</div><div class="value">${value}</div>${sub ? `<div class="sub">${sub}</div>` : ''}${extra}</div>`;

// ---- Home ------------------------------------------------------------------------
// A setup guide for newcomers. Each step is ticked from the vault itself, so a returning player sees
// what is done and what is left, and the first open step is the one to do next.
function homeSteps() {
  const n = (o) => Object.keys(o ?? {}).length;
  const relics = sum(Object.values(state.relics).map((r) => sum(Object.values(r))));
  const parts = sum(Object.values(state.parts));
  const mastered = n(state.mastered);
  const mods = n(state.mods);
  const synced = !!readJson(SYNC_KEY)?.token;
  return [
    { tab: 'relics', title: 'Add your relics', done: relics > 0, have: `${fmtNum(relics)} relics`,
      how: 'Take screenshots of the Void Relics screen (one per era tab) and drop them in <a href="#data">Data</a>, or type them in the Relics tab. Refinement counts too (Intact to Radiant).' },
    { tab: 'parts', title: 'Add your prime parts', done: parts > 0, have: `${fmtNum(parts)} parts`,
      how: 'Screenshot Inventory → Prime Parts and drop the images in <a href="#data">Data</a>, or add them by hand in Prime parts.' },
    { tab: 'wishlist', title: 'Pick the prime sets you want', done: state.wishlist.length > 0, have: `${state.wishlist.length} sets`,
      how: 'Add sets to the Wishlist. Every missing part then shows which of your relics drop it and which relics you can farm today.' },
    { tab: 'resources', title: 'Add your resources', done: n(state.resources) > 0, have: `${n(state.resources)} resources`,
      how: 'Screenshot Inventory → Resources for <a href="#data">Data</a>. Only the resources your wishlist uses are kept, and Missions uses them to tell you where to farm.' },
    { tab: 'mastery', title: 'Mark what you have mastered', done: mastered > 0, have: `${fmtNum(mastered)} items`,
      how: 'Screenshot Profile → Equipment (MAX RANK tiles count) for <a href="#data">Data</a>, or use the bulk buttons in Mastery for a quick first fill.' },
    { tab: 'mods', title: 'Add your mods', done: mods > 0, have: `${fmtNum(mods)} mods`,
      how: 'In Data, pick Mods and paste your collection one mod per line, like <code>Serration R10</code> or <code>Vitality R0 x3</code>. The highest rank is your copy, the rest are spares at their ranks, and spares show up in the Market tab.' },
    { tab: 'arcanes', title: 'Add your arcanes', done: Object.keys(state.arcanes).length > 0, have: `${Object.keys(state.arcanes).length} arcanes`,
      how: 'In Data, pick Arcanes and paste them one per line, like <code>Arcane Energize R5</code> or <code>Molt Augmented R0 x7</code>. One copy serves every build, like mods, and spares show up in the Market tab.' },
    { tab: 'builds', title: 'Plan your builds', done: state.builds.length > 0, have: `${state.builds.length} builds`,
      how: 'Start a build for a frame or weapon and drag mods into its slots. It shows the Endo, Forma, arcanes and mods still missing.' },
    { tab: 'data', title: 'Keep a backup', done: synced, have: 'sync on',
      how: 'Everything lives in this browser only. Export a JSON backup in <a href="#data">Data</a> now and then, or turn on sync to keep it in a secret Gist on your own GitHub account.' },
  ];
}

VIEWS.home = () => {
  const steps = homeSteps();
  const done = steps.filter((x) => x.done).length;
  const next = steps.find((x) => !x.done);
  const fresh = done === 0;
  const daily = [
    ['missions', 'Missions', 'where to farm today: resources you are short of, relics for missing parts and the live Void Fissures'],
    ['relics', 'Relics', 'which relics to crack, by expected value and wanted parts'],
    ['trade', 'Market', 'what to sell for platinum, trade to Baro for ducats or dissolve, and what to farm for plat'],
    ['builds', 'Builds', 'the next mod to rank or find for the build you are working on'],
  ];
  return `
    ${head(fresh ? 'Welcome to the vault' : 'Welcome back', fresh
      ? 'Loki\'s Vault plans your prime sets, relics, mastery, builds and trades from what you own. Nothing reads the game, you fill it in once (screenshots make it quick) and keep it up to date. Follow the steps below in order, each one ticks itself once it has data.'
      : `${done} of ${steps.length} setup steps done.${next ? ` Next: <a href="#${next.tab}">${esc(next.title.toLowerCase())}</a>.` : ' Your vault is fully set up.'}`)}
    ${DEMO ? '' : `<p class="small muted" style="margin:-6px 0 12px">Want to look around first? <a href="?demo#home">Open the demo vault</a>, made-up data under its own name, your vault stays as it is.</p>`}
    <div class="panel">
      <h3 style="margin-top:0">Set up</h3>
      <div class="bar" style="margin-bottom:12px"><span style="width:${(done / steps.length) * 100}%"></span></div>
      <ol class="steps">
        ${steps.map((x) => `<li class="${x.done ? 'done' : x === next ? 'next' : ''}">
          <div class="step-head"><span class="step-mark" aria-hidden="true">${x.done ? '✓' : ''}</span>
            <a href="#${x.tab}"><b>${esc(x.title)}</b></a>
            ${x.done ? `<span class="badge done">${esc(x.have)}</span>` : x === next ? '<span class="badge gold">next</span>' : ''}</div>
          <p class="small muted">${x.how}</p></li>`).join('')}
      </ol>
    </div>
    <div class="panel">
      <h3 style="margin-top:0">Every session</h3>
      <ul class="daily">${daily.map(([t, name, what]) => `<li><a href="#${t}"><b>${name}</b></a>: ${what}</li>`).join('')}</ul>
      <p class="small muted" style="margin-bottom:0">After a play session, update what changed: relics opened, parts and mods you got, sets you built (Mark as built in the Wishlist uses up their parts). Market prices refresh once a day by themselves.</p>
    </div>`;
};

// Long pages render a first batch and grow on demand, instead of drawing hundreds of rows at once.
// The count resets whenever that page's filters change (filters is any JSON-able value).
const PAGE_SIZE = { relics: 48, parts: 24, wishlist: 12, mastery: 96, trade: 50, missions: 40, mods: 60, modsell: 50 };
const pages = {}; // key -> { sig, limit }
function page(key, items, filters = null) {
  const sig = JSON.stringify(filters);
  if (pages[key]?.sig !== sig) pages[key] = { sig, limit: PAGE_SIZE[key] };
  const { limit } = pages[key];
  const rest = items.length - limit;
  return {
    items: items.slice(0, limit),
    more:
      rest > 0
        ? `<div class="toolbar more-row">
             <button class="small" data-action="page-more" data-key="${key}">Show ${Math.min(rest, PAGE_SIZE[key])} more</button>
             <button class="small ghost" data-action="page-all" data-key="${key}">Show all ${items.length}</button>
             <span class="muted small">${limit} of ${items.length} shown</span>
           </div>`
        : '',
  };
}
ACTIONS['page-more'] = (el) => {
  pages[el.dataset.key].limit += PAGE_SIZE[el.dataset.key];
  render();
};
ACTIONS['page-all'] = (el) => {
  pages[el.dataset.key].limit = Infinity;
  render();
};

// ---- Relics ------------------------------------------------------------------

const relicIndex = () => (relicIndex.map ??= new Map(Object.keys(DATA.relics).map((k) => [norm(k), k])));
const resolveRelic = (text) => relicIndex().get(norm(text).replace(/\brelic\b/g, '').replace(/\s+/g, ' ').trim()) ?? null;

const ERA_ORDER = ['Lith', 'Meso', 'Neo', 'Axi', 'Requiem', 'Vanguard'];
const eraRank = (era) => (ERA_ORDER.includes(era) ? ERA_ORDER.indexOf(era) : ERA_ORDER.length);

const relicBadge = (name) =>
  DATA.relics[name].farmable ? '<span class="badge farm">Dropping now</span>' : '<span class="badge vault">Vaulted</span>';

function rewardLine(w, ref, need) {
  const part = DATA.parts[w.item];
  const want = missingOf(need, w.item) > 0;
  const meta = [fmtPct(w.chance[ref]), priceOf(w.item) != null ? fmtP(priceOf(w.item)) : '', part?.ducats ? fmtD(part.ducats) : '']
    .filter(Boolean)
    .join(' · ');
  return `<div class="reward ${w.rarity}${want ? ' want' : ''}"><span class="name">${esc(w.item)}</span><span class="meta">${meta}</span></div>`;
}

// Relics are laid out like the game's Void Relics screen (Danilo's pick on 2026-12-06): a grid of relic
// icons, each showing your counts, plat per opening and the wanted part it holds, and a click opens
// its details across the grid. The icon is DE's, from the Public Export, in the metal of the best
// refinement you own (mods.json img.relics, "Lith Radiant").
const relicIcon = (name, ref, cls = '') => {
  const era = DATA.relics[name]?.era;
  const path = MODS?.img?.relics?.[`${era} ${REF_LABEL[ref]}`] ?? MODS?.img?.relics?.[`${era} Intact`];
  return path ? artImg(path, `relic-ico ${cls}`) : `<span class="relic-ico relic-blank ${cls}" aria-hidden="true">◆</span>`;
};
const relicCounts = (name) => REFS.filter((r) => state.relics[name]?.[r] > 0).map((r) => `${state.relics[name][r]} ${REF_LABEL[r]}`).join(' · ');
// The wanted part this relic gives the best chance at, at the refinement you own.
function relicWant(name, need) {
  const ref = bestRef(name);
  return DATA.relics[name].rewards.filter((w) => missingOf(need, w.item) > 0).sort((a, b) => b.chance[ref] - a.chance[ref])[0] ?? null;
}
function relicTile(name, need) {
  const ref = bestRef(name);
  const w = relicWant(name, need);
  const open = ui.relicOpen === name;
  return `<button type="button" class="relic-t${open ? ' on' : ''}" data-action="relic-open" data-relic="${esc(name)}" aria-expanded="${open}">
    ${DATA.relics[name].farmable ? '' : '<span class="relic-vt">Vaulted</span>'}
    ${w ? '<span class="relic-star" title="Holds a part your wishlist needs">★</span>' : ''}
    ${relicIcon(name, ref)}
    <span class="relic-n">${esc(name)}</span>
    <span class="relic-c">${esc(relicCounts(name))}</span>
    <span class="relic-pp">${fmtP(RELIC_GOALS.plat.of(name, ref, need), 1)} <small>per opening</small></span>
    ${w ? `<span class="relic-w" title="${esc(w.item)}">★ ${esc(w.item.replace(/ Blueprint$/, ' BP'))} ${fmtPct(w.chance[ref])}</span>` : ''}
  </button>`;
}
function relicDetail(name, need) {
  const relic = DATA.relics[name];
  const ref = bestRef(name);
  const price = relicPrice(name);
  return `<section class="relic-open" aria-label="${esc(name)}">
    <header>
      <h3>${esc(name)} ${relicBadge(name)}${price != null ? ` <span class="small muted">${fmtP(price)} sealed</span>` : ''}</h3>
      <span><button type="button" class="small" data-action="relic-open" data-relic="${esc(name)}">Close ▴</button>
        <button type="button" class="small danger" data-action="relic-remove" data-relic="${esc(name)}">Remove</button></span>
    </header>
    <div class="relic-body">
      <div>
        <div class="ref-steps">${REFS.map((r) => `<div class="ref-st">${relicIcon(name, r, 'sm')}<small>${REF_LABEL[r]}</small>
          <div class="mini-step"><button type="button" data-action="relic-step" data-relic="${esc(name)}" data-ref="${r}" data-d="-1" aria-label="One ${REF_LABEL[r]} fewer">−</button><input type="number" min="0" value="${state.relics[name]?.[r] ?? 0}" data-change="relic-count" data-relic="${esc(name)}" data-ref="${r}" data-focus="relic:${esc(name)}:${r}" aria-label="${REF_LABEL[r]} ${esc(name)}"><button type="button" data-action="relic-step" data-relic="${esc(name)}" data-ref="${r}" data-d="1" aria-label="One ${REF_LABEL[r]} more">+</button></div></div>`).join('')}</div>
        <table class="refine">
          <tr><th></th><th>Intact</th><th>Radiant</th><th title="What refining adds per 100 Void Traces">+ per 100 traces</th></tr>
          ${Object.entries(RELIC_GOALS)
            .filter(([goal]) => goal !== 'wanted' || wantedChance(name, 'radiant', need) > 0 || wantedChance(name, 'intact', need) > 0)
            .map(([goal, g]) => {
              const gain = upgradeGain(name, goal, need);
              return `<tr><th>${g.label}</th><td>${g.fmt(g.of(name, 'intact', need))}</td><td>${g.fmt(g.of(name, 'radiant', need))}</td><td class="best">${gain > 0.05 ? `+${g.fmt(gain)}` : '–'}</td></tr>`;
            })
            .join('')}
        </table>
      </div>
      <div>
        ${ref !== 'intact' ? `<div class="small muted" style="margin-bottom:6px"><span class="badge void">${REF_LABEL[ref]} chances</span></div>` : ''}
        <div class="rewards">${relic.rewards.map((w) => rewardLine(w, ref, need)).join('')}</div>
      </div>
    </div>
  </section>`;
}
ACTIONS['relic-open'] = (el) => {
  ui.relicOpen = ui.relicOpen === el.dataset.relic ? null : el.dataset.relic;
  render();
};
// From the Wishlist's Crack line: open Relics on that relic, searched so its tile is first.
ACTIONS['relic-go'] = (el, ev) => {
  ev?.preventDefault?.();
  ui.relics = { q: el.dataset.relic, filter: 'all', era: '', sort: 'plat' };
  ui.relicOpen = el.dataset.relic;
  location.hash = '#relics';
};
ACTIONS['relic-step'] = (el) => {
  checkpoint();
  const name = el.dataset.relic;
  const r = (state.relics[name] ??= {});
  r[el.dataset.ref] = Math.max(0, (r[el.dataset.ref] ?? 0) + Number(el.dataset.d));
  if (!r[el.dataset.ref]) delete r[el.dataset.ref];
  if (relicTotal(name)) save();
  else {
    delete state.relics[name];
    save(`Removed ${name}`, true);
  }
  render();
};

// Owned relics passing the Relics tab filters, unsorted.
function relicsShown(need = needs()) {
  const f = (ui.relics ??= { q: '', filter: 'all', era: '', sort: 'plat' });
  const q = norm(f.q);
  const hasWanted = (r) => DATA.relics[r].rewards.some((w) => missingOf(need, w.item) > 0);
  let names = Object.keys(state.relics);
  if (f.filter === 'wanted' || f.wanted) names = names.filter(hasWanted);
  if (f.filter === 'vaulted' || f.vaulted) names = names.filter((r) => !DATA.relics[r].farmable);
  if (f.farmable) names = names.filter((r) => DATA.relics[r].farmable);
  if (f.era && !Object.keys(state.relics).some((r) => DATA.relics[r].era === f.era)) f.era = '';
  ui.relicPool = names; // before the era, for the counts on the era tabs
  if (f.era) names = names.filter((r) => DATA.relics[r].era === f.era);
  // Search matches the relic's name or anything it drops ("loki" finds relics with Loki Prime parts).
  if (q) names = names.filter((r) => norm(r).includes(q) || DATA.relics[r].rewards.some((w) => norm(w.item).includes(q)));
  return names;
}

VIEWS.relics = () => {
  const need = needs();
  const names = relicsShown(need);
  const f = ui.relics;
  // wanted, plat, ducats: per opening at Intact. The -up variants: what refining adds per 100 traces.
  const goal = f.sort.replace(/-up$/, '');
  const byGoal = Boolean(RELIC_GOALS[goal]);
  const value = (r) => (f.sort.endsWith('-up') ? upgradeGain(r, goal, need) : RELIC_GOALS[goal].of(r, 'intact', need));
  const sorters = {
    top: (a, b) => topDrop(b) - topDrop(a),
    name: (a, b) => eraRank(DATA.relics[a].era) - eraRank(DATA.relics[b].era) || a.localeCompare(b, 'en', { numeric: true }),
    count: (a, b) => relicTotal(b) - relicTotal(a),
    price: (a, b) => (relicPrice(b) ?? -1) - (relicPrice(a) ?? -1),
  };
  const cmp = byGoal ? (a, b) => value(b) - value(a) : sorters[f.sort] ?? sorters.name;
  names.sort((a, b) => cmp(a, b) || a.localeCompare(b, 'en', { numeric: true }));
  const total = Object.keys(state.relics).length;
  const eraN = countBy(ui.relicPool, (r) => DATA.relics[r].era);
  const eraTabs = [...new Set(Object.keys(state.relics).map((r) => DATA.relics[r].era))].sort((a, b) => eraRank(a) - eraRank(b)).map((e) => [e, e, eraN.get(e) ?? 0]);
  if (ui.relicOpen && !state.relics[ui.relicOpen]) ui.relicOpen = null;

  return `
    ${head('Relics', 'Every relic you own, by refinement. Parts your wishlist still needs are marked with ★ in the wishlist colour. Each card shows, per opening, your chance at a wanted part, the average plat and the average ducats, at Intact and Radiant, and what refining adds per 100 Void Traces.')}
    <form class="toolbar" data-form="relic-add">
      <input class="grow" name="name" data-list="dl-relics" placeholder="Relic, e.g. Neo H4" autocomplete="off" data-focus="relic-add" required>
      <select name="ref">${REFS.map((r) => `<option value="${r}">${REF_LABEL[r]}</option>`).join('')}</select>
      <input type="number" name="qty" min="1" value="1" aria-label="Quantity">
      <button class="primary">Add</button>
    </form>
    ${catTabs('relic-era', 'era', f.era ?? '', eraTabs, ui.relicPool.length)}
    <div class="toolbar">
      ${searchSuggest(`<input class="grow" type="search" placeholder="Search relics or what they drop" value="${esc(f.q ?? '')}" data-input="relic-q" data-focus="relic-q" autocomplete="off">`, [...Object.keys(state.relics), ...Object.keys(state.relics).flatMap((r) => DATA.relics[r].rewards.map((w) => w.item))], f.q)}
      ${chipToggle('relic-chip', 'wanted', f.wanted || f.filter === 'wanted', 'Has wanted parts')}
      ${chipToggle('relic-chip', 'farmable', f.farmable, 'Dropping now')}
      ${chipToggle('relic-chip', 'vaulted', f.vaulted || f.filter === 'vaulted', 'Vaulted')}
      ${sortField('relic-sort', 'sort', f.sort, [['plat', 'Plat per opening'], ['wanted', 'Wanted chance'], ['ducats', 'Ducats per opening'], ['wanted-up', 'Wanted: refining gain'], ['plat-up', 'Plat: refining gain'], ['ducats-up', 'Ducats: refining gain'], ['price', 'Relic price'], ['top', 'Best drop'], ['count', 'How many'], ['name', 'Name']])}
      <span class="muted small tb-count">${names.length} of ${total} relics</span>
      ${names.length ? `<button class="small danger" data-action="relics-remove-shown">${names.length === total ? `Remove all ${total}` : `Remove these ${names.length}`}</button>` : ''}
    </div>
    ${
      names.length
        ? ((pg) => `<div class="relic-grid">${pg.items.map((r) => relicTile(r, need) + (r === ui.relicOpen ? relicDetail(r, need) : '')).join('')}</div>${pg.more}`)(page('relics', names, f))
        : `<div class="empty">${total ? 'No relic matches these filters.' : 'No relics yet. Add one above or bulk paste a list in Data.'}</div>`
    }
    <p class="small muted" style="margin-top:14px">“Vaulted” means the relic is not in any mission or bounty drop table today. Relics from Prime Resurgence (Varzia) also show as vaulted.</p>`;
};

FORMS['relic-add'] = (form, fd) => {
  const name = resolveRelic(fd.get('name'));
  if (!name) return toast(`Unknown relic “${fd.get('name')}”`);
  const ref = fd.get('ref');
  const qty = Math.max(1, Number(fd.get('qty')) || 1);
  const r = (state.relics[name] ??= {});
  r[ref] = (r[ref] ?? 0) + qty;
  save(`Added ${qty}× ${name} ${REF_LABEL[ref]}`);
  render();
};
CHANGES['relic-count'] = (el) => {
  checkpoint();
  const r = (state.relics[el.dataset.relic] ??= {});
  r[el.dataset.ref] = Math.max(0, Math.floor(Number(el.value) || 0));
  if (relicTotal(el.dataset.relic)) save();
  else save(`Removed ${el.dataset.relic}`, true);
  render();
};
INPUTS['relic-q'] = (el) => {
  ui.relics.q = el.value;
  render();
};
ACTIONS['relics-remove-shown'] = async () => {
  const names = relicsShown();
  const f = ui.relics;
  const what = f.q || f.era || f.filter !== 'all' ? `the ${names.length} relics matching your filters` : `all ${names.length} relics`;
  if (!names.length || !(await ask(`Remove ${what} from your vault? You can undo this.`))) return;
  checkpoint();
  for (const r of names) delete state.relics[r];
  save(`Removed ${names.length} relics`, true);
  render();
};
CHANGES['relic-filter'] = (el) => {
  ui.relics.filter = el.value;
  render();
};
CHANGES['relic-chip'] = (el) => {
  const f = ui.relics;
  if (f.filter === el.dataset.key) f.filter = 'all';
  f[el.dataset.key] = el.checked;
  if (el.checked && el.dataset.key === 'vaulted') f.farmable = false;
  if (el.checked && el.dataset.key === 'farmable') f.vaulted = false;
  render();
};
CHANGES['relic-era'] = (el) => {
  ui.relics.era = el.value;
  render();
};
CHANGES['relic-sort'] = (el) => {
  ui.relics.sort = el.value;
  render();
};
ACTIONS['relic-remove'] = (el) => {
  checkpoint();
  delete state.relics[el.dataset.relic];
  save(`Removed ${el.dataset.relic}`, true);
  render();
};

// ---- Prime parts -------------------------------------------------------------

const partIndex = () => (partIndex.map ??= new Map(Object.keys(DATA.parts).map((k) => [norm(k), k])));

// Case insensitive, accepts a missing trailing "Blueprint" and a unique prefix.
function resolvePart(text) {
  const t = norm(text);
  if (!t) return null;
  const idx = partIndex();
  if (idx.has(t)) return idx.get(t);
  if (idx.has(`${t} blueprint`)) return idx.get(`${t} blueprint`);
  const hits = [...idx.keys()].filter((k) => k.startsWith(`${t} `) || k.startsWith(t));
  return hits.length === 1 ? idx.get(hits[0]) : null;
}

const partSets = (p) => DATA.parts[p]?.sets ?? [];
const partSortKey = (p) => `${partSets(p)[0] ?? '~'}|${p}`;

// A part's type is the category of its set (Warframe, Primary, Melee...).
const partType = (p) => DATA.sets[partSets(p)[0]]?.category ?? 'Other';
function partsShown() {
  const f = (ui.parts ??= { q: '', type: '', sort: 'set', dir: 'asc' });
  const q = norm(f.q);
  const all = Object.keys(state.parts);
  if (f.type && !all.some((p) => partType(p) === f.type)) f.type = '';
  return all
    .filter((p) => (!f.type || partType(p) === f.type) && (!q || norm(p).includes(q) || partSets(p).some((s) => norm(s).includes(q))))
    .sort((a, b) => (f.dir === 'desc' ? -1 : 1) * (PART_SORTS[f.sort] ?? PART_SORTS.set)(a, b) || a.localeCompare(b));
}
// Ascending comparisons per column, the header click picks the column and direction.
const PART_SORTS = {
  name: (a, b) => a.localeCompare(b),
  set: (a, b) => partSortKey(a).localeCompare(partSortKey(b)),
  owned: (a, b) => owned(a) - owned(b),
  needed: (a, b) => (needs()[a] ?? 0) - (needs()[b] ?? 0),
  ducats: (a, b) => (DATA.parts[a]?.ducats ?? 0) - (DATA.parts[b]?.ducats ?? 0),
  price: (a, b) => (priceOf(a) ?? -1) - (priceOf(b) ?? -1),
};

// Prime parts are grouped by set (Danilo's pick on 2026-12-06): one card per set with its picture,
// every part of it as a row with an Owned stepper, what the wishlist needs, ducats and price, so a
// set shows at a glance what it still misses. Parts that belong to no set share an Other card.
function partsBySet(names) {
  const by = new Map();
  for (const p of names) for (const set of partSets(p).length ? partSets(p) : ['Other']) by.set(set, [...(by.get(set) ?? []), p]);
  return by;
}
const setShort = (set, part) => (set !== 'Other' && part.startsWith(set + ' ') ? part.slice(set.length + 1) : part);
function partRow(set, p, count, need) {
  const n = need[p] ?? 0;
  const have = owned(p);
  const spare = Math.max(0, have - n);
  const status = n
    ? have >= n ? `<span class="ok">✓ wishlist needs ${n}</span>` : `<span class="miss">wishlist needs ${n}, ${missingOf(need, p)} short</span>`
    : spare ? `<span class="muted">${spare} spare</span>` : '';
  return `<div class="pset-row${have ? '' : ' none'}">
    <span class="pset-name" title="${esc(p)}">${esc(setShort(set, p))}${count > 1 ? ` <span class="muted small">×${count} in set</span>` : ''}<span class="sub">${status}</span></span>
    <div class="mini-step"><button type="button" data-action="part-step" data-part="${esc(p)}" data-d="-1" aria-label="One fewer"${have ? '' : ' disabled'}>−</button><input type="number" min="0" value="${have}" data-change="part-count" data-part="${esc(p)}" data-focus="part:${esc(p)}" aria-label="Owned ${esc(p)}"><button type="button" data-action="part-step" data-part="${esc(p)}" data-d="1" aria-label="One more">+</button></div>
    <span class="num">${DATA.parts[p]?.ducats ? fmtD(DATA.parts[p].ducats) : ''}</span>
    <span class="num"><b>${priceOf(p) != null ? fmtP(priceOf(p)) : '–'}</b></span>
    <span class="pset-act">${spare ? sellLink(p) : ''}</span>
  </div>`;
}
function partSetCard(set, mine, need) {
  const info = DATA.sets[set];
  const parts = info ? info.parts : mine.map((name) => ({ name, count: 1 }));
  const have = info ? parts.filter((x) => owned(x.name) >= x.count).length : parts.length;
  const ready = info && setComplete(set);
  const price = info ? priceOf(`${set} Set`) : null;
  const pic = MODS?.img?.sets?.[set];
  return `<article class="pset${ready ? ' ready' : ''}">
    <header>
      ${pic ? artImg(pic, 'pset-pic') : ''}
      <div class="pset-head">
        <h3>${esc(set)}</h3>
        <div class="row small muted">${info ? `${esc(info.category)}${price != null ? ` · Set ${fmtP(price)}` : ''} · ${have} of ${parts.length} parts` : 'Parts with no set'}
          ${ready ? '<span class="badge gold">Ready to build</span>' : ''}${state.wishlist.includes(set) ? '<span class="badge wish">Wishlist</span>' : ''}${info?.vaulted ? '<span class="badge vault">Vaulted</span>' : ''}${info && state.mastered[info.id] ? '<span class="badge farm">Mastered</span>' : ''}</div>
        ${info ? `<div class="bar thin"><span style="width:${(have / parts.length) * 100}%"></span></div>` : ''}
      </div>
    </header>
    <div class="pset-cols small muted"><span>Part</span><span>Owned</span><span class="num">Ducats</span><span class="num">Price</span><span></span></div>
    ${parts.map((x) => partRow(set, x.name, x.count, need)).join('')}
  </article>`;
}
ACTIONS['part-step'] = (el) => {
  checkpoint();
  const p = el.dataset.part;
  state.parts[p] = Math.max(0, owned(p) + Number(el.dataset.d));
  if (state.parts[p]) save();
  else {
    delete state.parts[p];
    save(`Removed ${p}`, true);
  }
  render();
};

VIEWS.parts = () => {
  const need = needs();
  const f = (ui.parts ??= { q: '', type: '', sort: 'set', dir: 'asc' });
  const type = f.type;
  f.type = '';
  const pool = partsShown(); // every filter but the category, for the tab counts
  f.type = type;
  const groups = [...partsBySet(pool)];
  const catOf = (set) => DATA.sets[set]?.category ?? 'Other';
  const counts = countBy(groups, ([set]) => catOf(set));
  const tabs = [...counts.keys()].sort((a, b) => (a === 'Other') - (b === 'Other') || a.localeCompare(b)).map((c) => [c, c, counts.get(c)]);
  const spareValue = (set, list) => sum(list.map((p) => Math.max(0, owned(p) - (need[p] ?? 0)) * (priceOf(p) ?? 0)));
  const done = (set) => (DATA.sets[set] ? DATA.sets[set].parts.filter((x) => owned(x.name) >= x.count).length / DATA.sets[set].parts.length : 0);
  const sorts = {
    set: (a, b) => (a[0] === 'Other') - (b[0] === 'Other') || a[0].localeCompare(b[0]),
    complete: (a, b) => done(b[0]) - done(a[0]),
    price: (a, b) => (priceOf(`${b[0]} Set`) ?? -1) - (priceOf(`${a[0]} Set`) ?? -1),
    spare: (a, b) => spareValue(...b) - spareValue(...a),
  };
  const shown = groups
    .filter(([set]) => !f.type || catOf(set) === f.type)
    .filter(([set]) => !f.ready || (DATA.sets[set] && setComplete(set)))
    .filter(([set]) => !f.wish || state.wishlist.includes(set))
    .filter(([set, list]) => !f.spare || list.some((p) => owned(p) > (need[p] ?? 0)))
    .sort((a, b) => (sorts[f.sort] ?? sorts.set)(a, b) || a[0].localeCompare(b[0]));
  const total = Object.keys(state.parts).length;
  const readyN = groups.filter(([set]) => DATA.sets[set] && setComplete(set)).length;
  const pg = page('parts', shown, f);
  return `
    ${head('Prime parts', 'Parts sitting in your inventory, by set. Names match the game, so “Loki Prime Chassis” finds “Loki Prime Chassis Blueprint”. Every part of a set you own pieces of is listed, so you see what it still misses.')}
    <form class="toolbar" data-form="part-add">
      <input class="grow" name="name" data-list="dl-parts" placeholder="Part, e.g. Loki Prime Chassis Blueprint" autocomplete="off" data-focus="part-add" required>
      <input type="number" name="qty" min="1" value="1" aria-label="Quantity">
      <button class="primary">Add</button>
    </form>
    ${
      total
        ? `${catTabs('parts-type', 'type', f.type ?? '', tabs, groups.length)}
           <div class="toolbar">
             ${searchSuggest(`<input class="grow" type="search" placeholder="Search your parts or sets" value="${esc(f.q ?? '')}" data-input="parts-q" data-focus="parts-q" autocomplete="off">`, [...Object.keys(state.parts), ...Object.keys(state.parts).flatMap((p) => partSets(p))], f.q)}
             ${chipToggle('parts-chip', 'ready', f.ready, `Ready to build${readyN ? ` (${readyN})` : ''}`)}
             ${chipToggle('parts-chip', 'wish', f.wish, 'In wishlist')}
             ${chipToggle('parts-chip', 'spare', f.spare, 'Has spares')}
             ${sortField('parts-chip', 'sort', f.sort in sorts ? f.sort : 'set', [['set', 'Set name'], ['complete', 'Most complete'], ['price', 'Set price'], ['spare', 'Spare plat']])}
             <span class="muted small tb-count">${shown.length} sets · ${sum(Object.values(state.parts))} parts</span>
             ${pool.length ? `<button class="small danger" data-action="parts-remove-shown" title="Remove these part kinds from your inventory">${pool.length === total ? `Remove all ${total} kinds` : `Remove these ${pool.length} kinds`}</button>` : ''}
           </div>`
        : ''
    }
    ${
      shown.length
        ? `<div class="pset-grid">${pg.items.map(([set, list]) => partSetCard(set, list, need)).join('')}</div>${pg.more}`
        : `<div class="empty">${total ? 'No set matches these filters.' : 'No prime parts yet. Add one above or bulk paste a list in Data.'}</div>`
    }`;
};
CHANGES['parts-chip'] = (el) => {
  ui.parts[el.dataset.key] = el.type === 'checkbox' ? el.checked : el.value;
  render();
};

FORMS['part-add'] = (form, fd) => {
  const name = resolvePart(fd.get('name'));
  if (!name) return toast(`Unknown or ambiguous part “${fd.get('name')}”`);
  const qty = Math.max(1, Number(fd.get('qty')) || 1);
  state.parts[name] = owned(name) + qty;
  save(`Added ${qty}× ${name}`);
  render();
};
CHANGES['part-count'] = (el) => {
  checkpoint();
  state.parts[el.dataset.part] = Math.max(0, Math.floor(Number(el.value) || 0));
  if (state.parts[el.dataset.part]) save();
  else save(`Removed ${el.dataset.part}`, true);
  render();
};
ACTIONS['part-remove'] = (el) => {
  checkpoint();
  delete state.parts[el.dataset.part];
  save(`Removed ${el.dataset.part}`, true);
  render();
};
// Sold or traded one copy: take it out of the inventory, undoable.
ACTIONS['part-sold'] = (el) => {
  const p = el.dataset.part;
  checkpoint();
  state.parts[p] = Math.max(0, owned(p) - 1);
  save(`${p}: ${owned(p)} left`, true);
  render();
};
ACTIONS['parts-show-set'] = (el) => {
  Object.assign(ui.parts, { q: el.dataset.set, type: '' });
  render();
};
INPUTS['parts-q'] = (el) => {
  ui.parts.q = el.value;
  render();
};
CHANGES['parts-type'] = (el) => {
  ui.parts.type = el.value;
  render();
};
ACTIONS['parts-remove-shown'] = async () => {
  const names = partsShown();
  const what = ui.parts.q || ui.parts.type ? `the ${names.length} part kinds matching your filters` : `all ${names.length} part kinds`;
  if (!names.length || !(await ask(`Remove ${what} from your vault? You can undo this.`))) return;
  checkpoint();
  for (const p of names) delete state.parts[p];
  save(`Removed ${names.length} part kinds`, true);
  render();
};

// ---- Wishlist ------------------------------------------------------------------

const setIndex = () => (setIndex.map ??= new Map(Object.keys(DATA.sets).map((k) => [norm(k), k])));
const resolveSet = (text) => setIndex().get(norm(text).replace(/ set$/, '')) ?? null;

// Buy the part, buy relics, or farm relics? Danilo's rules on 2026-12-06. Everything is in plat:
//   * time is worth your best plat per hour in Market, Where to farm (what that hour would earn)
//   * opening a relic takes CRACK_MIN minutes (one rotation of an endless fissure)
//   * relics you own that hold the part are free cracks first, at their refinement's chance; the
//     rest of the way is n cracks, n = ln((1 − sure) / miss) / ln(1 − q), sure 80, 90 or 95%
//   * a crack's other rewards sell to buy orders (under the dissolve threshold they count 0)
//   Buy the part: its price. Buy relics: n × (relic price − rest) + n cracks of time.
//   Farm relics: n × (minutes to farm one at the best place + crack) of time − n × rest.
const CRACK_MIN = 5;
const relicSure = () => (state.settings.relicSure ?? 90) / 100;
// Built once per render of the Wishlist: what time is worth, and where each relic farms fastest.
let wishCtx = null;
function wishContext() {
  const spots = farmSpots();
  const bestHour = Math.max(0, ...spots.filter((r) => !r.fissure).map((r) => r.platHour));
  const fastest = new Map(); // relic -> { m, min } minutes per relic at its best place
  for (const m of FARM?.missions ?? [])
    for (const w of m.rewards) {
      if (!/ Relic$/.test(w.i) || !w.e) continue;
      const relic = w.i.replace(/ Relic$/, '');
      const min = minutesFor(m) / w.e;
      if (!fastest.has(relic) || min < fastest.get(relic).min) fastest.set(relic, { m, min });
    }
  return { perMin: (bestHour || 30) / 60, bestHour: bestHour || 30, fastest };
}
const restOf = (r, part) =>
  sum(
    DATA.relics[r].rewards.filter((w) => w.item !== part).map((w) => {
      const v = priceEntry(w.item)?.buy ?? 0;
      return (w.chance.intact / 100) * (v >= dissolveBelow() ? v : 0);
    }),
  );
const cracksFor = (q, goal) => (q >= 1 ? 1 : Math.max(1, Math.ceil(Math.log(goal) / Math.log(1 - q))));
function getChoice(part) {
  const ctx = (wishCtx ??= wishContext());
  if (ctx.choices?.has(part)) return ctx.choices.get(part);
  const c = computeChoice(part, ctx);
  (ctx.choices ??= new Map()).set(part, c);
  return c;
}
// The green tag on the best way to get a part says what to do in one word (Danilo, 2026-12-06).
// Four words, Danilo's rules on 2026-12-06: Buy when buying the part is cheapest, Crack when relics
// beat it and you own some that drop it (crack those first), and when you own none, Farm or Relics
// for whichever is cheaper, farming the relics or buying them.
const GET_WORD = { part: 'Buy', crack: 'Crack', farm: 'Farm', relics: 'Relics' };
// Which line carries the tag, and its word.
const getTag = (c) =>
  !c.best ? null : c.best === 'part' ? { line: 'part', word: 'part' } : c.best === 'own' || c.own.n ? { line: 'own', word: 'crack' } : { line: c.best, word: c.best };
function computeChoice(part, ctx) {
  const sure = relicSure();
  let miss = 1;
  let ownedN = 0;
  for (const r of DATA.parts[part]?.relics ?? [])
    for (const ref of REFS) {
      const k = state.relics[r]?.[ref] ?? 0;
      const q = (chanceIn(r, part, ref) ?? 0) / 100;
      if (k && q) {
        miss *= (1 - q) ** k;
        ownedN += k;
      }
    }
  const own = { n: ownedN, chance: 1 - miss };
  const goal = (1 - sure) / miss;
  const partPrice = priceOf(part);
  if (ownedN && goal >= 1) return { own, sure, ctx, partPrice, best: 'own' };
  const buy = [];
  const farm = [];
  for (const r of DATA.parts[part]?.relics ?? []) {
    const q = (chanceIn(r, part, 'intact') ?? 0) / 100;
    if (!q) continue;
    const n = cracksFor(q, goal);
    const rest = restOf(r, part);
    const crackTime = n * CRACK_MIN;
    const each = PRICES[`${r} Relic`]?.sell ?? null;
    if (each != null) buy.push({ relic: r, q, n, each, rest, hours: crackTime / 60, cost: n * Math.max(0, each - rest) + crackTime * ctx.perMin });
    const f = DATA.relics[r].farmable && ctx.fastest.get(r);
    if (f) {
      const minutes = n * (f.min + CRACK_MIN);
      farm.push({ relic: r, q, n, rest, place: f.m, hours: minutes / 60, cost: Math.max(0, minutes * ctx.perMin - n * rest) });
    }
  }
  buy.sort((a, b) => a.cost - b.cost);
  farm.sort((a, b) => a.cost - b.cost);
  const options = [
    partPrice != null && { k: 'part', cost: partPrice },
    buy[0] && { k: 'relics', cost: buy[0].cost },
    farm[0] && { k: 'farm', cost: farm[0].cost },
  ].filter(Boolean);
  options.sort((a, b) => a.cost - b.cost);
  return { own, sure, ctx, partPrice, buy: buy[0], farm: farm[0], best: options[0]?.k ?? null };
}
const hrs = (h) => (h < 1 ? `${Math.max(1, Math.round(h * 60))} min` : `${h < 10 ? h.toFixed(1).replace(/\.0$/, '') : Math.round(h)} h`);
// The plain words under a missing part: the best way first, then the three options.
function getLines(part) {
  const c = getChoice(part);
  const link = (u, t) => (u ? `<a href="${esc(u)}" target="_blank" rel="noopener">${t}</a>` : t);
  const relicUrl = (r) => (PRICES[`${r} Relic`]?.slug ? `https://warframe.market/items/${PRICES[`${r} Relic`].slug}` : null);
  const pc = `${Math.round(c.sure * 100)}%`;
  const out = [];
  const tag = getTag(c);
  // Each word has its own colour (Danilo, 2026-12-07): Buy green (plat), Crack ivory (wishlist), Farm orange, Relics gold (Orokin).
  const mark = (k) => (tag?.line === k ? `<span class="best w-${tag.word}">${GET_WORD[tag.word]}</span>` : '');
  if (c.own.n) {
    // Name the relics to open (Danilo, 2026-12-07): each one you own that holds the part, with your
    // counts per refinement and the chance at your best one, best chance first.
    const mine = (DATA.parts[part]?.relics ?? [])
      .map((r) => {
        const refs = REFS.filter((f) => state.relics[r]?.[f] > 0);
        const top = refs.at(-1);
        return refs.length ? { r, refs, q: chanceIn(r, part, top) ?? 0 } : null;
      })
      .filter(Boolean)
      .sort((a, b) => b.q - a.q);
    const chips = mine
      .map((m) => `<a class="crack-relic" href="#relics" data-action="relic-go" data-relic="${esc(m.r)}" title="Open ${esc(m.r)} in Relics">${esc(m.r)} <span class="muted">${m.refs.map((f) => `${state.relics[m.r][f]} ${REF_LABEL[f]}`).join(', ')} · ${fmtPct(m.q)}</span></a>`)
      .join('');
    out.push(`<div class="get own">${mark('own')}You own <b>${c.own.n}</b> relic${c.own.n > 1 ? 's' : ''} that can drop it: <b>${fmtPct(c.own.chance * 100)}</b> chance from those alone.${c.best === 'own' ? ` That is past ${pc}, so just crack them.` : tag?.word === 'crack' ? ' Crack them first, then get the rest the cheapest way below.' : ' Buying the part is still cheaper than relics.'}<div class="crack-list">${chips}</div></div>`);
  }
  if (c.best === 'own') return out.join('');
  out.push(`<div class="get${c.best === 'part' ? ' is-best' : ''}">${mark('part')}<b>Buy the part:</b> ${c.partPrice != null ? `${link(marketUrl(part), fmtP(c.partPrice))} on warframe.market` : 'not listed on warframe.market'}</div>`);
  if (c.buy) {
    const b = c.buy;
    out.push(`<div class="get${c.best === 'relics' ? ' is-best' : ''}" title="${esc(`${b.n} cracks at ${fmtPct(b.q * 100)} each reach ${pc} certainty${c.own.n ? ' after your own relics' : ''}. Each relic costs ${fmtP(b.each)}, its other drops sell for about ${fmtP(b.rest, 1)}. Opening takes ${CRACK_MIN} min each, your time is worth ${fmtP(c.ctx.bestHour)} an hour.`)}">${mark('relics')}<b>Buy relics:</b> ${b.n} × ${link(relicUrl(b.relic), esc(b.relic))} at ${fmtP(b.each)}, ~${hrs(b.hours)} opening ≈ <b>${fmtP(b.cost)}</b></div>`);
  }
  if (c.farm) {
    const f = c.farm;
    out.push(`<div class="get${c.best === 'farm' ? ' is-best' : ''}" title="${esc(`${f.n} relics at ${fmtPct(f.q * 100)} each reach ${pc} certainty${c.own.n ? ' after your own relics' : ''}. ${f.place.node} (${f.place.planet}, ${f.place.type}) gives one about every ${Math.round(c.ctx.fastest.get(f.relic).min)} min, plus ${CRACK_MIN} min to open each. Your time is worth ${fmtP(c.ctx.bestHour)} an hour, minus what the other drops sell for.`)}">${mark('farm')}<b>Farm relics:</b> ${esc(f.relic)} at ${esc(f.place.node)} <span class="muted">(${esc(f.place.planet)}, ${esc(missionKind(f.place))})</span>, ${f.n} relics, ~${hrs(f.hours)} ≈ <b>${fmtP(f.cost)}</b> of your time</div>`);
  } else out.push(`<div class="get muted"><b>Farm relics:</b> not possible, every relic with it is vaulted (they can return with Prime Resurgence)</div>`);
  return out.join('');
}
const chanceIn = (relic, part, ref) => DATA.relics[relic]?.rewards.find((w) => w.item === part)?.chance[ref] ?? null;
const refShort = { intact: 'I', exceptional: 'E', flawless: 'F', radiant: 'R' };
const countsShort = (relic) =>
  REFS.filter((r) => state.relics[relic]?.[r] > 0).map((r) => `${state.relics[relic][r]}${refShort[r]}`).join(' ');

function whereToGet(part) {
  const info = DATA.parts[part];
  if (info?.built) {
    const url = marketUrl(part);
    const price = priceOf(part);
    const wish = DATA.sets[part] && !state.wishlist.includes(part)
      ? ` <button class="small" data-action="wish-add" data-set="${esc(part)}">+ Wishlist ${esc(part)}</button>`
      : state.wishlist.includes(part)
        ? ' It is on your wishlist.'
        : '';
    return `<div>Built from the ${esc(part)} set: build it, then mark it as built (or add it in Prime parts).${wish}</div>
      <div>Or buy the set on ${url ? `<a href="${esc(url)}" target="_blank" rel="noopener">warframe.market</a>` : 'warframe.market'}${price != null ? ` for ~${fmtP(price)}` : ''}.</div>`;
  }
  return getLines(part);
}

function wishCard(set, need) {
  const s = DATA.sets[set];
  const have = sum(s.parts.map((p) => Math.min(owned(p.name), p.count)));
  const total = sum(s.parts.map((p) => p.count));
  const price = setPrice(set);
  const url = marketUrl(`${set} Set`);
  const lines = s.parts.map((p) => {
    const o = owned(p.name);
    // When several wishlist sets share a part, each card shows this set's own count against what you own.
    const ok = o >= (need[p.name] ?? p.count);
    return `<div class="part-line">
      <span>${esc(p.name)}</span>
      <span class="row" style="gap:8px;flex-wrap:nowrap"><span class="${ok ? 'ok' : 'miss'}">${o} / ${p.count}${(need[p.name] ?? 0) > p.count ? ` <span class="muted small">(${need[p.name]} for all sets)</span>` : ''}</span></span>
      ${ok ? '' : `<div class="where">${whereToGet(p.name)}</div>`}
    </div>`;
  });
  return `
    <article class="card">
      <header>
        ${artImg(MODS?.img?.sets?.[set], 'item-icon')}
        <div class="grow">
          <h3>${esc(set)}</h3>
          <div class="row small muted">${esc(s.category)} ${s.vaulted ? '<span class="badge vault">Vaulted</span>' : ''}
            ${price != null ? `<span>Set ${url ? `<a href="${esc(url)}" target="_blank" rel="noopener">${fmtP(price)}</a>` : fmtP(price)}</span>` : ''}
            ${have < total ? `<span title="What buying the parts you still miss would cost, at the lowest market prices">To finish ${fmtP(toFinish(set))}</span>` : ''}
            ${state.mastered[s.id] ? '<span class="badge gold">Mastered</span>' : ''}</div>
        </div>
        <button class="small ghost danger" data-action="wish-remove" data-set="${esc(set)}" title="Remove from wishlist">✕</button>
      </header>
      ${bar(have, total)}
      <div class="small muted" style="margin-top:4px">${have} of ${total} parts</div>
      <div style="margin-top:8px">${lines.join('')}</div>
      ${setMissing(set).some((p) => DATA.parts[p.name] && !(DATA.parts[p.name].relics ?? []).some((r) => DATA.relics[r]?.farmable)) ? '<p class="small muted" style="margin:8px 0 0">Vaulted parts can also return with their relics in Prime Resurgence (Varzia).</p>' : ''}
      <div class="row" style="margin-top:10px">
        <span class="spacer"></span>
        <button class="small${have === total ? ' primary' : ''}" data-action="wish-built" data-set="${esc(set)}">Mark as built</button>
      </div>
    </article>`;
}

// Parts of a set still missing, against this set's own counts.
const setMissing = (set) => DATA.sets[set].parts.filter((p) => owned(p.name) < p.count);
// Plat to buy every part of a set you are still missing, at market prices (unknown prices count as 0).
const toFinish = (set) => sum(setMissing(set).map((p) => (priceOf(p.name) ?? 0) * (p.count - Math.min(owned(p.name), p.count))));
const setProgress = (set) => {
  const parts = DATA.sets[set].parts;
  const total = sum(parts.map((p) => p.count));
  return total ? sum(parts.map((p) => Math.min(owned(p.name), p.count))) / total : 0;
};

VIEWS.wishlist = () => {
  wishCtx = null;
  const need = needs();
  const f = (ui.wish ??= { q: '', category: '', todo: {}, ready: false, sort: 'name' });
  f.todo ??= {};
  const q = norm(f.q);
  // What each set asks you to do (Filter A, Danilo's pick on 2026-12-07): the one-word tag of every
  // missing part, so the chips can show sets with a part to crack, buy, farm or buy relics for.
  const todoOf = (set) => {
    const words = new Set();
    for (const p of setMissing(set)) {
      if (DATA.parts[p.name]?.built) continue;
      const t = getTag(getChoice(p.name));
      if (t) words.add(t.word);
    }
    return words;
  };
  const todo = new Map(state.wishlist.map((s) => [s, todoOf(s)]));
  const picked = Object.keys(f.todo).filter((k) => f.todo[k]);
  const base = state.wishlist.filter(
    (set) =>
      (!q || norm(set).includes(q) || DATA.sets[set].parts.some((p) => norm(p.name).includes(q))) &&
      (!f.ready || setComplete(set)) &&
      (!picked.length || picked.some((k) => todo.get(set).has(k))),
  );
  const sets = base.filter((set) => !f.category || DATA.sets[set].category === f.category);
  // Each sort's natural order: A to Z, fewest missing, cheapest to finish, priciest set.
  const missingUnits = (set) => sum(DATA.sets[set].parts.map((p) => Math.max(0, p.count - owned(p.name))));
  const sorters = {
    name: (a, b) => a.localeCompare(b),
    missing: (a, b) => missingUnits(a) - missingUnits(b) || setProgress(b) - setProgress(a),
    cost: (a, b) => toFinish(a) - toFinish(b),
    price: (a, b) => (setPrice(b) ?? -1) - (setPrice(a) ?? -1),
  };
  sets.sort((a, b) => (sorters[f.sort] ?? sorters.name)(a, b) || a.localeCompare(b));
  const cats = countBy(base, (s) => DATA.sets[s].category);
  const catOrder = ['Warframe', 'Primary', 'Secondary', 'Melee', 'Archwing', 'Companion', 'Necramech', 'Modular'];
  const catEntries = [...cats.keys()].sort((a, b) => (catOrder.indexOf(a) + 1 || 99) - (catOrder.indexOf(b) + 1 || 99) || a.localeCompare(b)).map((c) => [c, c, cats.get(c)]);
  const inCat = state.wishlist.filter((s) => !f.category || DATA.sets[s].category === f.category);
  const nTodo = (k) => inCat.filter((s) => todo.get(s).has(k)).length;
  const todoChip = (k) =>
    `<button type="button" class="chip-t todo w-${k}${f.todo[k] ? ' on' : ''}" aria-pressed="${!!f.todo[k]}" data-action="wish-todo" data-key="${k}" title="Sets with a part whose best way is ${esc(GET_WORD[k])}">${GET_WORD[k]}<span class="n">${nTodo(k)}</span></button>`;
  return `
    ${head('Wishlist', 'Prime sets you want to build. Missing parts show which of your relics can drop them, which relics you can farm today, or where to buy them if everything is vaulted.')}
    <form class="toolbar" data-form="wish-add">
      <input class="grow" name="name" data-list="dl-sets" placeholder="Set, e.g. Loki Prime" autocomplete="off" data-focus="wish-add" required>
      <button class="primary">Add</button>
    </form>
    <p class="small muted" style="margin:-4px 0 12px">Each missing part compares buying it, buying relics and farming relics, in plat: enough relics to get it with
      <select data-change="relic-sure" aria-label="Certainty">${[80, 90, 95].map((v) => `<option value="${v}"${Math.round(relicSure() * 100) === v ? ' selected' : ''}>${v}%</option>`).join('')}</select>
      certainty, ${CRACK_MIN} min to open each, and your time at what your best farm earns (Market, Where to farm). Hover a line for its numbers.<br>
      The coloured tag says what to do: <span class="best-key w-part">Buy</span> the part, <span class="best-key w-crack">Crack</span> the relics you own (relics beat buying it), or when you own none, <span class="best-key w-farm">Farm</span> the relics or buy <span class="best-key w-relics">Relics</span>, whichever is cheaper.</p>
    ${
      state.wishlist.length
        ? `${catTabs('wish-filter', 'category', f.category, catEntries, base.length)}
           <div class="toolbar">
             ${searchSuggest(`<input class="grow" type="search" placeholder="Search a set or part" value="${esc(f.q)}" data-input="wish-q" data-focus="wish-q" autocomplete="off">`, state.wishlist, f.q)}
             ${['crack', 'part', 'farm', 'relics'].map(todoChip).join('')}
             <button type="button" class="chip-t${f.ready ? ' on' : ''}" aria-pressed="${f.ready}" data-action="wish-ready">Ready to build<span class="n">${inCat.filter(setComplete).length}</span></button>
             ${sortField('wish-filter', 'sort', f.sort, [['name', 'Name'], ['missing', 'Fewest missing'], ['cost', 'Plat to finish'], ['price', 'Set price']])}
           </div>
           <div class="row small muted" style="justify-content:space-between;margin:-4px 0 10px"><span>${sets.length} of ${state.wishlist.length} sets</span>
             ${sets.length ? `<button class="small danger" data-action="wish-remove-shown" data-sets="${esc(JSON.stringify(sets))}">${sets.length === state.wishlist.length ? `Remove all ${sets.length}` : `Remove these ${sets.length}`}</button>` : ''}</div>`
        : ''
    }
    ${
      sets.length
        ? ((pg) => `<div class="grid cards">${pg.items.map((s) => wishCard(s, need)).join('')}</div>${pg.more}`)(page('wishlist', sets, f))
        : state.wishlist.length
          ? '<div class="empty">No set on your wishlist matches these filters.</div>'
          : '<div class="empty">Your wishlist is empty. Add a set above, or use “Add to wishlist” on an unmastered prime in Mastery.</div>'
    }`;
};
ACTIONS['wish-todo'] = (el) => {
  ui.wish.todo[el.dataset.key] = !ui.wish.todo[el.dataset.key];
  render();
};
ACTIONS['wish-ready'] = () => {
  ui.wish.ready = !ui.wish.ready;
  render();
};

INPUTS['wish-q'] = (el) => {
  ui.wish.q = el.value;
  render();
};
CHANGES['wish-filter'] = (el) => {
  ui.wish[el.dataset.key] = el.value;
  render();
};

function addToWishlist(set) {
  if (state.wishlist.includes(set)) return toast(`${set} is already on your wishlist`);
  state.wishlist.push(set);
  save(`Added ${set} to your wishlist`);
  render();
}

FORMS['wish-add'] = (form, fd) => {
  const set = resolveSet(fd.get('name'));
  if (!set) return toast(`Unknown prime set “${fd.get('name')}”`);
  addToWishlist(set);
};
ACTIONS['wish-add'] = (el) => addToWishlist(el.dataset.set);
ACTIONS['wish-remove'] = (el) => {
  checkpoint();
  state.wishlist = state.wishlist.filter((s) => s !== el.dataset.set);
  save(`Removed ${el.dataset.set} from your wishlist`, true);
  render();
};
ACTIONS['wish-remove-shown'] = async (el) => {
  const sets = JSON.parse(el.dataset.sets);
  if (!(await ask(`Remove ${sets.length} set${sets.length === 1 ? '' : 's'} from your wishlist? You can undo this.`))) return;
  checkpoint();
  state.wishlist = state.wishlist.filter((s) => !sets.includes(s));
  save(`Removed ${sets.length} sets from your wishlist`, true);
  render();
};
ACTIONS['wish-built'] = (el) => {
  const set = el.dataset.set;
  const s = DATA.sets[set];
  checkpoint();
  for (const p of s.parts) state.parts[p.name] = Math.max(0, owned(p.name) - p.count);
  for (const [r, n] of Object.entries(FARM?.recipes[set] ?? {})) state.resources[r] = Math.max(0, ownedRes(r) - n);
  state.wishlist = state.wishlist.filter((x) => x !== set);
  // Built weapons that other sets use (Bronco Prime for Akbronco Prime) are kept as a part you own.
  if (DATA.parts[set]?.built) state.parts[set] = owned(set) + 1;
  save(`${set} built, its parts and resources used up`, true);
  render();
};

// ---- Builds --------------------------------------------------------------------
// A build is the plan for one frame or weapon (made here, or on Overframe and linked) and what is
// left to finish it: mods to find and rank, arcane copies, Archon shards, Forma and the Reactor or
// Catalyst. One ranked mod serves every build, so the mods you own live in state.mods (name ->
// rank) and Endo is counted once per mod, at the highest rank any build wants. Arcanes and shards
// belong to one item each, so they are tracked per build. Each mod sits in a slot (aura, stance,
// exilus or one of the eight normal ones) with that slot's polarity, which capacity needs.

const POLARITIES = ['madurai', 'vazarin', 'naramon', 'zenurik', 'unairu', 'penjaga', 'umbra', 'universal'];
const polLabel = (p) => (p === 'universal' ? 'Any' : p ? p[0].toUpperCase() + p.slice(1) : 'None');
const SHARDS = ['Crimson', 'Azure', 'Amber', 'Violet', 'Emerald', 'Topaz'];
const SLOTS = {
  Warframe: { aura: 1, exilus: 1, n: 8, arcanes: 2, shards: 5, potato: 'Orokin Reactor' },
  Primary: { exilus: 1, n: 8, arcanes: 1, shards: 0, potato: 'Orokin Catalyst' },
  Secondary: { exilus: 1, n: 8, arcanes: 1, shards: 0, potato: 'Orokin Catalyst' },
  Melee: { stance: 1, exilus: 1, n: 8, arcanes: 1, shards: 0, potato: 'Orokin Catalyst' },
};
const SLOT_LABEL = { aura: 'Aura', stance: 'Stance', exilus: 'Exilus', n: 'Normal' };
// Which mod and arcane types fit each kind of item (shotgun mods go on primaries).
const MOD_TYPES = { Warframe: ['Warframe'], Primary: ['Primary', 'Shotgun'], Secondary: ['Secondary'], Melee: ['Melee', 'Stance'] };
const ARCANE_TYPES = { Warframe: ['Warframe'], Primary: ['Primary', 'Shotgun', 'Bow'], Secondary: ['Secondary'], Melee: ['Melee'] };

// Endo to take a mod from rank 0 to a rank: 10 × rarity factor × (2^rank − 1), so a Rare mod to
// rank 10 is 30,690 and a Primed one 40,920. Credits are 48.3 per Endo.
const ENDO_FACTOR = { C: 1, U: 2, R: 3, L: 4 };
const CREDITS_PER_ENDO = 48.3;
const endoTo = (mod, rank) => 10 * (ENDO_FACTOR[MODS?.mods[mod]?.r] ?? 0) * (2 ** Math.max(0, rank) - 1);
// Fusing arcanes: rank n takes 1 + 2 + … + (n + 1) copies, 21 for rank 5 and 10 for rank 3.
const arcaneCopies = (rank) => ((rank + 1) * (rank + 2)) / 2;
// Rank that many copies fuse into: rank n takes (n+1)(n+2)/2, so −1 with none.
const arcaneRankOf = (have) => Math.floor((Math.sqrt(8 * have + 1) - 3) / 2);
// Spare copies per rank ({ rank: count }), for mods (state.modSpares) and arcanes (state.arcSpares).
function cleanSpares(v, max) {
  if (!v || typeof v !== 'object') return null;
  const out = {};
  for (const [r, n] of Object.entries(v)) if (Number(r) >= 0 && Number(r) <= max && Number(n) > 0) out[Math.floor(Number(r))] = Math.min(Math.floor(Number(n)), 999);
  return Object.keys(out).length ? out : null;
}
const sparesOf = (kind, name) => (kind === 'arc' ? state.arcSpares : state.modSpares)[name] ?? {};
const spareTotal = (by) => sum(Object.values(by ?? {}));
function setSpare(kind, name, rank, n) {
  const all = kind === 'arc' ? state.arcSpares : state.modSpares;
  const by = { ...(all[name] ?? {}) };
  if (n > 0) by[rank] = Math.min(Math.floor(n), 999);
  else delete by[rank];
  if (Object.keys(by).length) all[name] = by;
  else delete all[name];
}
// Copies from a list or an Add field: with what you had (unless replace), the highest rank becomes
// your copy and the rest are spares at their ranks.
function addCopies(kind, name, copies, replace = false) {
  const own = kind === 'arc' ? state.arcanes : state.mods;
  const all = replace ? [] : [...(own[name] != null ? [own[name]] : []), ...Object.entries(sparesOf(kind, name)).flatMap(([r, n]) => Array(n).fill(Number(r)))];
  all.push(...copies);
  all.sort((a, b) => b - a);
  own[name] = all.shift();
  delete (kind === 'arc' ? state.arcSpares : state.modSpares)[name];
  for (const r of all) setSpare(kind, name, r, (sparesOf(kind, name)[r] ?? 0) + 1);
}
const modRank = (mod) => state.mods[mod]; // undefined when you do not own it
const buildCat = (b) => MODS?.items[b.item]?.c ?? 'Warframe';
const newId = () => Math.random().toString(36).slice(2, 10);

const clampInt = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.floor(Number(v)) || 0));

// Slots are laid out like the game's upgrade screen: "top" is the aura (frames) or stance (melee),
// "x" the exilus, "n0" to "n7" the eight normal slots left to right, top row first. Polarity belongs
// to the slot (b.pols), and starts as the polarities the item comes with, in the order the game
// data lists them.
const keyOf = (m) => (m.slot === 'n' ? `n${m.pos}` : m.slot === 'exilus' ? 'x' : 'top');
const modAt = (b, key) => b.mods.find((m) => keyOf(m) === key) ?? null;
const polAt = (b, key) => (key === 'top' ? b.pols.top : key === 'x' ? b.pols.x : b.pols.n[Number(key.slice(1))] ?? '');
const slotPol = (b, m) => polAt(b, keyOf(m));
const innatePols = (it) => ({
  n: Array.from({ length: 8 }, (_, i) => (POLARITIES.includes(it?.p?.[i]) ? it.p[i] : '')),
  top: POLARITIES.includes(it?.a) ? it.a : '',
  x: POLARITIES.includes(it?.x) ? it.x : '',
});
// Slot polarities belong to the item in the game, so every config of a frame shares them. Builds
// here keep their own to plan a future Forma, and the site warns where builds of the same item
// disagree (Danilo, 2026-12-06): polConflicts lists, per slot, the other builds with another symbol.
const SLOT_KEYS = ['top', 'x', 'n0', 'n1', 'n2', 'n3', 'n4', 'n5', 'n6', 'n7'];
const siblingsOf = (b) => state.builds.filter((o) => o.item === b.item && o.id !== b.id);
function polConflicts(b) {
  const out = [];
  for (const key of SLOT_KEYS)
    for (const o of siblingsOf(b)) if (polAt(o, key) !== polAt(b, key)) out.push({ key, other: o, pol: polAt(o, key) });
  return out;
}
const polName = (p) => (p ? polLabel(p) : 'no polarity');
// What other builds of the item have in this slot, under the polarity symbols of the slot panel.
function polOthers(b, key) {
  const diff = polConflicts(b).filter((c) => c.key === key);
  if (!diff.length) return '';
  return `<div class="pol-warn small">⚠ ${diff.map((c) => `${esc(c.other.name)} has ${polIcon(c.pol)} ${polName(c.pol)} here`).join(' · ')}. In the game every config shares the slot polarities, so a Forma here changes ${diff.length > 1 ? 'those builds' : 'that build'} too.</div>`;
}
// The line above the slots when this build's polarities differ from another build of the item.
function polConflictBar(b) {
  const all = polConflicts(b);
  if (!all.length) return '';
  const by = new Map();
  for (const c of all) by.set(c.other, [...(by.get(c.other) ?? []), c.key]);
  return `<div class="pol-conflict">
    <span>⚠ Slot polarities differ from ${[...by].map(([o, keys]) => `<b>${esc(o.name)}</b> in ${keys.map((k) => esc(slotName(b, k))).join(', ')}`).join(' and ')}. In the game every config of ${esc(b.item)} shares them, so one Forma plan breaks the other.</span>
    <button type="button" class="small" data-action="build-pol-copy" title="Give every ${esc(b.item)} build this build's slot polarities">Use these polarities in all ${esc(b.item)} builds</button>
  </div>`;
}
ACTIONS['build-pol-copy'] = async (el) => {
  const b = buildOf(el);
  const others = siblingsOf(b);
  if (!(await ask(`Give ${others.map((o) => o.name).join(', ')} the same slot polarities as ${b.name}? Mods there may lose their matching polarity.`, { ok: 'Copy polarities' }))) return;
  checkpoint();
  for (const o of others) o.pols = { n: [...b.pols.n], top: b.pols.top, x: b.pols.x };
  buildSave(`Every ${b.item} build now has ${b.name}'s polarities`, true);
};
const slotName = (b, key) => (key === 'top' ? (buildCat(b) === 'Melee' ? 'Stance' : 'Aura') : key === 'x' ? 'Exilus' : `Slot ${Number(key.slice(1)) + 1}`);
// Whether a mod can sit in a slot: auras and stances only on top, exilus only for utility mods.
function fitsSlot(b, name, key) {
  const info = MODS.mods[name];
  const top = info.c === 'AURA' || info.t === 'Stance';
  if (key === 'top') return top && Boolean(SLOTS[buildCat(b)].aura || SLOTS[buildCat(b)].stance);
  if (key === 'x') return !top && info.x && Boolean(SLOTS[buildCat(b)].exilus);
  return !top;
}
function placeAt(b, m, key) {
  if (key === 'top') {
    m.slot = buildCat(b) === 'Melee' ? 'stance' : 'aura';
    delete m.pos;
  } else if (key === 'x') {
    m.slot = 'exilus';
    delete m.pos;
  } else {
    m.slot = 'n';
    m.pos = Number(key.slice(1));
  }
}
// Moves a mod to a slot, swapping with the mod there when both fit. Returns an error text.
function moveMod(b, m, key) {
  if (!m || keyOf(m) === key) return null;
  if (!fitsSlot(b, m.name, key)) return `${m.name} does not fit the ${slotName(b, key).toLowerCase()} slot`;
  const other = modAt(b, key);
  const from = keyOf(m);
  if (other && !fitsSlot(b, other.name, from)) return `${other.name} cannot move to the ${slotName(b, from).toLowerCase()} slot`;
  placeAt(b, m, key);
  if (other) placeAt(b, other, from);
  return null;
}
// A free normal slot for a mod: the one asked for, else one of the mod's polarity, else one
// without a polarity, else any.
// The free slot a new mod goes to, in Danilo's order (2026-12-05): same polarity, then a slot with no
// polarity, then Any (Omni), then another polarity. The exilus counts too for mods that fit it, and wins
// a tie with a normal slot so the eight stay free. Within a rank, slots go left to right.
function bestFreeSlot(b, name) {
  const info = MODS.mods[name];
  const keys = [...(info.x && SLOTS[buildCat(b)].exilus ? ['x'] : []), ...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => `n${i}`)].filter((k) => !modAt(b, k));
  const rank = (k) => {
    const p = polAt(b, k);
    return p && p === info.p ? 0 : !p ? 1 : p === 'universal' && info.p !== 'umbra' ? 2 : 3;
  };
  return keys.map((k, i) => [k, rank(k), i]).sort((x, y) => x[1] - y[1] || x[2] - y[2])[0]?.[0] ?? null;
}
function freeNormal(b, pol, want = null) {
  const free = [0, 1, 2, 3, 4, 5, 6, 7].filter((i) => !modAt(b, `n${i}`));
  if (want != null && free.includes(want)) return want;
  return free.find((i) => pol && b.pols.n[i] === pol) ?? free.find((i) => !b.pols.n[i]) ?? free[0] ?? null;
}

// Used by sanitize(): keeps only what a build can hold. Without mods.json names cannot be checked.
function cleanBuild(b) {
  if (!b || typeof b !== 'object') return null;
  const item = String(b.item ?? '').trim();
  if (!item || (MODS && !MODS.items[item])) return null;
  const it = MODS?.items[item];
  const slots = SLOTS[it?.c ?? 'Warframe'];
  const pol = (v) => (POLARITIES.includes(v) ? v : '');
  // Builds saved before slots had positions kept a polarity on each mod: those are moved over.
  const old = !(b.pols && typeof b.pols === 'object');
  const pols = old
    ? innatePols(it)
    : { n: Array.from({ length: 8 }, (_, i) => pol(b.pols.n?.[i])), top: pol(b.pols.top), x: pol(b.pols.x) };
  const out = { pols, mods: [] };
  for (const m of Array.isArray(b.mods) ? b.mods : []) {
    const info = MODS?.mods[m?.name];
    if (!m?.name || (MODS && !info) || out.mods.some((x) => x.name === m.name)) continue;
    const slot = SLOT_LABEL[m.slot] && (m.slot === 'n' || slots[m.slot]) ? m.slot : 'n';
    const mod = { name: m.name, rank: clampInt(m.rank, 0, info?.max ?? 10), slot };
    if (slot === 'n') {
      const want = Number.isInteger(m.pos) && m.pos >= 0 && m.pos < 8 ? m.pos : null;
      const pos = freeNormal(out, old ? pol(m.pol) : '', want);
      if (pos == null) continue;
      mod.pos = pos;
      if (old && pol(m.pol) && pols.n[pos] !== m.pol) pols.n[pos] = m.pol;
    } else {
      if (out.mods.some((x) => x.slot === slot)) continue;
      if (old && pol(m.pol)) pols[slot === 'exilus' ? 'x' : 'top'] = m.pol;
    }
    out.mods.push(mod);
  }
  const mods = out.mods;
  const arcanes = [];
  for (const a of Array.isArray(b.arcanes) ? b.arcanes : []) {
    const info = MODS?.arcanes[a?.name];
    if (!a?.name || (MODS && !info) || arcanes.some((x) => x.name === a.name) || arcanes.length >= slots.arcanes) continue;
    arcanes.push({ name: a.name, rank: clampInt(a.rank, 0, info?.max ?? 5) });
  }
  const shards = (Array.isArray(b.shards) ? b.shards : [])
    .filter((x) => SHARDS.includes(x?.color))
    .slice(0, slots.shards)
    .map((x) => ({ color: x.color, tau: Boolean(x.tau), done: Boolean(x.done) }));
  return {
    id: String(b.id || newId()).slice(0, 20),
    item,
    name: String(b.name ?? '').trim().slice(0, 60),
    link: /^https:\/\/\S+$/.test(String(b.link ?? '')) ? String(b.link).slice(0, 500) : '',
    pols,
    mods,
    arcanes,
    shards,
    forma: clampInt(b.forma, 0, 99), // Forma already applied
    cond: [...new Set((Array.isArray(b.cond) ? b.cond : []).filter((n) => mods.some((m) => m.name === n)))], // conditional effects counted
    potato: ['need', 'done'].includes(b.potato) ? b.potato : '',
  };
}

// Forma the plan needs: every slot whose polarity differs from the one the item comes with.
function formaNeeded(b) {
  const it = innatePols(MODS.items[b.item]);
  const slots = SLOTS[buildCat(b)];
  return (
    b.pols.n.filter((p, i) => p !== it.n[i]).length +
    (slots.aura || slots.stance ? (b.pols.top !== it.top ? 1 : 0) : 0) +
    (slots.exilus && b.pols.x !== it.x ? 1 : 0)
  );
}

// ---- Capacity (rules from the wiki's Mods, Polarity and Aura pages, checked 2026-12-01) ----
// A mod drains its base drain plus its rank. In a slot of its own polarity that is halved, rounded
// up. In a slot of another polarity it goes up 25%, rounded to the nearest whole number (the wiki's
// table: 2 to 5 drain gain 1, 6 to 9 gain 2). An Any slot (Omni Forma) halves every mod but Umbra
// ones. Auras and stances add capacity instead: their value doubled when the polarity matches,
// 80% rounded down when it does not. Total capacity is the item's rank, doubled by an Orokin
// Reactor or Catalyst. Not confirmed by the wiki: how non Umbra mods behave in Umbra slots, which
// is counted here as no modifier.
function slotMatch(modPol, slotPol) {
  if (!slotPol) return 'none';
  if (slotPol === 'universal') return modPol === 'umbra' ? 'none' : 'match';
  if (modPol === 'universal' || modPol === slotPol) return 'match';
  if (slotPol === 'umbra') return 'none';
  return 'mismatch';
}
function modCost(b, m) {
  const info = MODS.mods[m.name];
  const base = Math.abs(info.dr) + m.rank;
  const how = slotMatch(info.p, slotPol(b, m));
  if (m.slot === 'aura' || m.slot === 'stance') return -(how === 'match' ? base * 2 : how === 'mismatch' ? Math.floor(base * 0.8) : base);
  return how === 'match' ? Math.ceil(base / 2) : how === 'mismatch' ? Math.round(base * 1.25) : base;
}
// Capacity of the plan at max rank, counting the Reactor or Catalyst when the plan has one.
function buildCapacity(b) {
  const it = MODS.items[b.item];
  const base = it.cap * (b.potato ? 2 : 1);
  const bonus = -sum(b.mods.filter((m) => m.slot === 'aura' || m.slot === 'stance').map((m) => modCost(b, m)));
  const used = sum(b.mods.filter((m) => m.slot !== 'aura' && m.slot !== 'stance').map((m) => modCost(b, m)));
  return { base, bonus, total: base + bonus, used };
}

// ---- Stats (approximate): base stats from the game data plus the effects mods spell out ----
// Mod values grow evenly with rank, so a mod at rank r gives (r + 1) / (max + 1) of its max value.
// Conditional effects (On Kill, stacks, combo) count only when switched on, at full stacks.
// Elements combine in slot order (left to right, top row first, then the exilus), then the weapon's own element: Heat + Cold is
// Blast, Heat + Electricity Radiation, Heat + Toxin Gas, Cold + Electricity Magnetic, Cold + Toxin
// Viral, Electricity + Toxin Corrosive.
const PHYSICAL = ['impact', 'puncture', 'slash'];
const PRIMARY_ELEMENTS = ['heat', 'cold', 'electricity', 'toxin'];
const COMBINED = { 'cold+heat': 'blast', 'electricity+heat': 'radiation', 'heat+toxin': 'gas', 'cold+electricity': 'magnetic', 'cold+toxin': 'viral', 'electricity+toxin': 'corrosive' };
const DAMAGE_TYPES = [...PHYSICAL, ...PRIMARY_ELEMENTS, 'blast', 'radiation', 'gas', 'magnetic', 'viral', 'corrosive', 'void', 'tau', 'true'];
const capWord = (w) => w[0].toUpperCase() + w.slice(1);

// Percent bonuses per stat from the build's mods, and the order elements first appear in.
function buildBonuses(b) {
  const pct = {};
  const order = [];
  const at = (m) => (m.slot === 'n' ? m.pos : m.slot === 'exilus' ? 8 : -1);
  for (const m of [...b.mods].sort((x, y) => at(x) - at(y))) {
    const info = MODS.mods[m.name];
    for (const [key, value, cond, stacks] of info.e ?? []) {
      if (cond && !b.cond.includes(m.name)) continue;
      pct[key] = (pct[key] ?? 0) + (value * (m.rank + 1)) / (info.max + 1) * (cond ? stacks : 1);
      if (PRIMARY_ELEMENTS.includes(key) && !order.includes(key)) order.push(key);
    }
  }
  return { pct, order };
}
const bonus = (pct, k) => 1 + (pct[k] ?? 0) / 100;

function weaponStats(base, pct = {}, order = []) {
  const mult = bonus(pct, 'dmg');
  const baseTotal = sum(Object.values(base.dmg));
  const dmg = {};
  for (const t of PHYSICAL) if (base.dmg[t]) dmg[t] = base.dmg[t] * mult * bonus(pct, t);
  // Elements from mods (in order), then the weapon's own, merged into a matching one.
  const amounts = {};
  const seq = [];
  const add = (t, v) => {
    if (!(t in amounts)) seq.push(t);
    amounts[t] = (amounts[t] ?? 0) + v;
  };
  for (const t of order) add(t, (baseTotal * mult * (pct[t] ?? 0)) / 100);
  for (const [t, v] of Object.entries(base.dmg)) if (!PHYSICAL.includes(t)) add(t, v * mult);
  let pending = null;
  for (const t of seq) {
    if (!PRIMARY_ELEMENTS.includes(t)) dmg[t] = (dmg[t] ?? 0) + amounts[t];
    else if (!pending) pending = t;
    else {
      const c = COMBINED[[pending, t].sort().join('+')];
      dmg[c] = (dmg[c] ?? 0) + amounts[pending] + amounts[t];
      pending = null;
    }
  }
  if (pending) dmg[pending] = (dmg[pending] ?? 0) + amounts[pending];
  const hit = sum(Object.values(dmg));
  const cc = (base.cc ?? 0) * bonus(pct, 'cc');
  const cm = (base.cm ?? 1) * bonus(pct, 'cm');
  const ms = (base.ms ?? 1) * bonus(pct, 'ms');
  const fr = (base.fr ?? 1) * bonus(pct, 'fr');
  const mag = base.mag ? Math.round(base.mag * bonus(pct, 'mag')) : null;
  const rl = base.rl ? base.rl / bonus(pct, 'rl') : null;
  // Crits: on average each hit is multiplied by 1 + chance × (multiplier − 1), also above 100%.
  const shot = hit * (1 + cc * (cm - 1)) * ms;
  const burst = shot * fr;
  const sustained = mag && rl ? burst * (mag / fr) / (mag / fr + rl) : null;
  return { dmg, hit, cc, cm, sc: (base.sc ?? 0) * bonus(pct, 'sc'), ms, fr, mag, rl, shot, burst, sustained };
}

function statsPanel(b) {
  const it = MODS.items[b.item];
  const { pct, order } = buildBonuses(b);
  const uncounted = b.mods.filter((m) => !(MODS.mods[m.name].e ?? []).length).map((m) => m.name);
  const conditional = b.mods.filter((m) => (MODS.mods[m.name].e ?? []).some((e) => e[2]));
  // One line per stat like the game's list: the build's value, coloured when the mods change it,
  // with the base value in the tooltip.
  // A row with a stat key filters the mod strip to the mods that change it, on click (again to clear).
  const on = ui.coll?.[b.id]?.stat;
  const row = (label, from, to, fmt, title = '', key = '') =>
    `<div class="st-row${key ? ' st-pick' : ''}${key && key === on ? ' on' : ''}"${key ? ` role="button" tabindex="0" data-action="coll-stat" data-stat="${key}"` : ''} title="${esc(`Base ${fmt(from)}${title ? `. ${title}` : ''}${key ? '. Click to show the mods that change it' : ''}`)}"><span>${label}</span><b class="${to > from + 1e-9 ? 'ok' : to < from - 1e-9 ? 'miss' : ''}">${fmt(to)}</b></div>`;
  const group = (label) => `<div class="st-group">${label}</div>`;
  const pctFmt = (v) => `${fmtNum(v, 1)}%`;
  let rows;
  if (it.c === 'Warframe') {
    const ab = (k) => 100 + (pct[k] ?? 0);
    rows = [
      ...[['hp', 'Health'], ['sh', 'Shield'], ['ar', 'Armor'], ['en', 'Energy']].map(([k, l]) =>
        row(l, it.s[k], it.s[k] * bonus(pct, k), (v) => fmtNum(v), 'From the game data, before Archon shards and arcanes', k)),
      row('Sprint Speed', it.s.spd, it.s.spd * bonus(pct, 'spd'), (v) => fmtNum(v, 2), '', 'spd'),
      group('Ability'),
      row('Duration', 100, ab('dur'), pctFmt, 'The game stops it at 12.5%', 'dur'),
      row('Efficiency', 100, Math.min(175, ab('eff')), pctFmt, 'The game caps it at 175%', 'eff'),
      row('Range', 100, ab('rng'), pctFmt, 'The game stops it at 34%', 'rng'),
      row('Strength', 100, ab('str'), pctFmt, '', 'str'),
    ];
  } else {
    const before = weaponStats(it.s);
    const after = weaponStats(it.s, pct, order);
    const types = DAMAGE_TYPES.filter((t) => before.dmg[t] || after.dmg[t]);
    const n = (d) => (v) => (v == null ? '–' : fmtNum(v, d));
    rows = [
      group('Damage'),
      ...types.map((t) => row(capWord(t), before.dmg[t] ?? 0, after.dmg[t] ?? 0, n(1), '', t)),
      row('Total per hit', before.hit, after.hit, n(1), '', 'dmg'),
      group('Weapon'),
      row('Critical chance', before.cc * 100, after.cc * 100, pctFmt, '', 'cc'),
      row('Critical multiplier', before.cm, after.cm, (v) => `${fmtNum(v, 2)}×`, '', 'cm'),
      row('Status chance', before.sc * 100, after.sc * 100, pctFmt, '', 'sc'),
      row('Multishot', before.ms, after.ms, n(2), '', 'ms'),
      row(it.c === 'Melee' ? 'Attack speed' : 'Fire rate', before.fr, after.fr, n(2), '', 'fr'),
      ...(before.mag ? [row('Magazine', before.mag, after.mag, n(0), '', 'mag'), row('Reload (s)', before.rl, after.rl, n(2), '', 'rl')] : []),
      group('Average'),
      row('Average per shot', before.shot, after.shot, n(0), 'Damage per hit with crits on average, times multishot'),
      row('Burst per second', before.burst, after.burst, n(0), 'Average per shot times fire rate, without reloading'),
      ...(before.sustained ? [row('Sustained per second', before.sustained, after.sustained, n(0), 'Burst with reload time included')] : []),
    ];
  }
  return `
    <div class="st-list">${rows.join('')}</div>
    ${
      conditional.length
        ? `<div class="st-cond small"><div class="st-group">Count at full stacks</div>
             ${conditional.map((m) => `<label class="row"><input type="checkbox" ${b.cond.includes(m.name) ? 'checked' : ''} data-change="build-cond" data-name="${esc(m.name)}">${esc(m.name)}</label>`).join('')}
           </div>`
        : ''
    }
    <div class="small muted st-note" title="${esc(`At the target ranks. ${it.c === 'Warframe' ? 'Ability numbers themselves are not in the game data, only these totals.' : 'Against no armor and no faction bonus.'} Not counted: arcanes, Archon shards, Helminth, set bonuses${uncounted.length ? `, and effects the data does not spell out (${uncounted.join(', ')})` : ''}.`)}">Approximate, hover for what is not counted.</div>`;
}

const modDone = (m) => (modRank(m.name) ?? -1) >= m.rank;
// One copy of an arcane serves every build, like a mod (Danilo, 2026-12-06): a build's arcane is
// done when your copy reaches the rank the build wants. arcRank is your copy's rank, null if none.
const arcRank = (name) => state.arcanes[name] ?? null;
const arcaneDone = (b, a) => (arcRank(a.name) ?? -1) >= a.rank;
const modEndoLeft = (name, rank) => Math.max(0, endoTo(name, rank) - endoTo(name, modRank(name) ?? 0));

// What is done out of what the build needs, counting each mod, arcane, shard, Forma and the
// Reactor or Catalyst as one step.
function buildProgress(b) {
  const forma = formaNeeded(b);
  const steps = [
    ...b.mods.map((m) => (modDone(m) ? 1 : 0)),
    ...b.arcanes.map((a) => (arcaneDone(b, a) ? 1 : 0)),
    ...b.shards.map((s) => (s.done ? 1 : 0)),
    ...(b.potato ? [b.potato === 'done' ? 1 : 0] : []),
  ];
  return { done: sum(steps) + Math.min(b.forma, forma), total: steps.length + forma };
}

// Everything still to find across all builds.
function buildNeeds(list = state.builds) {
  const mods = new Map(); // name -> { rank, builds }
  const arcanes = new Map(); // name -> { rank, builds } the highest rank a build wants, when yours is short of it
  const shards = new Map(); // "Tauforged Crimson" -> count
  let forma = 0;
  const potatoes = {};
  for (const b of list) {
    const label = buildLabel(b);
    for (const m of b.mods) {
      const e = mods.get(m.name) ?? { rank: 0, builds: [] };
      e.rank = Math.max(e.rank, m.rank);
      e.builds.push(label);
      mods.set(m.name, e);
    }
    for (const a of b.arcanes) {
      if (arcaneDone(b, a)) continue;
      const e = arcanes.get(a.name) ?? { rank: 0, builds: [] };
      e.rank = Math.max(e.rank, a.rank);
      e.builds.push(label);
      arcanes.set(a.name, e);
    }
    for (const s of b.shards.filter((x) => !x.done)) {
      const k = `${s.tau ? 'Tauforged ' : ''}${s.color}`;
      shards.set(k, (shards.get(k) ?? 0) + 1);
    }
    forma += Math.max(0, formaNeeded(b) - b.forma);
    if (b.potato === 'need') {
      const k = SLOTS[buildCat(b)].potato;
      potatoes[k] = (potatoes[k] ?? 0) + 1;
    }
  }
  const endo = sum([...mods].map(([name, e]) => modEndoLeft(name, e.rank)));
  return { mods, arcanes, shards, forma, potatoes, endo, credits: Math.round(endo * CREDITS_PER_ENDO) };
}

const buildLabel = (b) => b.name || b.item;
// "Loki Prime", then "Loki Prime 2", "Loki Prime 3": the first name no other build has.
function nextBuildName(item, list = state.builds) {
  const taken = new Set(list.map((b) => b.name));
  if (!taken.has(item)) return item;
  let i = 2;
  while (taken.has(`${item} ${i}`)) i++;
  return `${item} ${i}`;
}

// Where to get a mod or arcane: its best drop sources, and the wiki page for everything else
// (vendors, syndicates, quests).
function whereFrom(info) {
  const drops = (info?.d ?? []).slice(0, 2).map(([loc, chance]) => `${esc(loc)} ${fmtPct(chance)}`);
  const wiki = info?.w ? ` <a href="${esc(info.w)}" target="_blank" rel="noopener">Wiki ↗</a>` : '';
  return `${drops.length ? drops.join(' · ') : 'Not in the drop tables: a vendor, syndicate, quest or trade.'}${wiki}`;
}

const buildIndex = () =>
  (buildIndex.map ??= new Map([
    ...Object.keys(MODS.mods).map((n) => [norm(n), { kind: 'mod', name: n }]),
    ...Object.keys(MODS.arcanes).map((n) => [norm(n), { kind: 'arcane', name: n }]),
  ]));
// A mod or arcane by name, case insensitive, or by a prefix only one name starts with.
function resolveBuildPart(text) {
  const k = norm(text);
  if (!k) return null;
  const hit = buildIndex().get(k);
  if (hit) return hit;
  const starts = [...buildIndex().entries()].filter(([key]) => key.startsWith(k));
  return starts.length === 1 ? starts[0][1] : null;
}
const itemIndex = () => (itemIndex.map ??= new Map(Object.keys(MODS.items).map((n) => [norm(n), n])));

// Why a mod cannot go on this build's item at all, or null when it can.
function modMisfit(b, name) {
  const cat = buildCat(b);
  const info = MODS.mods[name];
  if (!MOD_TYPES[cat].includes(info.t)) return `${name} is a ${info.t.toLowerCase()} mod, it does not fit ${b.item}`;
  // Augments name their frame ("Nekros"), which the item name starts with ("Nekros Prime").
  if (cat === 'Warframe' && info.c && !['WARFRAME', 'AURA'].includes(info.c) && !b.item.startsWith(info.c))
    return `${name} is an augment for ${info.c}`;
  return null;
}

// Adds a mod or arcane to a build at a target rank (max when not given), in the slot asked for
// when it is free and fits. Returns an error text.
function addToBuild(b, part, rank, key = null) {
  const cat = buildCat(b);
  const slots = SLOTS[cat];
  if (part.kind === 'arcane') {
    const info = MODS.arcanes[part.name];
    if (b.arcanes.some((a) => a.name === part.name)) return `${part.name} is already in this build`;
    if (!ARCANE_TYPES[cat].includes(info.t)) return `${part.name} is a ${info.t.toLowerCase()} arcane, it does not fit ${b.item}`;
    if (b.arcanes.length >= slots.arcanes) return `${cat === 'Warframe' ? 'A frame' : 'A weapon'} takes ${slots.arcanes} arcane${slots.arcanes > 1 ? 's' : ''}`;
    b.arcanes.push({ name: part.name, rank: Math.min(rank ?? info.max, info.max), have: 0 });
    return null;
  }
  const info = MODS.mods[part.name];
  if (b.mods.some((m) => m.name === part.name)) return `${part.name} is already in this build`;
  const wrong = modMisfit(b, part.name);
  if (wrong) return wrong;
  let at = null;
  if (key && !modAt(b, key) && fitsSlot(b, part.name, key)) at = key;
  else if (info.c === 'AURA' || info.t === 'Stance') at = fitsSlot(b, part.name, 'top') && !modAt(b, 'top') ? 'top' : null;
  else at = bestFreeSlot(b, part.name);
  if (!at) return `No free slot for ${part.name}`;
  const m = { name: part.name, rank: Math.min(rank ?? info.max, info.max) };
  placeAt(b, m, at);
  b.mods.push(m);
  return null;
}

// One line of a pasted list: "Primed Continuity", "Serration R10", "- Arcane Energize (Rank 5)".
function parseBuildLine(line) {
  let text = line.trim();
  let rank = null;
  const r = text.match(/\b(?:r|rank)\s*(\d{1,2})\b/i);
  if (r) {
    rank = Number(r[1]);
    text = text.replace(r[0], ' ');
  }
  text = text
    .replace(/^[\s•*·\-–—\d.)]+(?=[a-z])/i, '')
    .replace(/\(\s*\)|\[\s*\]/g, ' ')
    .replace(/\bx\s*\d+\b|\b\d+\s*x\b/gi, ' ');
  return { part: resolveBuildPart(text), rank };
}

// In game images load straight from DE's Public Export in the browser (allowed for this free fan
// site by DE's Content Policy, Danilo's call on 2026-12-01). They are never stored in the repo. A
// missing image just leaves the card without art.
// A prime part shows what it builds (a Loki Prime part shows Loki Prime), Danilo 2026-12-06.
const partPic = (part) => {
  const set = DATA.parts[part]?.sets?.[0] ?? (DATA.sets[part.replace(/ Set$/, '')] ? part.replace(/ Set$/, '') : null);
  return artImg(set ? MODS?.img?.sets?.[set] ?? MODS?.img?.mastery?.[DATA.sets[set]?.id] : null, 'thumb');
};
const imgUrl = (path) => (path && MODS?.imageBase ? MODS.imageBase + path : null);
// An arcane as the game shows it: its icon over the base in its rarity's colour (the bases are DE's,
// from public/img/arcanes, the fourth committed exception, see CLAUDE.md).
const ARC_BASE = { C: 'common', U: 'uncommon', R: 'rare', L: 'legendary' };
// The arcane's name from its record, so every figure can carry it for the hover zoom.
let arcNames = null;
const arcNameOf = (info) => (arcNames ??= new Map(Object.entries(MODS?.arcanes ?? {}).map(([k, v]) => [v, k]))).get(info);
const arcFig = (info, cls = '') =>
  `<span class="arc-fig b-${ARC_BASE[info?.r] ?? 'common'}${cls ? ` ${cls}` : ''}"${arcNameOf(info) ? ` data-arc="${esc(arcNameOf(info))}"` : ''}>${artImg(info?.i, 'arc-ico')}</span>`;
// Planet pictures for Missions, from the wiki, committed in public/img/planets (the sixth image
// exception, Danilo's call on 2026-12-07, see CLAUDE.md). Places with none show no picture.
const PLANET_PICS = new Set(['Mercury', 'Venus', 'Earth', 'Lua', 'Mars', 'Phobos', 'Deimos', 'Ceres', 'Jupiter', 'Europa', 'Saturn', 'Uranus', 'Neptune', 'Pluto', 'Sedna', 'Eris', 'Kuva Fortress', 'Void', 'Zariman', 'Veil Proxima']);
const planetPic = (planet) =>
  PLANET_PICS.has(planet) ? `<img class="planet-pic" src="img/planets/${planet.toLowerCase().replace(/ /g, '-')}.png" alt="" loading="lazy" title="${esc(planet)}">` : '<span class="planet-pic"></span>';
const artImg = (path, cls = '') =>
  imgUrl(path) ? `<img class="${cls}" src="${esc(imgUrl(path))}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.remove()">` : '';

// Polarity symbols are DE's, from public/img/polarity (the one committed exception, Danilo's call on
// 2026-12-04, see CLAUDE.md). They are drawn as a CSS mask, so they take the colour of the text
// around them: green in a matching slot, red in a mismatched one. The short code is the fallback.
const POL_CODE = { madurai: 'MAD', vazarin: 'VAZ', naramon: 'NAR', zenurik: 'ZEN', unairu: 'UNA', penjaga: 'PEN', umbra: 'UMB', universal: 'ANY' };
const polIcon = (p) => (POL_CODE[p] ? `<i class="pol-ico p-${p}" role="img" aria-label="${polLabel(p)}" title="${polLabel(p)}"></i>` : '');
const RARITY_NAME = { C: 'Common', U: 'Uncommon', R: 'Rare', L: 'Legendary' };
const selected = (b) => (ui.buildSel?.id === b.id ? ui.buildSel.key : null);

// Rank pips: filled up to the rank of your copy, outlined up to the target.
const pips = (have, target, max) =>
  max ? `<span class="pips">${Array.from({ length: max }, (_, i) => `<i class="${have != null && i < have ? 'have' : i < target ? 'want' : ''}"></i>`).join('')}</span>` : '';

// Mod cards are drawn like the game's: DE's frame pieces (top bracket with the rarity crest, bottom
// bar) from public/img/frames, the committed exception of 2026-12-05 in CLAUDE.md, around the art,
// the drain and polarity at the top right (green when the slot matches, red when not), and the
// rank pips under the card. Full cards (the default, like the game's expanded view) are tall, with
// the art on top and the name, the mod's text at its rank and its type below. Compact cards are
// the short collapsed ones, where the two frame pieces meet.
const FRAME_BY_RARITY = { C: 'bronze', U: 'silver', R: 'gold', L: 'legendary' };
const frameOf = (name, info) =>
  /^Galvanized /.test(name) ? 'galvanized' : /^Amalgam /.test(name) ? 'amalgam' : /^Peculiar /.test(name) ? 'peculiar' : FRAME_BY_RARITY[info.r] ?? 'silver';
const cardsFull = () => state.settings.cards !== 'compact';
const cardsCls = () => (cardsFull() ? 'cards-full' : 'cards-compact');
// The text is stored at max rank. Mods scale linearly from rank 0, so a signed number at max rank
// becomes value × (rank + 1) / (max + 1). Unsigned numbers (20s, 5x) do not change with rank.
// Search finds a word in the name or in the text, so "duration" or "status" finds mods and arcanes
// that change it (Danilo, 2026-12-06). Arcanes keep text per rank: the max rank one is searched.
const findText = (kind, n) => {
  const info = (kind === 'arc' ? MODS.arcanes : MODS.mods)[n];
  return norm(`${n} ${kind === 'arc' ? info?.s?.at(-1) ?? '' : (info?.s ?? []).join(' ')} ${info?.t ?? ''}`);
};
// Stat words the mod and arcane searches suggest next to names.
const STAT_TERMS = ['Ability Duration', 'Ability Efficiency', 'Ability Range', 'Ability Strength', 'Health', 'Shield', 'Armor', 'Energy', 'Sprint Speed', 'Parkour Velocity',
  'Critical Chance', 'Critical Damage', 'Status Chance', 'Status Duration', 'Multishot', 'Fire Rate', 'Attack Speed', 'Reload Speed', 'Magazine Capacity', 'Ammo Maximum', 'Punch Through', 'Accuracy', 'Recoil', 'Range',
  'Heat', 'Cold', 'Electricity', 'Toxin', 'Impact', 'Puncture', 'Slash', 'Corrosive', 'Radiation', 'Viral', 'Magnetic', 'Gas', 'Blast', 'Combo', 'Finisher', 'Heavy Attack', 'Slide', 'Headshot', 'Energy Orb', 'Health Orb'];
const matches = (kind, n, q) => !q || findText(kind, n).includes(q);
function modLines(info, rank) {
  const f = (rank + 1) / (info.max + 1);
  return (info.s ?? []).map((line) =>
    line.replace(/([+-])(\d+(?:\.\d+)?)/g, (_, sign, v) => `${sign}${+(Number(v) * f).toFixed(Number(v) * f < 10 ? 1 : 0)}`),
  );
}

function modCard(name, { have, target, cost = null, pol = null, attrs = '', cls = '', full = cardsFull() }) {
  const info = MODS.mods[name];
  const how = pol == null ? 'none' : slotMatch(info.p, pol);
  const flag = have == null ? 'Find' : target != null && have < target ? `R${have}→${target}` : '';
  const rank = target ?? have ?? info.max;
  const drain = cost == null ? Math.abs(info.dr) + rank : cost;
  const where = how === 'match' ? ', slot matches' : how === 'mismatch' ? ', slot does not match' : '';
  const drainTitle = cost == null ? 'Drain at this rank, before polarity' : cost < 0 ? `Capacity it adds${where}` : `Capacity it uses${where}`;
  // data-* lets the hover zoom draw the same card large. The zoom replaces a title tooltip.
  return `<div class="mod-card r-${info.r}${info.p === 'umbra' ? ' umbra' : ''}${have == null ? ' missing' : ''}${cls}" ${attrs} data-mod="${esc(name)}" data-target="${target ?? ''}" data-cost="${cost ?? ''}" data-pol="${pol ?? ''}" aria-label="${esc(`${name}: ${RARITY_NAME[info.r]} ${info.t} mod, ${polLabel(info.p)}, max rank ${info.max}${have == null ? ', not owned' : `, your copy R${have}`}`)}">
    <div class="mc-frame f-${frameOf(name, info)}">
      <img class="mc-top" src="img/frames/${frameOf(name, info)}-top.png" alt="" draggable="false">
      <img class="mc-bot" src="img/frames/${frameOf(name, info)}-bottom.png" alt="" draggable="false">
      <div class="mc-in">
      <div class="mod-art">${artImg(info.i)}</div>
      <span class="mod-drain ${how}" data-tip="${drainTitle}">${drain < 0 ? `+${-drain}` : drain}${polIcon(info.p)}</span>
      ${flag ? `<span class="mod-flag${have == null ? ' miss' : ''}">${flag}</span>` : ''}
      <div class="mc-body">
        <div class="mod-name">${esc(name)}</div>
        ${full ? `<div class="mc-text">${modLines(info, rank).map(esc).join('<br>')}</div>` : ''}
      </div>
      </div>
      ${full ? `<div class="mc-type">${esc(info.t)}${info.c && !['WARFRAME', 'AURA'].includes(info.c) && info.t === 'Warframe' ? ` · ${esc(info.c)}` : ''}</div>` : ''}
    </div>
    ${pips(have, target ?? 0, info.max)}
  </div>`;
}

// Hover zoom, like the game's mod screen: resting the mouse on a mod card shows it large and full
// (with its text even when cards are compact) over it, with rarity, polarity, your copy and the market
// price under it. Mouse only: touch screens have no hover, and it hides while dragging.
const zoomEl = document.createElement('div');
zoomEl.id = 'mod-zoom';
zoomEl.className = 'cards-full';
zoomEl.hidden = true;
document.body.append(zoomEl);
let zoomFor = null;
let zoomTimer = null;
const canHover = matchMedia('(hover: hover) and (pointer: fine)');
// An arcane zooms the same way: large on its base, its text at your rank (max when you have none),
// your copies and the market price.
function showArcZoom(fig) {
  const name = fig.dataset.arc;
  const info = MODS?.arcanes[name];
  if (!info) return;
  const have = arcRank(name);
  const rank = have ?? info.max;
  const p = ARCPRICES?.[name];
  const price = (e) => (e ? e.sell ?? e.sellMed : null);
  const market = p ? [price(p.r0) != null && `${fmtP(price(p.r0))} unranked`, price(p.top) != null && `${fmtP(price(p.top))} maxed`].filter(Boolean).join(' · ') : '';
  const text = info.s?.[rank] ?? info.s?.at(-1) ?? '';
  zoomEl.innerHTML = `<div class="arc-zoom">
      ${arcFig(info, 'arc-big')}
      <b class="az-name">${esc(name)}</b>
      ${diamonds(rank, 0, info.max)}
      <div class="az-text">${esc(text).replace(/\n/g, '<br>')}</div>
      <div class="az-rank small muted">at rank ${rank}</div>
    </div>
    <div class="zoom-info">
      <div>${RARITY_NAME[info.r] ?? ''} ${esc(info.t)} arcane · max R${info.max}</div>
      <div>${have == null ? '<span class="miss">Not in your arcanes</span>' : `Your copy R${have}${spareText('arc', name)}`}</div>
      ${market ? `<div>Market: ${market}</div>` : ''}
    </div>`;
  placeZoom(fig);
}
function placeZoom(card) {
  zoomEl.hidden = false;
  const r = card.getBoundingClientRect();
  const w = zoomEl.offsetWidth;
  const h = zoomEl.offsetHeight;
  // Centered over the card, as the game expands a mod in place, kept inside the window.
  const left = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), innerWidth - w - 8);
  const top = Math.min(Math.max(8, r.top + r.height / 2 - h / 2), innerHeight - h - 8);
  zoomEl.style.left = `${left}px`;
  zoomEl.style.top = `${top}px`;
}
function showZoom(card) {
  if (card.dataset.arc) return showArcZoom(card);
  const name = card.dataset.mod;
  const info = MODS?.mods[name];
  if (!info) return;
  const num = (v) => (v === '' || v == null ? null : Number(v));
  const target = num(card.dataset.target);
  const have = modRank(name);
  const p = MODPRICES[name];
  const price = (e) => (e ? e.sell ?? e.sellMed : null);
  const market = p ? [price(p.r0) != null && `${fmtP(price(p.r0))} unranked`, p.max && price(p.top) != null && `${fmtP(price(p.top))} maxed`].filter(Boolean).join(' · ') : '';
  zoomEl.innerHTML = `${modCard(name, { have, target, cost: num(card.dataset.cost), pol: card.dataset.pol || null, full: true })}
    <div class="zoom-info">
      <div>${RARITY_NAME[info.r]} ${esc(info.t)} mod · ${polLabel(info.p)} · max R${info.max}</div>
      <div>${have == null ? '<span class="miss">Not in your mods</span>' : `Your copy R${have}${spareText('mod', name)}`}${target != null && target !== have ? ` · shown at R${target}` : ''}</div>
      ${market ? `<div>Market: ${market}</div>` : ''}
    </div>`;
  placeZoom(card);
}
function hideZoom() {
  clearTimeout(zoomTimer);
  zoomFor = null;
  zoomEl.hidden = true;
}
view.addEventListener('mouseover', (e) => {
  if (!canHover.matches) return;
  const card = e.target.closest?.('.mod-card[data-mod], .arc-fig[data-arc]');
  if (card === zoomFor) return;
  hideZoom();
  if (!card) return;
  zoomFor = card;
  zoomTimer = setTimeout(() => card.isConnected && showZoom(card), 180);
});
view.addEventListener('mouseleave', hideZoom);
for (const ev of ['dragstart', 'mousedown', 'wheel']) view.addEventListener(ev, hideZoom, { passive: true });
addEventListener('scroll', hideZoom, { passive: true });

function slotHtml(b, key) {
  const m = modAt(b, key);
  const pol = polAt(b, key);
  const sel = selected(b) === key ? ' sel' : '';
  if (!m)
    return `<button type="button" class="slot empty${sel}" data-action="build-select" data-key="${key}" data-slot-drop="${key}" aria-label="${esc(slotName(b, key))}, empty">
      ${pol ? `<span class="slot-pol">${polIcon(pol)}</span>` : ''}<span class="slot-label">${esc(slotName(b, key))}</span><span class="plus">+</span>
    </button>`;
  return modCard(m.name, {
    have: modRank(m.name),
    target: m.rank,
    cost: modCost(b, m),
    pol,
    cls: ` slot${sel}`,
    attrs: `draggable="true" role="button" tabindex="0" data-action="build-select" data-key="${key}" data-slot-drop="${key}"`,
  }).replace('<div class="mc-frame', `<button type="button" class="mod-x" data-action="build-mod-remove" data-name="${esc(m.name)}" title="Take ${esc(m.name)} out" aria-label="Take ${esc(m.name)} out">✕</button><div class="mc-frame`);
}

// The panel under the grid for the slot you clicked: polarity, and the mod in it.
// Clickable ranks 0..max (and "None" for a mod you do not own), like the pips under a mod card.
// Each button carries a value, so the click goes through the same handler a number input used.
function rankPicker(value, max, change, name, none = false) {
  const cell = (v, label, on, cur) => `<button type="button" class="rk${on ? ' on' : ''}${cur ? ' cur' : ''}" data-action="pick" data-pick="${change}" data-name="${esc(name)}" value="${v}" aria-pressed="${cur}">${label}</button>`;
  return `<div class="rank-pick" role="group">${none ? cell('', 'None', false, value == null) : ''}${Array.from({ length: max + 1 }, (_, i) => cell(i, i, value != null && i <= value, value === i)).join('')}</div>`;
}
// The slot's polarity as its symbols. Same handler as the old select.
function polPicker(key, pol, modPol) {
  return `<div class="pol-pick" role="group">${['', ...POLARITIES]
    .map((p) => `<button type="button" class="pp${p === pol ? ' cur' : ''}${p && p === modPol ? ' mod' : ''}" data-action="pick" data-pick="build-slot-pol" data-key="${key}" value="${p}" title="${polLabel(p)}${p && p === modPol ? ' (the mod\'s own polarity)' : ''}" aria-pressed="${p === pol}">${p ? polIcon(p) : '<span class="pp-none">None</span>'}</button>`)
    .join('')}</div>`;
}
ACTIONS.pick = (el) => CHANGES[el.dataset.pick]?.(el);
ACTIONS['build-deselect'] = () => {
  ui.buildSel = null;
  render();
};

// The panel under the grid for the slot you clicked: the mod in it (ranks, where to find it), the
// slot's polarity, and moving or removing it.
function slotEditor(b) {
  const key = selected(b);
  if (!key) return '<div class="small muted" style="margin-top:6px">Click a slot to edit it or set its polarity, double click a mod to take it out. Drag a mod onto another slot to move or swap it.</div>';
  const m = modAt(b, key);
  const pol = polAt(b, key);
  const close = `<button type="button" class="small ghost" data-action="build-deselect" title="Close" aria-label="Close">✕</button>`;
  const field = (label, aside, body) => `<div class="me-field"><div class="me-label">${label}${aside ? `<span>${aside}</span>` : ''}</div>${body}</div>`;
  if (!m) {
    const cat = buildCat(b);
    return `<div class="slot-editor">
      <div class="me-head"><div class="grow"><b>${esc(slotName(b, key))}</b> <span class="muted small">empty</span></div>${close}</div>
      <div class="me-grid">
        ${field('Put a mod here', 'or double click one in the list below', `<form class="row" data-form="build-add">
          <input type="hidden" name="key" value="${key}">
          <input class="grow" name="name" data-list="dl-build-${cat}" placeholder="Mod name" autocomplete="off" data-focus="build-slot-add:${esc(b.id)}" required>
          <button class="primary small">Put here</button></form>`)}
        ${field('Slot polarity', 'plan a Forma', polPicker(key, pol, '') + polOthers(b, key))}
      </div>
    </div>`;
  }
  const info = MODS.mods[m.name];
  const have = modRank(m.name);
  const left = modEndoLeft(m.name, m.rank);
  const how = slotMatch(info.p, pol);
  const top = key === 'top';
  const targets = ['top', 'x', 'n0', 'n1', 'n2', 'n3', 'n4', 'n5', 'n6', 'n7'].filter((k) => k === key || (fitsSlot(b, m.name, k) && (!modAt(b, k) || fitsSlot(b, modAt(b, k).name, key))));
  return `<div class="slot-editor">
    <div class="me-head">
      ${artImg(info.i, 'me-thumb')}
      <div class="grow">
        <div class="me-title"><b>${esc(m.name)}</b><span class="badge rar-${info.r}">${RARITY_NAME[info.r]}</span>${have == null ? '<span class="badge miss-b">Not owned</span>' : ''}</div>
        <div class="small muted">${esc(info.t)} mod · ${polIcon(info.p)} ${polLabel(info.p)} · max rank ${info.max} · ${esc(slotName(b, key))}${info.w ? ` · <a href="${esc(info.w)}" target="_blank" rel="noopener">Wiki ↗</a>` : ''}</div>
      </div>
      <button class="small danger" data-action="build-mod-remove" data-name="${esc(m.name)}">Remove</button>
      ${close}
    </div>
    ${have == null ? `<div class="me-find small"><b>Where to find it</b> ${whereFrom({ ...info, w: null })}</div>` : ''}
    <div class="me-grid">
      ${field('Your copy', 'shared by every build', rankPicker(have, info.max, 'mod-have', m.name, true))}
      ${field('Rank for this build', left ? `${fmtNum(left)} Endo to go` : have == null ? '' : '<b class="ok">Ranked</b>', rankPicker(m.rank, info.max, 'build-mod-rank', m.name))}
      ${field('Slot polarity <span class="me-hint" title="Pick the symbol this slot has, or will have once you Forma it. A matching mod costs half its drain, a different symbol costs more, and the Forma count above follows your picks.">plan a Forma ⓘ</span>', how === 'match' ? `<b class="ok">Matches, ${top ? 'double capacity' : 'half drain'}</b>` : how === 'mismatch' ? `<b class="miss">Mismatch, ${top ? 'less capacity' : 'more drain'}</b>` : 'No polarity bonus', polPicker(key, pol, info.p) + polOthers(b, key))}
      ${targets.length > 1 ? field('Move to', 'or drag it', `<select data-change="build-mod-move" data-name="${esc(m.name)}">${targets.map((k) => `<option value="${k}"${k === key ? ' selected' : ''}>${esc(slotName(b, k))}</option>`).join('')}</select>`) : ''}
    </div>
  </div>`;
}

// Diamonds like the game's: filled up to your copy's rank, outlined up to the target.
const diamonds = (have, target, max) =>
  `<span class="diamonds">${Array.from({ length: max }, (_, i) => `<i class="${i < have ? 'have' : i < target ? 'want' : ''}"></i>`).join('')}</span>`;

function arcaneSlot(b, i) {
  const a = b.arcanes[i];
  const key = `a${i}`;
  const sel = selected(b) === key ? ' sel' : '';
  if (!a)
    return `<button type="button" class="arc-slot empty${sel}" data-action="build-select" data-key="${key}" data-slot-drop="${key}" aria-label="Arcane slot ${i + 1}, empty">
      <span class="plus">+</span><span class="slot-label">Arcane</span></button>`;
  const info = MODS.arcanes[a.name];
  const got = arcRank(a.name);
  return `<button type="button" class="arc-slot${got == null ? ' missing' : ''}${sel}" data-action="build-select" data-key="${key}" data-slot-drop="${key}" title="${esc(`${a.name}: ${got == null ? 'not owned' : `yours is R${got}`}, this build wants R${a.rank}`)}">
    ${arcFig(info)}
    <span class="arc-name">${esc(a.name)}</span>
    ${diamonds(got ?? -1, a.rank, info.max)}
    ${got == null ? '<span class="mod-flag miss">Find</span>' : got < a.rank ? `<span class="mod-flag">R${got}→${a.rank}</span>` : ''}
  </button>`;
}

// The panel for a clicked arcane slot: your copy's rank, the build's rank, where it drops.
function arcaneEditor(b, i) {
  const a = b.arcanes[i];
  const cat = buildCat(b);
  const close = `<button type="button" class="small ghost" data-action="build-deselect" title="Close" aria-label="Close">✕</button>`;
  const field = (label, aside, body) => `<div class="me-field"><div class="me-label">${label}${aside ? `<span>${aside}</span>` : ''}</div>${body}</div>`;
  if (!a)
    return `<div class="slot-editor">
      <div class="me-head"><div class="grow"><b>Arcane slot ${i + 1}</b> <span class="muted small">empty</span></div>${close}</div>
      <div class="me-grid">${field('Put an arcane here', 'or double click one in the list below', `<form class="row" data-form="build-add">
        <input class="grow" name="name" data-list="dl-build-${cat}" placeholder="e.g. ${cat === 'Warframe' ? 'Arcane Energize' : 'Primary Merciless'}" autocomplete="off" data-focus="build-arc-add:${esc(b.id)}" required>
        <button class="primary small">Put here</button></form>`)}</div>
    </div>`;
  const info = MODS.arcanes[a.name];
  const got = arcRank(a.name);
  const have = got != null;
  return `<div class="slot-editor">
    <div class="me-head">
      ${arcFig(info, 'arc-sm')}
      <div class="grow">
        <div class="me-title"><b>${esc(a.name)}</b>${have ? '' : '<span class="badge miss-b">Not owned</span>'}</div>
        <div class="small muted">${esc(info.t)} arcane · max rank ${info.max}${info.w ? ` · <a href="${esc(info.w)}" target="_blank" rel="noopener">Wiki ↗</a>` : ''}</div>
      </div>
      <button class="small danger" data-action="build-arc-remove" data-name="${esc(a.name)}">Remove</button>
      ${close}
    </div>
    ${!have ? `<div class="me-find small"><b>Where to find it</b> ${whereFrom({ ...info, w: null })}</div>` : ''}
    <div class="me-grid">
      ${field('Your copy', `shared by every build · ${got != null && got >= a.rank ? '<b class="ok">enough for this build</b>' : `${fmtNum(arcaneCopies(a.rank) - (got == null ? 0 : arcaneCopies(got)))} more copies to fuse`}`, rankPicker(got, info.max, 'arc-rank-set', a.name, true))}
      ${field('Rank for this build', `${fmtNum(arcaneCopies(a.rank))} copies fused`, rankPicker(a.rank, info.max, 'build-arc-rank', a.name))}
    </div>
  </div>`;
}

// The strip under the slots, like the game's mod collection: mods that fit this item and are not
// in the build yet, yours by default or every one to plan with. Drag one onto a slot, or click it
// to fill the selected slot (else the first free one). A mod dragged back here leaves the build.
const COLL_SORTS = { rank: 'Rank', name: 'Name', drain: 'Drain' };
// Words a mod's text uses for each stat, for mods whose effect the data does not spell out as a number.
const STAT_WORDS = {
  hp: /\bhealth\b/i, sh: /\bshield/i, ar: /\barmor\b/i, en: /\benergy\b/i, spd: /sprint|movement speed/i,
  dur: /duration/i, eff: /efficiency/i, rng: /\brange\b/i, str: /strength/i,
  dmg: /^[+-]?\d+(\.\d+)?% (base )?damage\b/i, cc: /critical chance/i, cm: /critical (damage|multiplier)/i, sc: /status chance/i,
  ms: /multishot/i, fr: /fire rate|attack speed/i, mag: /magazine/i, rl: /reload/i,
};
// The stats the strip can filter on, per item kind, in the stats panel's order.
function statChoices(b) {
  const it = MODS.items[b.item];
  if (it.c === 'Warframe')
    return [['hp', 'Health'], ['sh', 'Shield'], ['ar', 'Armor'], ['en', 'Energy'], ['spd', 'Sprint Speed'], ['dur', 'Duration'], ['eff', 'Efficiency'], ['rng', 'Range'], ['str', 'Strength']];
  return [
    ['dmg', 'Damage'],
    ...DAMAGE_TYPES.filter((t) => !['void', 'tau', 'true'].includes(t)).map((t) => [t, capWord(t)]),
    ['cc', 'Critical chance'], ['cm', 'Critical multiplier'], ['sc', 'Status chance'], ['ms', 'Multishot'],
    ['fr', it.c === 'Melee' ? 'Attack speed' : 'Fire rate'],
    ...(it.s?.mag ? [['mag', 'Magazine'], ['rl', 'Reload']] : []),
  ];
}
// Does a mod change this stat? Combined elements (Corrosive...) count the two elements that make them.
function modHasStat(n, key) {
  const info = MODS.mods[n];
  const parts = Object.entries(COMBINED).find(([, v]) => v === key)?.[0].split('+') ?? [key];
  if ((info.e ?? []).some((e) => parts.includes(e[0]))) return true;
  const words = STAT_WORDS[key] ?? new RegExp(`\\b(${parts.join('|')})\\b`, 'i');
  return (info.s ?? []).some((l) => words.test(l));
}
// Suggestions under every search field while it has focus (Danilo, 2026-12-06): up to 8 names from
// what that field searches that match what you typed, those starting with it first. Drawn by the site, since
// the list redraws as you type and the browser's own popup would close each time.
function searchSuggest(input, names, q) {
  const t = norm(q ?? '');
  const hits = t.length < 2 ? [] : [...new Set(names)].filter((n) => n && norm(n).includes(t) && norm(n) !== t).sort((a, b) => norm(b).startsWith(t) - norm(a).startsWith(t) || a.localeCompare(b)).slice(0, 8);
  return `<div class="sugg-wrap grow">${input}${hits.length ? `<div class="sugg" role="listbox">${hits.map((n) => `<button type="button" class="sugg-item" data-action="sugg-pick" data-name="${esc(n)}" role="option">${esc(n)}</button>`).join('')}</div>` : ''}</div>`;
}
// Arrow keys move from the field into the suggestions and between them, Enter picks one.
view.addEventListener('keydown', (e) => {
  const wrap = e.target.closest?.('.sugg-wrap');
  if (!wrap || !['ArrowDown', 'ArrowUp'].includes(e.key)) return;
  const items = [...wrap.querySelectorAll('.sugg-item')];
  if (!items.length) return;
  e.preventDefault();
  const at = items.indexOf(e.target);
  if (at < 0) return e.key === 'ArrowDown' && items[0].focus();
  const next = at + (e.key === 'ArrowDown' ? 1 : -1);
  (next < 0 ? wrap.querySelector('input') : items[Math.min(next, items.length - 1)]).focus();
});
ACTIONS['sugg-pick'] = (el) => {
  const input = el.closest('.sugg-wrap').querySelector('input');
  input.value = el.dataset.name;
  INPUTS[input.dataset.input]?.(input);
};
function modStrip(b) {
  const f = ((ui.coll ??= {})[b.id] ??= { q: '', sort: 'rank', all: false });
  // The selected slot narrows the list: the exilus shows only exilus mods, the aura or stance slot
  // only those, and an arcane slot turns the list into arcanes (Danilo, 2026-12-05).
  const sel = selected(b);
  if (sel?.[0] === 'a') return arcaneStrip(b, f);
  const q = norm(f.q);
  const used = new Set(b.mods.map((m) => m.name));
  const names = Object.keys(f.all ? MODS.mods : state.mods)
    .filter((n) => MODS.mods[n] && !used.has(n) && !modMisfit(b, n) && (!sel || fitsSlot(b, n, sel)) && matches('mod', n, q) && (!f.stat || modHasStat(n, f.stat)));
  const drain = (n) => Math.abs(MODS.mods[n].dr) + MODS.mods[n].max;
  const by = {
    rank: (x, y) => (modRank(y) ?? -1) - (modRank(x) ?? -1) || x.localeCompare(y),
    name: (x, y) => x.localeCompare(y),
    drain: (x, y) => drain(y) - drain(x) || x.localeCompare(y),
  }[f.sort];
  names.sort(by);
  const LIMIT = 80;
  const shown = names.slice(0, LIMIT);
  const id = esc(b.id);
  return `<div class="mod-strip ${cardsCls()}" data-slot-drop="coll">
    <div class="toolbar strip-bar">
      ${searchSuggest(`<input type="search" class="grow" placeholder="Search" value="${esc(f.q)}" data-input="coll-q" data-focus="coll-q:${id}" aria-label="Search mods for this build" autocomplete="off">`, [...names, ...STAT_TERMS], f.q)}
      ${sel && sel[0] !== 'n' ? `<button type="button" class="small primary" data-action="build-deselect" title="Show mods for every slot">${esc(slotName(b, sel))} only ✕</button>` : ''}
      <div class="seg">${[[false, 'My mods'], [true, 'All mods']]
        .map(([v, l]) => `<button type="button" class="small${f.all === v ? ' primary' : ''}" data-action="coll-all" data-all="${v ? 1 : ''}">${l}</button>`)
        .join('')}</div>
      <label class="field">Stat<select data-change="coll-stat" aria-label="Show only mods that change this stat">${[['', 'Any'], ...statChoices(b)].map(([v, l]) => `<option value="${v}"${(f.stat ?? '') === v ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
      <label class="field">Sort<select data-change="coll-sort">${Object.entries(COLL_SORTS).map(([v, l]) => `<option value="${v}"${f.sort === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
      ${cardsSwitch()}
    </div>
    ${
      shown.length
        ? `<div class="strip">${shown
            .map((n) => modCard(n, { have: modRank(n), target: null, cls: ui.collPick?.id === b.id && ui.collPick.name === n ? ' picked' : '', attrs: `draggable="true" role="button" tabindex="0" data-action="coll-put" data-add="${esc(n)}"` }))
            .join('')}</div>`
        : `<div class="empty small">${q || f.stat ? 'No mod matches.' : f.all ? 'Every mod that fits is already in the build.' : 'None of your mods fit here yet. Switch to All mods to plan with ones you do not have.'}</div>`
    }
    <div class="small muted">${names.length > LIMIT ? `${LIMIT} of ${names.length} shown, search to narrow. ` : ''}Drag a mod onto a slot, or double click it to fill the selected slot (else the first free one). Double click a slotted mod, use its ✕ or drag it down here to take it out. Pick a Stat, or click one on the left, to see only the mods that change it.</div>
  </div>`;
}

// The list when an arcane slot is selected: the arcanes this item takes, not in the build yet. Double
// click one (or Enter) to put it in, or drag it onto an arcane slot.
function arcaneStrip(b, f) {
  const cat = buildCat(b);
  const q = norm(f.q);
  const used = new Set(b.arcanes.map((a) => a.name));
  const names = Object.keys(MODS.arcanes)
    .filter((n) => ARCANE_TYPES[cat].includes(MODS.arcanes[n].t) && !used.has(n) && matches('arc', n, q))
    .sort((x, y) => x.localeCompare(y));
  const id = esc(b.id);
  return `<div class="mod-strip" data-slot-drop="coll">
    <div class="toolbar strip-bar">
      ${searchSuggest(`<input type="search" class="grow" placeholder="Search arcanes" value="${esc(f.q)}" data-input="coll-q" data-focus="coll-q:${id}" aria-label="Search arcanes for this build" autocomplete="off">`, names, f.q)}
      <button type="button" class="small primary" data-action="build-deselect" title="Back to mods">Arcanes only ✕</button>
    </div>
    ${
      names.length
        ? `<div class="strip arc-strip">${names
            .map((n) => `<div class="arc-card${ui.collPick?.id === b.id && ui.collPick.name === n ? ' picked' : ''}" draggable="true" role="button" tabindex="0" data-action="coll-arc" data-arc="${esc(n)}" title="${esc(`${n}: ${MODS.arcanes[n].t} arcane, max rank ${MODS.arcanes[n].max}`)}">
                ${arcFig(MODS.arcanes[n])}<span class="arc-name">${esc(n)}</span></div>`)
            .join('')}</div>`
        : `<div class="empty small">${q ? 'No arcane matches.' : 'Every arcane that fits is already in the build.'}</div>`
    }
    <div class="small muted">Double click an arcane, or drag it onto an arcane slot, to put it in. Close this to see mods again.</div>
  </div>`;
}
function putArcane(b, name) {
  checkpoint();
  const err = addToBuild(b, { kind: 'arcane', name });
  if (err) {
    toast(err);
    return render();
  }
  ui.buildSel = { id: b.id, key: `a${b.arcanes.length - 1}` };
  buildSave(`Added ${name}`, true);
}
ACTIONS['coll-arc'] = (el, e) => {
  const b = buildOf(el);
  if (e?.detail !== 0 && !isDouble(`arc:${b.id}:${el.dataset.arc}`)) {
    ui.collPick = { id: b.id, name: el.dataset.arc };
    return render();
  }
  ui.collPick = null;
  putArcane(b, el.dataset.arc);
};

// The upgrade screen as the game lays it out: capacity and stats on the left, aura (or stance) and
// exilus over the middle of the eight slots, arcanes on the right.
function modGrid(b) {
  const it = MODS.items[b.item];
  const slots = SLOTS[it.c];
  const cap = buildCapacity(b);
  const left = cap.total - cap.used;
  const key = selected(b);
  return `${polConflictBar(b)}<div class="upgrade ${cardsCls()}">
    <div class="up-left">
      <div class="cap-head" title="Capacity left at the target ranks, of rank ${it.cap}${b.potato ? ` doubled by the ${esc(slots.potato)}` : ''}${cap.bonus ? `, ${cap.bonus > 0 ? '+' : ''}${cap.bonus} from the ${it.c === 'Melee' ? 'stance' : 'aura'}` : ''}">
        <span>Capacity</span><b class="${left < 0 ? 'miss' : ''}">${left}/${cap.total}</b>
      </div>
      <div class="cap-bar${left < 0 ? ' over' : ''}"><span style="width:${Math.min(100, Math.max(0, (cap.used / Math.max(1, cap.total)) * 100)).toFixed(1)}%"></span></div>
      ${statsPanel(b)}
    </div>
    <div class="up-mid">
      <div class="slot-top">
        <span></span>
        ${slots.aura || slots.stance ? slotHtml(b, 'top') : '<span></span>'}
        ${slots.exilus ? slotHtml(b, 'x') : '<span></span>'}
        <span></span>
      </div>
      <div class="slot-grid">${[0, 1, 2, 3, 4, 5, 6, 7].map((i) => slotHtml(b, `n${i}`)).join('')}</div>
      ${left < 0 ? `<div class="small miss">${-left} over capacity: polarize more slots${b.potato ? '' : ` or plan an ${esc(slots.potato)}`}.</div>` : ''}
    </div>
    <div class="up-right">${Array.from({ length: slots.arcanes }, (_, i) => arcaneSlot(b, i)).join('')}</div>
  </div>
  ${key?.[0] === 'a' ? arcaneEditor(b, Number(key.slice(1))) : slotEditor(b)}
  ${modStrip(b)}`;
}

function buildCard(b) {
  const it = MODS.items[b.item];
  const cat = it.c;
  const slots = SLOTS[cat];
  const prog = buildProgress(b);
  const forma = formaNeeded(b);
  const endo = sum(b.mods.map((m) => modEndoLeft(m.name, m.rank)));
  const innate = [it.a && `${cat === 'Melee' ? 'stance' : 'aura'} ${polLabel(it.a)}`, it.x && `exilus ${polLabel(it.x)}`, it.p.length && it.p.map(polLabel).join(', ')]
    .filter(Boolean)
    .join(' · ');
  return `
    <article class="card build" data-build="${esc(b.id)}">
      <header>

        <div class="grow">
          <h3>${esc(buildLabel(b))}</h3>
          <div class="row small muted">${b.name !== b.item ? `${esc(b.item)} · ` : ''}${esc(it.t)} · comes with ${innate ? esc(innate) : 'no polarities'}</div>
        </div>
        <button class="small" data-action="build-toggle" title="Fold this build back to its short card">Close ▴</button>
      </header>
      <div class="row" style="margin-top:10px">
        <input class="grow" value="${esc(b.name)}" placeholder="Build name, e.g. Invisible Loki" required data-change="build-name" data-focus="build-name:${esc(b.id)}" aria-label="Build name">
        <input class="grow" type="url" value="${esc(b.link)}" placeholder="Planner link, e.g. Overframe (optional)" data-change="build-link" data-focus="build-link:${esc(b.id)}" aria-label="Planner link">
        ${b.link ? `<a href="${esc(b.link)}" target="_blank" rel="noopener">Open plan ↗</a>` : ''}
      </div>
      <div style="margin-top:10px">${bar(prog.done, prog.total)}</div>
      <div class="small muted" style="margin-top:4px">${prog.total ? `${Math.round((prog.done / prog.total) * 100)}% done` : 'Add mods and arcanes below'}${endo ? ` · ${fmtNum(endo)} Endo to rank` : ''}</div>

      <h4>Mods</h4>
      ${modGrid(b)}

      ${slots.shards ? shardRow(b, slots.shards) : ''}

      ${finishPanel(b, slots, forma)}
      <div class="row build-foot">
        <span class="spacer"></span>
        <button class="small danger" data-action="build-remove" title="Delete this build for good (your mods stay in your collection)">Delete build</button>
      </div>
    </article>`;
}

// The mod card style switch, in the toolbar of the cards it changes (Danilo, 2026-12-06): the Mods tab's
// filters and each open build's mod list. Full shows the mod's text, Compact only art and name.
const cardsSwitch = () =>
  `<div class="seg" role="group" aria-label="Mod cards">${[['full', 'Full cards', 'Cards with the mod\'s text, like the game\'s expanded view'], ['compact', 'Compact', 'Short cards with art and name, like the game\'s collapsed view']]
    .map(([v, l, t]) => `<button type="button" class="small${(state.settings.cards ?? 'full') === v ? ' primary' : ''}" data-action="cards-style" data-style="${v}" title="${t}">${l}</button>`)
    .join('')}</div>`;
ACTIONS['cards-style'] = (el) => {
  if (el.dataset.style === 'compact') state.settings.cards = 'compact';
  else delete state.settings.cards;
  buildSave();
};

// Filter A, Danilo's pick on 2026-12-06: the main category as tabs with counts over the list, like
// the game's category tabs, and one bar under them: search, the yes or no filters as chips, Sort.
// They call the tab's own CHANGES handler with what a select or checkbox would have sent.
function catTabs(change, key, cur, entries, total) {
  return `<div class="cat-tabs" role="tablist">${[['', 'All', total], ...entries]
    .map(([v, l, n]) => `<button type="button" role="tab" aria-selected="${cur === v}" class="${cur === v ? 'on' : ''}" data-action="cat-pick" data-change="${change}" data-key="${key}" data-value="${esc(v)}">${esc(l)}<b>${n}</b></button>`)
    .join('')}</div>`;
}
ACTIONS['cat-pick'] = (el) => CHANGES[el.dataset.change]({ dataset: { key: el.dataset.key }, value: el.dataset.value, type: 'select-one' });
const chipToggle = (change, key, on, label, title = '') =>
  `<button type="button" class="chip-t${on ? ' on' : ''}" aria-pressed="${!!on}" data-action="chip-toggle" data-change="${change}" data-key="${key}" data-on="${on ? 1 : ''}"${title ? ` title="${esc(title)}"` : ''}>${esc(label)}</button>`;
ACTIONS['chip-toggle'] = (el) => CHANGES[el.dataset.change]({ dataset: { key: el.dataset.key }, type: 'checkbox', checked: !el.dataset.on });
const sortField = (change, key, cur, opts) =>
  `<label class="field">Sort<select data-change="${change}" data-key="${key}">${opts.map(([v, l]) => `<option value="${esc(v)}"${cur === v ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
// Counts per category for the tabs, from the list as filtered by everything but the category.
const countBy = (list, keyOf) => list.reduce((m, x) => m.set(keyOf(x), (m.get(keyOf(x)) ?? 0) + 1), new Map());
const hasSpares = (kind, n) => Object.keys(sparesOf(kind, n)).length > 0;
// Sort orders shared by the Mods and Arcanes collections.
const RARITY_ORDER = { L: 0, R: 1, U: 2, C: 3 };
function collSort(kind, f) {
  const info = (n) => (kind === 'arc' ? MODS.arcanes : MODS.mods)[n];
  const rank = (n) => (kind === 'arc' ? arcRank(n) : modRank(n)) ?? null;
  const owned = (a, b) => (rank(a) == null) - (rank(b) == null);
  const by = {
    name: (a, b) => owned(a, b) || a.localeCompare(b),
    rank: (a, b) => owned(a, b) || (rank(b) ?? -1) - (rank(a) ?? -1) || a.localeCompare(b),
    rarity: (a, b) => owned(a, b) || (RARITY_ORDER[info(a)?.r] ?? 9) - (RARITY_ORDER[info(b)?.r] ?? 9) || a.localeCompare(b),
    drain: (a, b) => owned(a, b) || (info(b)?.dr ?? 0) - (info(a)?.dr ?? 0) || a.localeCompare(b),
  };
  return by[f.sort] ?? by.name;
}

const MOD_GROUPS = ['Warframe', 'Primary', 'Shotgun', 'Secondary', 'Melee', 'Stance'];
// Every mod you own, and the ones your builds still need, as cards.
function modsCollection() {
  const f = (ui.mods ??= { q: '', type: '', need: false, sort: 'name' });
  const need = buildNeeds().mods;
  const q = norm(f.q);
  const pool = [...new Set([...Object.keys(state.mods), ...need.keys()])]
    .filter((n) => MODS.mods[n])
    .filter((n) => matches('mod', n, q) && (!f.need || need.has(n)) && (!f.notmax || (modRank(n) != null && modRank(n) < MODS.mods[n].max)) && (!f.spares || hasSpares('mod', n)));
  const counts = countBy(pool, (n) => MODS.mods[n].t);
  const tabs = [...counts.keys()].sort((x, y) => (MOD_GROUPS.indexOf(x) + 1 || 99) - (MOD_GROUPS.indexOf(y) + 1 || 99) || x.localeCompare(y)).map((t) => [t, t, counts.get(t)]);
  const names = pool.filter((n) => !f.type || MODS.mods[n].t === f.type).sort(collSort('mod', f));
  const opt = (v, l, cur) => `<option value="${esc(v)}"${cur === v ? ' selected' : ''}>${esc(l)}</option>`;
  const pg = page('mods', names, f);
  const owned = Object.keys(state.mods).length;
  return `
    ${head('Mods', 'The mods you own and their rank, shared by every build. Mods your builds need but you do not have yet show greyed out. Set a rank on a card, or add mods below.')}
    <form class="toolbar" data-form="mods-add">
      <input class="grow" name="name" data-list="dl-all-mods" placeholder="Add a mod you own, e.g. Serration R10" autocomplete="off" data-focus="mods-add" required>
      <button class="primary">Add</button>
    </form>
    <p class="small muted" style="margin:-4px 0 14px">Have a whole list? <a href="#data" data-action="bulk-goto" data-mode="mods">Paste it in Data</a>.</p>
    ${catTabs('mods-filter', 'type', f.type ?? '', tabs, pool.length)}
    <div class="toolbar">
      ${searchSuggest(`<input class="grow" type="search" placeholder="Search name or effect, e.g. duration" value="${esc(f.q)}" data-input="mods-q" data-focus="mods-q" autocomplete="off">`, [...names, ...STAT_TERMS], f.q)}
      ${chipToggle('mods-filter', 'need', f.need, 'Used by my builds')}
      ${chipToggle('mods-filter', 'notmax', f.notmax, 'Not maxed')}
      ${chipToggle('mods-filter', 'spares', f.spares, 'Has spares')}
      ${sortField('mods-filter', 'sort', f.sort ?? 'name', [['name', 'Name'], ['rank', 'Rank'], ['rarity', 'Rarity'], ['drain', 'Drain']])}
      ${cardsSwitch()}
      <span class="muted small tb-count">${owned} owned · ${names.length} shown</span>
    </div>
    ${
      names.length
        ? `<div class="mod-coll ${cardsCls()}">${pg.items
            .map((n) => {
              const info = MODS.mods[n];
              const uses = need.get(n);
              const stacks = stacksOf('mod', n);
              if (!stacks.length)
                return `<div class="coll-item">${modCard(n, { have: null, target: uses?.rank ?? null })}${stackCtl('mod', n, info, null)}</div>`;
              return stacks
                .map((st, k) => `<div class="coll-item">${modCard(n, { have: st.rank, target: k === 0 ? uses?.rank ?? null : null })}${stackCtl('mod', n, info, st, k === 0)}</div>`)
                .join('');
            })
            .join('')}</div>${pg.more}`
        : `<div class="empty">${owned ? 'No mod matches these filters.' : 'No mods yet. Add the ones you own above, or set their rank inside a build.'}</div>`
    }`;
}
INPUTS['mods-q'] = (el) => {
  ui.mods.q = el.value;
  render();
};
CHANGES['mods-filter'] = (el) => {
  ui.mods[el.dataset.key] = el.type === 'checkbox' ? el.checked : el.value;
  render();
};
// Add field: "Vitality", "Serration R10", "Vitality R3 x2". Adds copies to what you have: the
// highest rank is your copy, the rest are spares.
FORMS['mods-add'] = (form, fd) => {
  const m = parseModLine(String(fd.get('name') ?? ''));
  if (!m) return toast(`No mod called “${fd.get('name')}”`);
  addCopies('mod', m.name, Array(m.count).fill(m.rank));
  buildSave(`${m.name}: R${state.mods[m.name]}${spareText('mod', m.name)}`);
};
// One line of a pasted mod list: "Serration R10", "Vitality x3", "3x Redirection", "Stretch R5 x2".
function parseModLine(line) {
  let text = line.trim();
  let count = 1;
  let rank = 0;
  const c = text.match(/(?:^|\s)(?:x\s*(\d{1,3})|(\d{1,3})\s*x)(?=\s|$)/i);
  if (c) {
    count = Number(c[1] ?? c[2]);
    text = text.replace(c[0], ' ');
  }
  const r = text.match(/\b(?:r|rank)\s*(\d{1,2})\b/i);
  if (r) {
    rank = Number(r[1]);
    text = text.replace(r[0], ' ');
  }
  text = text.replace(/^[\s•*·\-–—.)]+/, '').replace(/[()[\]]/g, ' ');
  const part = resolveBuildPart(text);
  return part?.kind === 'mod' ? { name: part.name, rank: Math.min(rank, MODS.mods[part.name].max), count: Math.max(1, count) } : null;
}
// A pasted mod list: each listed mod is set, the highest rank is your copy, the others spares at
// their own ranks.
function applyModList(text) {
  const seen = new Map(); // name -> ranks of every copy listed
  const unmatched = [];
  for (const line of text.split('\n').filter((l) => l.trim())) {
    const m = parseModLine(line);
    if (!m) {
      unmatched.push(line.trim());
      continue;
    }
    seen.set(m.name, [...(seen.get(m.name) ?? []), ...Array(m.count).fill(m.rank)]);
  }
  const matched = [];
  for (const [name, ranks] of seen) {
    addCopies('mod', name, ranks, true);
    matched.push(`${name} → R${state.mods[name]}${spareText('mod', name)}`);
  }
  return { matched, unmatched };
}
// Spares by rank as words: " · spares 3×R0, 1×R5".
const spareText = (kind, name) => {
  const by = Object.entries(sparesOf(kind, name)).sort((a, b) => a[0] - b[0]);
  return by.length ? ` · spares ${by.map(([r, n]) => `${n}×R${r}`).join(', ')}` : '';
};
// Every copy you hold, grouped by rank, highest first: [{ rank, count }]. The first is your copy
// (the one builds use) with any spares at the same rank.
function stacksOf(kind, name) {
  const own = ownOf(kind)[name];
  const by = { ...sparesOf(kind, name) };
  if (own != null) by[own] = (by[own] ?? 0) + 1;
  return Object.entries(by).map(([r, n]) => ({ rank: Number(r), count: n })).filter((x) => x.count > 0).sort((a, b) => b.rank - a.rank);
}
// Set one rank's count and store the result: the highest rank becomes your copy, the rest spares.
function setStack(kind, name, rank, count) {
  const ranks = stacksOf(kind, name).flatMap((x) => Array(x.rank === rank ? 0 : x.count).fill(x.rank));
  ranks.push(...Array(Math.max(0, count)).fill(rank));
  if (!ranks.length) {
    delete ownOf(kind)[name];
    delete (kind === 'arc' ? state.arcSpares : state.modSpares)[name];
  } else addCopies(kind, name, ranks, true);
}
// One card per rank you hold, like the game's collection (Danilo's pick on 2026-12-06), each with a
// Rank stepper (it moves one copy, so a stack of several splits like in the game) and a Copies stepper
// with ✕. The top card is your copy. One you do not own gets I have it and where to find it.
function stackCtl(kind, n, info, st, top) {
  const nm = esc(n);
  if (!st)
    return `<div class="stack-tag">&nbsp;</div><div class="mod-ctl not-owned">
      <button class="small primary" data-action="own-got" data-kind="${kind}" data-name="${nm}">I have it</button>
      ${info.w ? `<a class="small" href="${esc(info.w)}" target="_blank" rel="noopener">Where to get it ↗</a>` : ''}
    </div>`;
  const a = (act, extra = '') => `data-action="${act}" data-kind="${kind}" data-name="${nm}" data-rank="${st.rank}"${extra}`;
  return `<div class="stack-tag${top ? ' own' : ''}">${top ? 'Your copy' : st.count > 1 ? 'Spares' : 'Spare'}</div>
  <div class="mod-ctl">
    <div class="stepper" title="Rank of ${st.count > 1 ? 'one of these copies' : 'this copy'}">
      <button class="st-btn" ${a('stack-rank', ' data-d="-1"')} ${st.rank > 0 ? '' : 'disabled'} aria-label="Rank down">−</button>
      <span class="st-val"><small>Rank</small><b>${st.rank}<span class="muted">/${info.max}</span></b></span>
      <button class="st-btn" ${a('stack-rank', ' data-d="1"')} ${st.rank < info.max ? '' : 'disabled'} aria-label="Rank up">+</button>
      ${st.rank < info.max ? `<button class="st-max" ${a('stack-max')} title="Max rank">Max</button>` : '<span class="st-max done" title="Max rank">✓</span>'}
    </div>
    <div class="stepper" title="Copies at this rank">
      <button class="st-btn" ${a('stack-step', ' data-d="-1"')} aria-label="One copy less">−</button>
      <span class="st-val"><small>Copies</small><input class="st-in" type="number" min="0" max="999" step="1" value="${st.count}" data-change="stack-set" data-kind="${kind}" data-name="${nm}" data-rank="${st.rank}" data-focus="stack:${kind}:${nm}:${st.rank}" aria-label="Copies of ${nm} at R${st.rank}"></span>
      <button class="st-btn" ${a('stack-step', ' data-d="1"')} aria-label="One copy more">+</button>
      <button class="st-x" ${a('stack-remove')} title="Remove these copies" aria-label="Remove ${nm} R${st.rank}">✕</button>
    </div>
  </div>`;
}
const ownOf = (kind) => (kind === 'arc' ? state.arcanes : state.mods);
const infoOf = (kind, n) => (kind === 'arc' ? MODS.arcanes : MODS.mods)[n];
const stackAt = (kind, name, rank) => stacksOf(kind, name).find((x) => x.rank === rank)?.count ?? 0;
// Move one copy from its rank to another (ranking it up or down).
function moveCopy(kind, name, from, to) {
  const at = stackAt(kind, name, from);
  if (!at || from === to) return;
  const toN = stackAt(kind, name, to);
  setStack(kind, name, from, at - 1);
  setStack(kind, name, to, toN + 1);
}
ACTIONS['stack-rank'] = (el) => {
  const { kind, name } = el.dataset;
  const from = Number(el.dataset.rank);
  const to = Math.max(0, Math.min(infoOf(kind, name).max, from + Number(el.dataset.d)));
  moveCopy(kind, name, from, to);
  buildSave(`${name}: a copy to R${to}`);
};
ACTIONS['stack-max'] = (el) => {
  const { kind, name } = el.dataset;
  const max = infoOf(kind, name).max;
  moveCopy(kind, name, Number(el.dataset.rank), max);
  buildSave(`${name}: a copy to max rank`);
};
ACTIONS['stack-step'] = (el) => {
  const { kind, name } = el.dataset;
  const r = Number(el.dataset.rank);
  const n = stackAt(kind, name, r) + Number(el.dataset.d);
  if (n <= 0 && stacksOf(kind, name).length === 1) return ACTIONS['stack-remove'](el);
  setStack(kind, name, r, n);
  buildSave(`${name} R${r}: ${Math.max(0, n)} cop${n === 1 ? 'y' : 'ies'}`);
};
CHANGES['stack-set'] = async (el) => {
  const { kind, name } = el.dataset;
  const r = Number(el.dataset.rank);
  const n = clampInt(el.value, 0, 999);
  if (!n && stacksOf(kind, name).length === 1) return ACTIONS['stack-remove'](el);
  setStack(kind, name, r, n);
  buildSave(`${name} R${r}: ${n} cop${n === 1 ? 'y' : 'ies'}`);
};
ACTIONS['stack-remove'] = async (el) => {
  const { kind, name } = el.dataset;
  const r = Number(el.dataset.rank);
  const n = stackAt(kind, name, r);
  const last = stacksOf(kind, name).length === 1;
  const what = kind === 'arc' ? 'arcanes' : 'mods';
  if (!(await ask(last ? `Remove ${name} from your ${what}?` : `Remove your ${n > 1 ? `${n} copies` : 'copy'} of ${name} at R${r}?`, { ok: 'Remove', danger: true }))) return render();
  checkpoint();
  setStack(kind, name, r, 0);
  buildSave(last ? `${name} removed from your ${what}` : `${name} R${r} removed`, true);
};
ACTIONS['own-got'] = (el) => {
  ownOf(el.dataset.kind)[el.dataset.name] = 0;
  buildSave(`${el.dataset.name}: rank 0`);
};

// ---- Arcanes -------------------------------------------------------------------
// Your arcane collection, like the mods since 2026-12-06: your copy at a rank, shared by every build,
// and spare copies per rank.
const arcaneNeeds = () => {
  const need = new Map(); // name -> { rank, builds } the highest rank any build wants
  for (const b of state.builds)
    for (const a of b.arcanes) {
      const e = need.get(a.name) ?? { rank: 0, builds: [] };
      e.rank = Math.max(e.rank, a.rank);
      e.builds.push(`${buildLabel(b)} R${a.rank}`);
      need.set(a.name, e);
    }
  return need;
};
const ARC_GROUPS = ['Warframe', 'Primary', 'Shotgun', 'Bow', 'Secondary', 'Melee', 'Operator', 'Amp', 'Kitgun', 'Zaw'];
function arcanesView() {
  const f = (ui.arcs ??= { q: '', type: '', need: false, sort: 'name' });
  const need = arcaneNeeds();
  const q = norm(f.q);
  const pool = [...new Set([...Object.keys(state.arcanes), ...need.keys()])]
    .filter((n) => MODS.arcanes[n])
    .filter((n) => matches('arc', n, q) && (!f.need || need.has(n)) && (!f.notmax || (arcRank(n) != null && arcRank(n) < MODS.arcanes[n].max)) && (!f.spares || hasSpares('arc', n)));
  const counts = countBy(pool, (n) => MODS.arcanes[n].t);
  const tabs = [...counts.keys()].sort((x, y) => (ARC_GROUPS.indexOf(x) + 1 || 99) - (ARC_GROUPS.indexOf(y) + 1 || 99) || x.localeCompare(y)).map((t) => [t, t, counts.get(t)]);
  const names = pool.filter((n) => !f.type || MODS.arcanes[n].t === f.type).sort(collSort('arc', f));
  const opt = (v, l, cur) => `<option value="${esc(v)}"${cur === v ? ' selected' : ''}>${esc(l)}</option>`;
  const pg = page('arcs', names, f);
  const owned = Object.keys(state.arcanes).length;
  return `
    ${head('Arcanes', 'The arcanes you own: your copy at its rank, shared by every build that uses it, and spare copies at their own ranks. Spares show up in the Market tab.')}
    <form class="toolbar" data-form="arcs-add">
      <input class="grow" name="name" data-list="dl-all-arcanes" placeholder="Add an arcane you own, e.g. Arcane Energize R5 or Arcane Grace R0 x3" autocomplete="off" data-focus="arcs-add" required>
      <button class="primary">Add</button>
    </form>
    <p class="small muted" style="margin:-4px 0 14px">Have a whole list? <a href="#data" data-action="bulk-goto" data-mode="arcanes">Paste it in Data</a>.</p>
    ${catTabs('arcs-filter', 'type', f.type ?? '', tabs, pool.length)}
    <div class="toolbar">
      ${searchSuggest(`<input class="grow" type="search" placeholder="Search name or effect, e.g. energy" value="${esc(f.q)}" data-input="arcs-q" data-focus="arcs-q" autocomplete="off">`, [...names, ...STAT_TERMS], f.q)}
      ${chipToggle('arcs-filter', 'need', f.need, 'Used by my builds')}
      ${chipToggle('arcs-filter', 'notmax', f.notmax, 'Not maxed')}
      ${chipToggle('arcs-filter', 'spares', f.spares, 'Has spares')}
      ${sortField('arcs-filter', 'sort', f.sort ?? 'name', [['name', 'Name'], ['rank', 'Rank'], ['rarity', 'Rarity']])}
      <span class="muted small tb-count">${owned} owned · ${names.length} shown</span>
    </div>
    ${
      names.length
        ? `<div class="arc-coll">${pg.items
            .map((n) => {
              const info = MODS.arcanes[n];
              const uses = need.get(n);
              // Like the Mods tab: one card per rank you hold, your copy first.
              const card = (st, k) => `<div class="arc-item coll-item${st ? '' : ' missing'}">
                ${arcFig(info)}
                <b class="arc-name">${esc(n)}</b>
                <span class="small muted">${esc(info.t)} · max R${info.max}</span>
                ${diamonds(st ? st.rank : -1, k === 0 && uses ? uses.rank : 0, info.max)}
                ${stackCtl('arc', n, info, st, k === 0)}
              </div>`;
              const stacks = stacksOf('arc', n);
              return stacks.length ? stacks.map(card).join('') : card(null, 0);
            })
            .join('')}</div>${pg.more}`
        : `<div class="empty">${owned ? 'No arcane matches these filters.' : 'No arcanes yet. Add the ones you own above, or paste a list.'}</div>`
    }`;
}
VIEWS.arcanes = () => (MODS ? arcanesView() : `${head('Arcanes')}<div class="empty">Could not load the arcane data. Try reloading.</div>`);
INPUTS['arcs-q'] = (el) => {
  ui.arcs.q = el.value;
  render();
};
CHANGES['arcs-filter'] = (el) => {
  ui.arcs[el.dataset.key] = el.type === 'checkbox' ? el.checked : el.value;
  render();
};
// "Arcane Energize R5", "Arcane Grace R3 x2", "7x Molt Augmented": count copies at that rank.
function parseArcaneLine(line) {
  let text = line.trim();
  let count = 1;
  let rank = 0;
  const c = text.match(/(?:^|\s)(?:x\s*(\d{1,4})|(\d{1,4})\s*x)(?=\s|$)/i);
  if (c) {
    count = Number(c[1] ?? c[2]);
    text = text.replace(c[0], ' ');
  }
  const r = text.match(/\b(?:r|rank)\s*(\d{1,2})\b/i);
  if (r) {
    rank = Number(r[1]);
    text = text.replace(r[0], ' ');
  }
  text = text.replace(/^[\s•*·\-–—.)]+/, '').replace(/[()[\]]/g, ' ');
  const part = resolveBuildPart(text);
  if (part?.kind !== 'arcane') return null;
  return { name: part.name, rank: Math.min(rank, MODS.arcanes[part.name].max), count: Math.max(1, count) };
}
FORMS['arcs-add'] = (form, fd) => {
  const a = parseArcaneLine(String(fd.get('name') ?? ''));
  if (!a) return toast(`No arcane called “${fd.get('name')}”`);
  addCopies('arc', a.name, Array(a.count).fill(a.rank));
  buildSave(`${a.name}: R${state.arcanes[a.name]}${spareText('arc', a.name)}`);
};
// A pasted arcane list, like the mods: each listed arcane is set, the highest rank is your copy and
// the other copies are spares at their ranks.
function applyArcaneList(text) {
  const seen = new Map();
  const unmatched = [];
  for (const line of text.split('\n').filter((l) => l.trim())) {
    const a = parseArcaneLine(line);
    if (!a) unmatched.push(line.trim());
    else seen.set(a.name, [...(seen.get(a.name) ?? []), ...Array(a.count).fill(a.rank)]);
  }
  const matched = [];
  for (const [name, ranks] of seen) {
    addCopies('arc', name, ranks, true);
    matched.push(`${name} → R${state.arcanes[name]}${spareText('arc', name)}`);
  }
  return { matched, unmatched };
}

// Mods has its own tab (moved out of Builds on 2026-12-05). Builds and Mods share the collection.
VIEWS.mods = () => (MODS ? modsCollection() : `${head('Mods')}<div class="empty">Could not load the mod data. Try reloading.</div>`);

// What a set of builds still needs, as stat tiles and a Still to find table. Used for one build (in
// its card), for the builds of one frame or weapon, and for all builds at the bottom (with the Endo
// and credits you have).
function needsOf(list) {
  const n = buildNeeds(list);
  const findMods = [...n.mods].filter(([name]) => modRank(name) == null);
  const rankMods = [...n.mods].filter(([name, e]) => modRank(name) != null && modRank(name) < e.rank);
  const arcaneShort = n.arcanes.size;
  const hunt = [
    ...findMods.map(([name, e]) => ({ name, i: MODS.mods[name].i, kind: 'Mod', need: '1', builds: e.builds, where: whereFrom(MODS.mods[name]) })),
    ...[...n.arcanes].map(([name, e]) => ({ name, icon: arcFig(MODS.arcanes[name], 'arc-xs'), kind: 'Arcane', need: arcRank(name) == null ? `R${e.rank}` : `R${arcRank(name)} → R${e.rank}`, builds: e.builds, where: whereFrom(MODS.arcanes[name]) })),
    ...[...n.shards].map(([name, count]) => ({ name: `${name} Archon Shard`, icon: `<span class="hunt-shard">${shardImg(name.replace(/^Tauforged /, ''), /^Tauforged /.test(name))}</span>`, kind: 'Shard', need: fmtNum(count), builds: [], where: '' })),
    ...(n.forma ? [{ name: 'Forma', kind: 'Item', need: fmtNum(n.forma), builds: [], where: '' }] : []),
    ...Object.entries(n.potatoes).map(([name, count]) => ({ name, kind: 'Item', need: fmtNum(count), builds: [], where: '' })),
  ];
  return { n, findMods, rankMods, arcaneShort, hunt };
}
// Short chips for a closed card or a group heading: only what is still left.
function needChips(x) {
  const c = [
    x.n.endo && `${fmtNum(x.n.endo)} Endo`,
    x.findMods.length && `${x.findMods.length} mod${x.findMods.length > 1 ? 's' : ''} to find`,
    x.rankMods.length && `${x.rankMods.length} to rank up`,
    x.arcaneShort && `${fmtNum(x.arcaneShort)} arcane${x.arcaneShort > 1 ? 's' : ''} to get or rank`,
    x.n.forma && `${x.n.forma} Forma`,
    ...Object.entries(x.n.potatoes).map(([k, v]) => `${v > 1 ? `${v} ` : ''}${k}`),
    x.n.shards.size && `${sum([...x.n.shards.values()])} shards`,
  ].filter(Boolean);
  return c.length ? c.map((t) => `<span class="need-chip">${esc(t)}</span>`).join('') : '<span class="need-chip ok">Nothing left</span>';
}
function huntTable(x, showFor) {
  if (!x.hunt.length) return '';
  return `<div class="table-wrap"><table>
    <thead><tr><th>Item</th><th>Kind</th><th class="num">Need</th>${showFor ? '<th>For</th>' : ''}<th>Where</th></tr></thead>
    <tbody>${x.hunt
      .map(
        (h) => `<tr><td><div class="row" style="flex-wrap:nowrap">${h.icon ?? artImg(h.i, 'thumb')}<span>${esc(h.name)}</span></div></td><td class="small muted">${h.kind}</td><td class="num">${h.need}</td>
          ${showFor ? `<td class="small">${esc(h.builds.join(', '))}</td>` : ''}<td class="small muted">${h.where}</td></tr>`,
      )
      .join('')}</tbody>
  </table></div>`;
}

// A build is a short card until opened (ui.buildOpen), so many builds stay easy to scan.
const isOpen = (b) => (ui.buildOpen ??= new Set()).has(b.id);
ACTIONS['build-toggle'] = (el) => {
  const id = el.closest('[data-build]').dataset.build;
  const open = (ui.buildOpen ??= new Set());
  if (open.has(id)) open.delete(id);
  else open.add(id);
  render();
};
// The chosen tab's build while closed: its progress and what is left, under the item's header (so no
// picture or item name again).
function buildClosed(b) {
  const prog = buildProgress(b);
  return `<article class="card build closed" data-build="${esc(b.id)}">
    <header data-action="build-toggle" role="button" tabindex="0" title="Open this build">
      <div class="grow">
        <div class="row small muted">${prog.total ? `${Math.round((prog.done / prog.total) * 100)}% done` : 'Empty plan'}</div>
        <div class="need-chips">${needChips(needsOf([b]))}</div>
      </div>
      <span class="build-open-btn">Open ▾</span>
    </header>
    <div style="margin-top:8px">${bar(prog.done, prog.total)}</div>
  </article>`;
}

VIEWS.builds = () => {
  if (!MODS) return `${head('Builds')}<div class="empty">Could not load the mod data. Try reloading.</div>`;
  const all = needsOf(state.builds);
  const short = (need, have) =>
    need > have ? `<span class="miss">${fmtNum(need - have)} short</span>` : need ? '<span class="ok">Enough</span>' : '';
  const wallet = (k, label) =>
    `<label class="row small" style="margin-top:6px">You have <input type="number" min="0" step="1" value="${state.wallet[k] ?? 0}" data-change="wallet" data-k="${k}" data-focus="wallet:${k}" aria-label="${label} you have" style="width:120px"></label>`;
  // Builds of the same frame or weapon sit together, in the order their first build appears.
  const groups = new Map();
  for (const b of state.builds) groups.set(b.item, [...(groups.get(b.item) ?? []), b]);
  // One card per frame or weapon with its builds as tabs, like the game's configs A, B, C (Danilo's
  // pick on 2026-12-06). The header adds up what every build of the item still needs.
  const groupHtml = [...groups]
    .map(([item, list]) => {
      const active = list.find((b) => b.id === ui.buildTab?.[item]) ?? list[0];
      const pct = (b) => {
        const p = buildProgress(b);
        return p.total ? Math.round((p.done / p.total) * 100) : 0;
      };
      return `<section class="build-item">
        <div class="bi-head">
          ${artImg(MODS.items[item]?.i, 'item-icon')}
          <div class="grow"><h3>${esc(item)}</h3>
            <div class="small muted">${list.length} build${list.length > 1 ? 's' : ''}${list.length > 1 ? ' · all together still need' : ''}</div>
            ${list.length > 1 ? `<div class="need-chips">${needChips(needsOf(list))}</div>` : ''}
          </div>
        </div>
        <div class="bi-tabs" role="tablist">${list
          .map((b) => `<button type="button" role="tab" class="bi-tab${b === active ? ' on' : ''}" aria-selected="${b === active}" data-action="build-tab" data-item="${esc(item)}" data-id="${esc(b.id)}"${polConflicts(b).length ? ' title="Slot polarities differ from another build of this item"' : ''}>${polConflicts(b).length ? '<span class="bi-warn" aria-label="Polarity conflict">⚠</span>' : ''}${esc(b.name)}<span class="bi-pct">${pct(b)}%</span></button>`)
          .join('')}<button type="button" class="bi-tab add" data-action="build-tab-new" data-item="${esc(item)}" title="Another build for ${esc(item)}">+ New build</button></div>
        <div class="bi-body">${isOpen(active) ? buildCard(active) : buildClosed(active)}</div>
      </section>`;
    })
    .join('');
  return `
    ${head('Builds', 'Plan a build here or on Overframe and link it, then track what is left: mods and arcanes to find and rank, Archon shards and Forma. Click a build to open it. One ranked mod serves every build, so Endo counts each mod once, at the highest rank any build wants.')}
    <form class="toolbar" data-form="build-new">
      <input class="grow" name="item" data-list="dl-build-items" placeholder="New build for a frame or weapon, e.g. Loki Prime" autocomplete="off" data-focus="build-new" required>
      <input class="grow" name="name" placeholder="Name, e.g. Invisible Loki (empty: the item's name)" autocomplete="off" maxlength="60">
      <input class="grow" name="link" type="url" placeholder="Planner link (optional)" autocomplete="off">
      <button class="primary">New build</button>
    </form>
    ${state.builds.length ? groupHtml : '<div class="empty">No builds yet. Start one above for a frame or weapon.</div>'}
    ${
      state.builds.length
        ? `<h3 class="section-h">All builds together</h3>
           <div class="grid stats" style="margin-bottom:14px">
             ${stat('Endo to rank', fmtNum(all.n.endo), short(all.n.endo, state.wallet.endo ?? 0), wallet('endo', 'Endo'))}
             ${stat('Credits to rank', fmtNum(all.n.credits), short(all.n.credits, state.wallet.credits ?? 0), wallet('credits', 'Credits'))}
             ${stat('Mods to find', fmtNum(all.findMods.length), all.rankMods.length ? `${all.rankMods.length} more to rank up` : '')}
             ${stat('Arcanes to get or rank', fmtNum(all.arcaneShort))}
           </div>
           ${all.hunt.length ? `<div class="panel hunt"><h3 style="margin-top:0">Still to find</h3>${huntTable(all, true)}</div>` : ''}`
        : ''
    }`;
};

// Handlers find their build through the card around the control.
const buildOf = (el) => state.builds.find((b) => b.id === el.closest('[data-build]')?.dataset.build);
const buildMod = (el) => buildOf(el)?.mods.find((m) => m.name === el.dataset.name);
const buildArcane = (el) => buildOf(el)?.arcanes.find((a) => a.name === el.dataset.name);
function buildSave(msg, undoable = false) {
  save(msg, undoable);
  render();
}

// Clicking a build's tab opens it (Danilo, 2026-12-06), in place of the one shown before.
ACTIONS['build-tab'] = (el) => {
  const tabs = (ui.buildTab ??= {});
  const open = (ui.buildOpen ??= new Set());
  const item = el.dataset.item;
  const shown = tabs[item] ?? state.builds.find((b) => b.item === item)?.id;
  if (shown) open.delete(shown);
  open.add(el.dataset.id);
  tabs[item] = el.dataset.id;
  if (ui.buildSel && ui.buildSel.id === shown) ui.buildSel = null;
  render();
};
ACTIONS['build-tab-new'] = (el) => {
  const item = el.dataset.item;
  const id = newId();
  (ui.buildOpen ??= new Set()).add(id);
  (ui.buildTab ??= {})[item] = id;
  const at = state.builds.findLastIndex((b) => b.item === item) + 1;
  state.builds.splice(at, 0, { id, item, name: nextBuildName(item), link: '', pols: innatePols(MODS.items[item]), mods: [], arcanes: [], shards: [], forma: 0, potato: '', cond: [] });
  buildSave(`New build for ${item}`);
};
FORMS['build-new'] = (form, fd) => {
  const item = itemIndex().get(norm(fd.get('item')));
  if (!item) return toast(`“${fd.get('item')}” is not a frame or weapon in the game data`);
  const id = newId();
  (ui.buildOpen ??= new Set()).add(id);
  const name = String(fd.get('name') ?? '').trim().slice(0, 60) || nextBuildName(item);
  state.builds.unshift({ id, item, name, link: String(fd.get('link') ?? '').trim(), pols: innatePols(MODS.items[item]), mods: [], arcanes: [], shards: [], forma: 0, potato: '', cond: [] });
  (ui.buildTab ??= {})[item] = id;
  buildSave(`New build for ${item}`);
};
ACTIONS['build-remove'] = async (el) => {
  const b = buildOf(el);
  if (!b || !(await ask(`Delete the build ${buildLabel(b)}? Your mods stay in your collection.`, { ok: 'Delete build', danger: true }))) return;
  checkpoint();
  state.builds = state.builds.filter((x) => x !== b);
  buildSave(`Deleted ${buildLabel(b)}`, true);
};
CHANGES['build-name'] = (el) => {
  const b = buildOf(el);
  const name = el.value.trim().slice(0, 60);
  if (!name) {
    el.value = b.name;
    return toast('A build needs a name');
  }
  b.name = name;
  buildSave('Name saved');
};
CHANGES['build-link'] = (el) => {
  const link = el.value.trim();
  if (link && !/^https:\/\/\S+$/.test(link)) return toast('The link must start with https://');
  buildOf(el).link = link;
  buildSave(link ? 'Link saved' : '');
};
FORMS['build-add'] = (form, fd) => {
  const b = buildOf(form);
  const { part, rank } = parseBuildLine(String(fd.get('name') ?? ''));
  if (!part) return toast(`No mod or arcane called “${fd.get('name')}”`);
  const key = fd.get('key') || null;
  const err = addToBuild(b, part, rank, key);
  if (err) return toast(err);
  const m = b.mods.find((x) => x.name === part.name);
  if (m) ui.buildSel = { id: b.id, key: keyOf(m) };
  buildSave(`Added ${part.name}`);
};
CHANGES['mod-have'] = (el) => {
  checkpoint();
  const name = el.dataset.name;
  if (el.value === '') {
    delete state.mods[name];
    delete state.modSpares[name];
  } else state.mods[name] = clampInt(el.value, 0, MODS.mods[name]?.max ?? 10);
  buildSave(state.mods[name] == null ? `${name}: not owned` : `${name}: rank ${state.mods[name]}`, true);
};
CHANGES['build-mod-rank'] = (el) => {
  buildMod(el).rank = clampInt(el.value, 0, MODS.mods[el.dataset.name]?.max ?? 10);
  buildSave();
};
CHANGES['build-slot-pol'] = (el) => {
  const b = buildOf(el);
  const key = el.dataset.key;
  if (key === 'top') b.pols.top = el.value;
  else if (key === 'x') b.pols.x = el.value;
  else b.pols.n[Number(key.slice(1))] = el.value;
  // Warn when this breaks another build of the item: a mod there that matched its slot no longer would.
  const broken = siblingsOf(b)
    .filter((o) => polAt(o, key) !== el.value)
    .map((o) => {
      const m = modAt(o, key);
      const matched = m && MODS.mods[m.name]?.p && MODS.mods[m.name].p === polAt(o, key);
      return `${o.name} has ${polName(polAt(o, key))} in ${slotName(b, key)}${matched ? `, where ${m.name} matches` : ''}`;
    });
  buildSave(broken.length ? `⚠ ${broken.join('. ')}. One Forma plan per ${b.item}: see the warning above the slots.` : undefined);
};
CHANGES['build-mod-move'] = (el) => {
  const b = buildOf(el);
  const err = moveMod(b, buildMod(el), el.value);
  if (err) {
    toast(err);
    return render();
  }
  ui.buildSel = { id: b.id, key: el.value };
  buildSave();
};
// Two clicks on the same thing within 400 ms make a double click. Tracked by what was clicked rather
// than the element, since the first click redraws the page (a native dblclick would then be lost).
let lastClick = { what: '', at: 0 };
function isDouble(what) {
  const now = performance.now();
  const dbl = lastClick.what === what && now - lastClick.at < 400;
  lastClick = dbl ? { what: '', at: 0 } : { what, at: now };
  return dbl;
}
ACTIONS['build-select'] = (el, e) => {
  const b = buildOf(el);
  const id = b.id;
  // Double click on a slotted mod takes it out, as in the game.
  const m = modAt(b, el.dataset.key);
  if (m && e?.detail !== 0 && isDouble(`slot:${id}:${el.dataset.key}`)) return removeFromBuild(b, m.name);
  ui.buildSel = ui.buildSel?.id === id && ui.buildSel.key === el.dataset.key ? null : { id, key: el.dataset.key };
  render();
};
// Dragging a mod onto another slot of the same build moves it there, or swaps the two.
view.addEventListener('dragstart', (e) => {
  const el = e.target.closest?.('.mod-card[draggable], .arc-card[draggable]');
  if (!el) return;
  e.dataTransfer.setData('text/plain', JSON.stringify({ id: buildOf(el)?.id, key: el.dataset.key, add: el.dataset.add, arc: el.dataset.arc }));
  e.dataTransfer.effectAllowed = 'move';
});
view.addEventListener('dragover', (e) => {
  const t = e.target.closest?.('[data-slot-drop]');
  if (!t) return;
  e.preventDefault();
  t.classList.add('over');
});
view.addEventListener('dragleave', (e) => e.target.closest?.('[data-slot-drop]')?.classList.remove('over'));
view.addEventListener('drop', (e) => {
  const t = e.target.closest?.('[data-slot-drop]');
  if (!t) return;
  e.preventDefault();
  let src = null;
  try {
    src = JSON.parse(e.dataTransfer.getData('text/plain'));
  } catch {}
  const b = buildOf(t);
  if (!src || !b || b.id !== src.id) return render();
  const to = t.dataset.slotDrop;
  // Arcanes only go in arcane slots, and mods never do.
  if (src.arc) {
    if (to[0] !== 'a') return render();
    return putArcane(b, src.arc);
  }
  if (to[0] === 'a') {
    toast('Only arcanes go in the arcane slots');
    return render();
  }
  if (to === 'coll') {
    if (src.add || !modAt(b, src.key)) return render();
    return removeFromBuild(b, modAt(b, src.key).name);
  }
  if (src.add) return putFromStrip(b, src.add, to);
  const err = moveMod(b, modAt(b, src.key), to);
  if (err) {
    toast(err);
    return render();
  }
  ui.buildSel = { id: b.id, key: t.dataset.slotDrop };
  buildSave();
});
function removeFromBuild(b, name) {
  checkpoint();
  b.mods = b.mods.filter((m) => m.name !== name);
  if (ui.buildSel?.id === b.id) ui.buildSel = null;
  buildSave(`Removed ${name}`, true);
}
ACTIONS['build-mod-remove'] = (el) => removeFromBuild(buildOf(el), el.dataset.name);

// A mod from the strip into a slot. A mod already there goes back to the strip, as in the game.
function putFromStrip(b, name, key) {
  if (key && !fitsSlot(b, name, key)) {
    toast(`${name} does not fit the ${slotName(b, key).toLowerCase()} slot`);
    return render();
  }
  checkpoint();
  const old = key ? modAt(b, key) : null;
  if (old) b.mods = b.mods.filter((m) => m !== old);
  const err = addToBuild(b, { kind: 'mod', name }, null, key);
  if (err) {
    if (old) b.mods.push(old);
    toast(err);
    return render();
  }
  ui.buildSel = { id: b.id, key: keyOf(b.mods.find((m) => m.name === name)) };
  buildSave(old ? `${name} in, ${old.name} out` : `Added ${name}`, Boolean(old));
}
ACTIONS['coll-put'] = (el, e) => {
  const b = buildOf(el);
  // Like the game: one click picks a mod in the list, a double click (or Enter) equips it. A single
  // click equipping made a double click equip the mod that slid under the pointer next.
  if (e?.detail !== 0 && !isDouble(`coll:${b.id}:${el.dataset.add}`)) {
    ui.collPick = { id: b.id, name: el.dataset.add };
    return render();
  }
  ui.collPick = null;
  const key = selected(b);
  // Fill the selected slot when it is an empty mod slot the mod fits, else the best free one (bestFreeSlot).
  // An occupied selected slot is skipped: it is usually the mod just put in, and replacing it surprised.
  putFromStrip(b, el.dataset.add, key && key[0] !== 'a' && !modAt(b, key) && fitsSlot(b, el.dataset.add, key) ? key : null);
};
const collOf = (el) => ui.coll[buildOf(el).id];
INPUTS['coll-q'] = (el) => {
  collOf(el).q = el.value;
  render();
};
CHANGES['coll-sort'] = (el) => {
  collOf(el).sort = el.value;
  render();
};
// Clicking a stat in the panel sets the strip's Stat filter (again to clear it), the select sets it directly.
ACTIONS['coll-stat'] = (el) => {
  const f = ((ui.coll ??= {})[buildOf(el).id] ??= { q: '', sort: 'rank', all: false });
  f.stat = f.stat === el.dataset.stat ? '' : el.dataset.stat;
  render();
};
CHANGES['coll-stat'] = (el) => {
  const f = ((ui.coll ??= {})[buildOf(el).id] ??= { q: '', sort: 'rank', all: false });
  f.stat = el.value;
  render();
};
ACTIONS['coll-all'] = (el) => {
  collOf(el).all = Boolean(el.dataset.all);
  render();
};
// Your copy's rank, from the arcane slot panel (None takes it out of your arcanes).
CHANGES['arc-rank-set'] = (el) => {
  const name = el.dataset.name;
  if (el.value === '') {
    checkpoint();
    delete state.arcanes[name];
    delete state.arcSpares[name];
    return buildSave(`${name}: not owned`, true);
  }
  state.arcanes[name] = clampInt(el.value, 0, MODS.arcanes[name]?.max ?? 5);
  buildSave(`${name}: rank ${state.arcanes[name]}`);
};
CHANGES['build-arc-rank'] = (el) => {
  buildArcane(el).rank = clampInt(el.value, 0, MODS.arcanes[el.dataset.name]?.max ?? 5);
  buildSave();
};
ACTIONS['build-arc-remove'] = (el) => {
  checkpoint();
  const b = buildOf(el);
  b.arcanes = b.arcanes.filter((a) => a.name !== el.dataset.name);
  buildSave(`Removed ${el.dataset.name}`, true);
};
// Archon shards as the game shows them: a row of diamond slots in the shard's colour (gold ring when
// Tauforged, dim while only planned). Clicking a slot opens a small editor under the row.
// DE's Tauforged icon is only the glow: it goes over the regular shard, as in the game.
// Tauforged shards use the wiki's icons in img/shards/ (fifth exception in CLAUDE.md), regular ones
// load from DE's Public Export.
const shardImg = (color, tau) => {
  if (tau) return `<img class="shard-img" src="img/shards/tauforged-${color.toLowerCase()}.png" alt="" loading="lazy">`;
  const base = MODS.img?.shards?.[color];
  return base ? artImg(base, 'shard-img') : '';
};
const shardSel = (b) => (ui.shardSel?.id === b.id ? ui.shardSel.i : null);
function shardRow(b, max) {
  const sel = shardSel(b);
  const slot = (i) => {
    const s = b.shards[i];
    const cls = s ? `sw-${s.color.toLowerCase()}${s.tau ? ' tau' : ''}${s.done ? ' done' : ' planned'}` : 'empty';
    const tip = s ? `${s.tau ? 'Tauforged ' : ''}${s.color}, ${s.done ? 'installed' : 'planned'}` : 'Empty slot: click to plan a shard';
    // DE's own shard icon from the Public Export when there is one, the drawn diamond otherwise.
    return `<button class="shard-slot ${cls}${s && MODS.img?.shards?.[s.color] ? ' has-img' : ''}${sel === i ? ' sel' : ''}" data-action="shard-pick" data-i="${i}" title="${esc(tip)}" aria-label="${esc(tip)}">${s ? shardImg(s.color, s.tau) : ''}<i></i></button>`;
  };
  // Filled slots first, then one empty slot to add to (the rest are shown but wait their turn).
  const n = Math.min(max, b.shards.length + 1);
  const slots = Array.from({ length: max }, (_, i) => (i < n ? slot(i) : '<span class="shard-slot locked"><i></i></span>')).join('');
  const done = b.shards.filter((x) => x.done).length;
  let editor = '';
  if (sel != null && sel < n) {
    const s = b.shards[sel];
    editor = `<div class="shard-editor">
      <div class="row">${SHARDS.map((c) => {
        const icon = MODS.img?.shards?.[c];
        return `<button class="shard-color${s?.color === c ? ' on' : ''}" data-action="shard-set" data-k="color" data-v="${c}">${icon ? `<span class="shard-sw">${shardImg(c, s?.tau)}</span>` : `<i class="sw-${c.toLowerCase()}"></i>`}${c}</button>`;
      }).join('')}</div>
      ${
        s
          ? `<div class="row" style="margin-top:8px">
               <div class="seg">${[['0', 'Regular'], ['1', 'Tauforged']].map(([v, l]) => `<button class="small${String(Number(s.tau)) === v ? ' primary' : ''}" data-action="shard-set" data-k="tau" data-v="${v}">${l}</button>`).join('')}</div>
               <div class="seg">${[['0', 'Planned'], ['1', 'Installed']].map(([v, l]) => `<button class="small${String(Number(s.done)) === v ? ' primary' : ''}" data-action="shard-set" data-k="done" data-v="${v}">${l}</button>`).join('')}</div>
               <span class="spacer"></span>
               <button class="small danger" data-action="shard-remove">Remove</button>
             </div>`
          : '<div class="small muted" style="margin-top:6px">Pick a colour to plan a shard in this slot.</div>'
      }
    </div>`;
  }
  return `<h4>Archon shards <span class="muted small">${b.shards.length} of ${max} planned${b.shards.length ? `, ${done} installed` : ''}</span></h4>
    <div class="shard-row">${slots}</div>${editor}`;
}
ACTIONS['shard-pick'] = (el) => {
  const b = buildOf(el);
  const i = Number(el.dataset.i);
  ui.shardSel = shardSel(b) === i ? null : { id: b.id, i };
  render();
};
ACTIONS['shard-set'] = (el) => {
  const b = buildOf(el);
  const i = shardSel(b);
  if (i == null) return;
  const s = b.shards[i] ?? (b.shards[i] = { color: 'Crimson', tau: false, done: false });
  const { k, v } = el.dataset;
  if (k === 'color') s.color = v;
  else s[k] = v === '1';
  buildSave();
};
ACTIONS['shard-remove'] = (el) => {
  const b = buildOf(el);
  const i = shardSel(b);
  if (i == null || !b.shards[i]) return;
  checkpoint();
  b.shards.splice(i, 1);
  ui.shardSel = null;
  buildSave('Shard removed', true);
};
CHANGES['build-cond'] = (el) => {
  const b = buildOf(el);
  b.cond = el.checked ? [...b.cond, el.dataset.name] : b.cond.filter((n) => n !== el.dataset.name);
  buildSave();
};
CHANGES['build-forma'] = (el) => {
  buildOf(el).forma = clampInt(el.value, 0, 99);
  buildSave();
};
CHANGES['build-potato'] = (el) => {
  buildOf(el).potato = el.value;
  buildSave();
};
ACTIONS['build-potato-set'] = (el) => {
  buildOf(el).potato = el.dataset.v;
  buildSave();
};
ACTIONS['build-forma-step'] = (el) => {
  const b = buildOf(el);
  b.forma = clampInt(b.forma + Number(el.dataset.d), 0, 99);
  buildSave();
};

// The end of an open build: Forma as a counter with a pip per Forma, the Reactor or Catalyst as three
// buttons, then only the mods, arcanes and shards still to find (Forma and the Reactor are above).
function finishPanel(b, slots, forma) {
  // One Forma icon per Forma, like the shard slots: bright when applied, dim and dashed when the plan
  // still needs it.
  const fIcon = MODS.img?.misc?.Forma;
  const n = Math.max(forma, b.forma);
  const pips = Array.from({ length: n }, (_, i) => {
    const on = i < b.forma;
    return `<span class="item-slot${on ? ' on' : ' todo'}" title="${on ? 'Applied' : 'Still to apply'}">${fIcon ? artImg(fIcon, 'is-img') : '<i class="pip"></i>'}</span>`;
  }).join('');
  // The number is Forma you applied, the line under it how that compares with the plan's slot polarities.
  const fState = !forma
    ? `<span class="muted small">This plan's slot polarities need no Forma${b.forma ? `, you applied ${b.forma} anyway` : ''}</span>`
    : b.forma >= forma
      ? `<span class="ok small">✓ The plan needs ${forma}, all applied</span>`
      : `<span class="small">The plan needs ${forma}, <b>${forma - b.forma} to go</b></span>`;
  const pot = [['', 'Not needed'], ['need', 'Needed'], ['done', 'Installed']];
  const x = needsOf([b]);
  const rest = { ...x, hunt: x.hunt.filter((h) => h.kind !== 'Item') };
  return `<h4>Finish this build</h4>
    <div class="finish-grid">
      <div class="finish-tile">
        <div class="ft-label">Forma applied</div>
        <div class="item-slots">
          <button class="small" data-action="build-forma-step" data-d="-1" ${b.forma ? '' : 'disabled'} aria-label="One Forma less">−</button>
          ${pips || '<span class="item-slot empty"></span>'}
          <button class="small" data-action="build-forma-step" data-d="1" aria-label="One Forma more">+</button>
        </div>
        <div style="margin-top:6px">${fState}</div>
      </div>
      <div class="finish-tile">
        <div class="ft-label">${esc(slots.potato)}</div>
        <div class="item-slots">
          <span class="item-slot big ${b.potato === 'done' ? 'on' : b.potato === 'need' ? 'todo' : 'off'}">${MODS.img?.misc?.[slots.potato] ? artImg(MODS.img.misc[slots.potato], 'is-img') : ''}</span>
          <div class="seg">${pot
            .map(([v, l]) => `<button class="small${b.potato === v ? ' primary' : ''}" data-action="build-potato-set" data-v="${v}">${l}</button>`)
            .join('')}</div>
        </div>
        <div class="small muted" style="margin-top:6px">${b.potato === 'done' ? '✓ Capacity doubled' : b.potato === 'need' ? 'Capacity counts it as installed' : 'Capacity stays at the item rank'}</div>
      </div>
    </div>
    <h4>Still to find</h4>
    ${rest.hunt.length ? huntTable(rest, false) : '<div class="small ok">✓ You have every mod, arcane and shard this build uses.</div>'}`;
}
CHANGES['wallet'] = (el) => {
  state.wallet[el.dataset.k] = clampInt(el.value, 0, 1e12);
  buildSave();
};

// ---- Resources -----------------------------------------------------------------

const NO_FARM = '<div class="empty">The farming data could not be loaded. Try reloading.</div>';
const ownedRes = (r) => state.resources[r] ?? 0;

// What the wishlist costs in total: resource name -> amount, part recipes included.
function resourceNeeds() {
  const need = {};
  for (const set of state.wishlist) {
    for (const [r, n] of Object.entries(FARM.recipes[set] ?? {})) need[r] = (need[r] ?? 0) + n;
  }
  return need;
}
const shortOf = (need, r) => Math.max(0, (need[r] ?? 0) - ownedRes(r));
const planetsWith = (r) => Object.keys(FARM.planets).filter((p) => FARM.planets[p].includes(r));

VIEWS.resources = () => {
  if (!FARM) return NO_FARM;
  const need = resourceNeeds();
  const missing = (r) => (need[r] ? shortOf(need, r) / need[r] : 0);
  const names = [...FARM.resources].sort((a, b) => missing(b) - missing(a) || a.localeCompare(b));
  const wanted = names.filter((r) => need[r]);
  const short = wanted.filter((r) => shortOf(need, r) > 0);
  const rows = names.map((r) => {
    const gap = shortOf(need, r);
    const planets = planetsWith(r);
    // Four columns (Danilo, 2026-12-06): the planets sit under the name, short or enough under the need.
    return `<tr>
      <td><div class="row" style="flex-wrap:nowrap">${artImg(MODS?.img?.resources?.[r], 'thumb res-icon')}<span>${esc(r)}<span class="sub">${planets.length ? esc(planets.join(', ')) : 'Mission rewards only'}</span></span></div></td>
      <td><input class="res-have" type="number" min="0" step="1" value="${ownedRes(r)}" data-change="res-count" data-res="${esc(r)}" data-focus="res-${esc(r)}" aria-label="${esc(r)} owned"></td>
      <td class="num">${need[r] ? `<b>${fmtNum(need[r])}</b><span class="sub ${gap ? 'miss' : 'ok'}">${gap ? `${fmtNum(gap)} short` : '✓ enough'}</span>` : '<span class="muted">–</span>'}</td>
      <td class="pad-l"><a class="button small" href="#missions" data-action="res-farm" data-res="${esc(r)}">Where to farm</a></td>
    </tr>`;
  });
  return `
    ${head('Resources', 'What you own against what your wishlist costs, part recipes included. Credits are not counted. To fill counts from screenshots of Inventory → Resources, use <a href="#data">Data</a>.')}
    <div class="grid stats" style="margin-bottom:14px">
      ${stat('Still short', `${short.length} of ${wanted.length}`, 'resources your wishlist uses')}
      ${stat('Wishlist sets', fmtNum(state.wishlist.length))}
    </div>
    ${wanted.length ? '' : '<div class="empty" style="margin-bottom:14px">Add sets to your wishlist to see what they cost.</div>'}
    <div class="table-wrap"><table class="slim tight res-table">
      <colgroup><col><col class="c-have"><col class="c-num"><col class="c-farm"></colgroup>
      <thead><tr><th>Resource</th><th>You have</th><th class="num">Wishlist needs</th><th></th></tr></thead>
      <tbody>${rows.join('')}</tbody>
    </table></div>`;
};

CHANGES['res-count'] = (el) => {
  checkpoint();
  state.resources[el.dataset.res] = Math.max(0, Math.floor(Number(el.value) || 0));
  save(`${el.dataset.res}: ${fmtNum(ownedRes(el.dataset.res))}`, true);
  render();
};
ACTIONS['res-farm'] = (el) => {
  Object.assign(missionFilter(), { res: el.dataset.res, goals: { res: true }, planet: '', kind: '', q: '', dark: false, fiss: '' });
};

// ---- Missions --------------------------------------------------------------------

const GOALS = [['plat', 'Plat'], ['wish', 'Wishlist'], ['builds', 'Builds'], ['res', 'Resources']];
const missionFilter = () => (ui.missions ??= { goals: { plat: true, wish: true, builds: true, res: true }, res: '', planet: '', kind: '', q: '', dark: false, fiss: '' });
// Tiers and phases ("Level 40 - 60 Cetus Bounty", "PROFIT-TAKER - PHASE 2", the Arena risk levels)
// are one kind each in the type filter.
const missionKind = (m) =>
  /Bounty/.test(m.type) ? 'Bounty'
  : /Vault/.test(m.type) ? 'Isolation Vault'
  : /PROFIT-TAKER/i.test(m.type) ? 'Profit-Taker'
  : /Risk\)|^Arena$/.test(m.type) ? 'Arena'
  : m.type;
// Planet resources and drop bonuses apply to enemies and containers on regular star chart nodes.
const isStarNode = (m) => !/Bounty|Vault|Caches/.test(m.type);

// Three separate signals, each scaled against the best mission so that they can be added together:
//   drops:   resources you are short of that drop on this planet, times the drop chance bonus
//   rewards: share of your shortfall that one mission reward covers on average
//   wish:    chance per reward of a relic and then a part you are missing, at Intact
// An open fissure as a mission row: the node's normal mission (same planet drops and reward table)
// plus the relic you crack at the end. Void Storms are Railjack nodes, without planet resources.
const FISSURE_TYPE = { Extermination: 'Exterminate' };
function fissureMission(x) {
  const normal = !x.storm && FARM.missions.find((m) => m.planet === x.planet && m.node === x.node && isStarNode(m));
  return normal || { planet: x.planet, node: x.node, type: FISSURE_TYPE[x.type] ?? x.type, bonus: 0, rewards: [], storm: x.storm };
}

// The best crack a fissure offers: of your relics that fit it, the one most likely to give a part
// your wishlist is missing, at the refinement you own.
function bestCrack(tier, need) {
  return relicsForTier(tier, need)
    .wanted.map((relic) => ({ relic, ref: bestRef(relic), chance: wantedChance(relic, bestRef(relic), need) }))
    .sort((a, b) => b.chance - a.chance)[0] ?? null;
}

const FISSURE_MODES = { only: () => true, normal: (x) => !x.hard && !x.storm, hard: (x) => x.hard, storm: (x) => x.storm };

// ---- Void Fissures ---------------------------------------------------------------
// The live fissure list is read on demand, when Missions first opens and when Refresh is pressed.
// It comes from the public world state: DE's own feed when the browser may read it, otherwise
// WFCD's copy of it. Neither needs an account, and neither touches the game.
// DE's feed does not allow reads from other sites yet (no CORS header), so today the request is
// blocked and WFCD answers. Once DE allows it, DE's feed is used with no change here.

const DE_WORLDSTATE = 'https://api.warframe.com/cdn/worldState.php';
const WFCD_FISSURES = 'https://api.warframestat.us/pc/fissures?language=en';
const fissures = { list: null, at: null, busy: false, error: '', source: '' };
const FISSURE_TIERS = ['Lith', 'Meso', 'Neo', 'Axi', 'Requiem', 'Omnia'];

const deDate = (d) => Number(d?.$date?.$numberLong ?? d?.$date ?? 0) || 0;
const voidTier = (code) => FISSURE_TIERS[Number(String(code ?? '').replace('VoidT', '')) - 1];

// DE's codes, named through farm.json (built from WFCD's node and mission type tables).
function fromDE(ws) {
  const out = [];
  const add = (x, tier, storm) => {
    const [node, planet, enemy, nodeType] = FARM?.nodes?.[x.Node] ?? [];
    if (!tier || !node) return;
    const type = FARM.missionTypes?.[x.MissionType] ?? nodeType;
    out.push({ id: x._id?.$oid ?? x.Node, node, planet, type, enemy, tier, hard: Boolean(x.Hard), storm, expiry: deDate(x.Expiry) });
  };
  for (const x of ws.ActiveMissions ?? []) add(x, voidTier(x.Modifier), false);
  for (const x of ws.VoidStorms ?? []) add(x, voidTier(x.ActiveMissionTier), true);
  if (!out.length) throw new Error('no fissures in DE world state');
  return out;
}

function fromWFCD(data) {
  if (!Array.isArray(data)) throw new Error('unexpected answer');
  return data
    .filter((x) => x && typeof x.node === 'string' && FISSURE_TIERS.includes(x.tier))
    .map((x) => {
      const [, node = x.node, planet = ''] = x.node.match(/^(.*) \((.*)\)$/) ?? [];
      return { id: x.id, node, planet, type: String(x.missionType ?? ''), enemy: String(x.enemy ?? ''), tier: x.tier, hard: Boolean(x.isHard), storm: Boolean(x.isStorm), expiry: Date.parse(x.expiry) || 0 };
    });
}

async function getJson(url) {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function loadFissures() {
  if (fissures.busy) return;
  fissures.busy = true;
  if (currentTab() === 'missions') render();
  try {
    let list;
    try {
      list = fromDE(await getJson(DE_WORLDSTATE));
      fissures.source = 'DE';
    } catch {
      list = fromWFCD(await getJson(WFCD_FISSURES));
      fissures.source = 'WFCD';
    }
    // WFCD's API sometimes keeps serving an old list. When nothing in it is still open, say so
    // instead of showing an empty rotation.
    if (!list.some((x) => x.expiry > Date.now())) {
      const last = Math.max(0, ...list.map((x) => x.expiry));
      throw new Error(
        `${fissures.source === 'DE' ? "DE's" : "WFCD's"} fissure feed is out of date${last ? `, its newest fissure ended at ${new Date(last).toLocaleTimeString('en', { hour: '2-digit', minute: '2-digit' })}` : ''}. Try Refresh later`,
      );
    }
    fissures.list = list;
    fissures.at = Date.now();
    fissures.error = '';
  } catch (err) {
    fissures.error = err.message;
  } finally {
    fissures.busy = false;
    if (currentTab() === 'missions') render();
  }
}

const endsIn = (ms) => {
  const min = Math.max(0, Math.round(ms / 60000));
  return min >= 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min} min`;
};

// Your relics that fit a fissure: Omnia takes any relic, the others their own era.
function relicsForTier(tier, need) {
  const names = Object.keys(state.relics).filter((n) => DATA.relics[n] && (tier === 'Omnia' || DATA.relics[n].era === tier));
  const wanted = names.filter((n) => wantedChance(n, bestRef(n), need) > 0);
  return { count: sum(names.map(relicTotal)), wanted };
}

function fissureStatus() {
  if (fissures.busy) return 'Loading fissures…';
  if (fissures.error) return `<span class="warn">${esc(fissures.error)}.</span>`;
  if (!fissures.at) return '';
  const open = (fissures.list ?? []).filter((x) => x.expiry > Date.now()).length;
  return `${open} fissures, updated ${new Date(fissures.at).toLocaleTimeString('en', { hour: '2-digit', minute: '2-digit' })} from ${fissures.source === 'DE' ? "DE's world state" : 'WFCD'}`;
}

ACTIONS['fissures-refresh'] = () => loadFissures();

// Missions (Danilo's pick on 2026-12-06): every place scored 0 to 100 on the goals you switch on.
// Each goal is the place's share of the best place for it, per minute (farmSpots): plat per hour,
// wishlist relics or a fissure crack for a missing part, mods and arcanes your builds lack, resources
// you are short of. The goals on share the 100 equally, and the bar shows each one's part.
const goalShare = (r) => ({ plat: r.pts.plat / 100, wish: r.pts.wish / 50, builds: r.pts.builds / 50, res: r.pts.res / 50 });
function missionScore(r, on) {
  if (!on.length) return { score: 0, parts: [] };
  const sh = goalShare(r);
  const parts = on.map((g) => [g, (sh[g] * 100) / on.length]);
  return { score: Math.round(sum(parts.map(([, v]) => v))), parts };
}
const hasRes = (r, res) => (isStarNode(r.m) && !r.m.storm && (FARM.planets[r.m.planet] ?? []).includes(res)) || r.m.rewards.some((x) => x.i === res);

VIEWS.missions = () => {
  if (!FARM) return NO_FARM;
  const f = missionFilter();
  f.goals ??= { plat: true, wish: true, builds: true, res: true };
  const on = GOALS.map(([g]) => g).filter((g) => f.goals[g]);
  const opt = (v, l, cur) => `<option value="${esc(v)}"${cur === v ? ' selected' : ''}>${esc(l)}</option>`;
  if (!fissures.list && !fissures.busy && !fissures.error) loadFissures();
  const q = norm(f.q);
  const all = farmSpots().map((r) => ({ ...r, ...missionScore(r, on) }));
  const pool = all.filter(
    (r) =>
      (!f.res || hasRes(r, f.res)) &&
      (!f.planet || r.m.planet === f.planet) &&
      (!f.kind || missionKind(r.m) === f.kind) &&
      (!f.dark || r.m.bonus > 0) &&
      (!q || norm(`${r.m.node} ${r.m.planet} ${r.m.type} ${r.m.rewards.map((x) => x.i).join(' ')}`).includes(q)),
  );
  // The Fissures tab lists every open fissure, even one that helps with nothing.
  const tabN = { mission: pool.filter((r) => !r.fissure && r.score > 0).length, fissure: pool.filter((r) => r.fissure).length };
  const rows = pool
    .filter((r) => (f.fiss === 'fissure' ? r.fissure : f.fiss === 'mission' ? !r.fissure && r.score > 0 : r.score > 0))
    .sort((a, b) => b.score - a.score || a.m.node.localeCompare(b.m.node));
  const now = Date.now();
  const pg = page('missions', rows, f);
  const goalBtn = ([g, l]) => `<button type="button" class="chip-t goal g-${g}${f.goals[g] ? ' on' : ''}" data-action="miss-goal" data-goal="${g}" aria-pressed="${Boolean(f.goals[g])}">${l}</button>`;
  const body = pg.items.map((r) => {
    const ground = isStarNode(r.m) && !r.m.storm;
    const steel = r.fissure ? r.fissure.hard : true;
    const bonus = ground ? r.m.bonus + (steel ? 100 : 0) : 0;
    const tip = r.parts.map(([g, v]) => `${GOALS.find((x) => x[0] === g)[1]} ${Math.round(v)}`).join(' + ');
    return `<tr>
      <td><div class="where-cell">${planetPic(r.m.planet)}<div><b>${esc(r.m.node)}</b> <span class="muted small">${esc(r.m.planet)}</span>
        <span class="sub">${esc(r.fissure?.type || r.m.type)}${bonus ? ` · +${bonus}% resource drops${steel && ground ? ' (Steel Path' + (r.m.bonus ? `, Dark Sector +${r.m.bonus}%` : '') + ')' : ''}` : ''}</span>
        ${r.m.bonus ? '<span class="badge gold">Dark Sector</span> ' : ''}${r.fissure ? `<span class="badge void">${esc(r.fissure.tier)} fissure${r.fissure.hard ? ', Steel Path' : r.fissure.storm ? ', Void Storm' : ''}</span> <span class="small muted">ends in ${endsIn(r.fissure.expiry - now)}</span>` : ''}</div></div></td>
      <td><div class="aims">${aimChips(r, f.goals) || '<span class="muted small">Nothing for the goals you picked</span>'}</div></td>
      <td class="num" title="${esc(tip)}"><b class="score-n">${r.score}</b><span class="sub">of 100</span>
        <div class="split" aria-hidden="true">${r.parts.map(([g, v]) => `<i class="g-${g}" style="width:${v}%"></i>`).join('')}</div></td>
    </tr>`;
  });
  return `
    ${head('Missions', 'Where to go today. Switch on what matters to you and the places are scored 0 to 100 for it.')}
    <div class="panel goals-panel">
      <div class="row"><b>What matters today</b> ${GOALS.map(goalBtn).join('')}</div>
      <p class="small muted" style="margin:6px 0 0">Each goal you switch on counts equally. A place gets the full share of a goal when it is the best place for it, per minute played, and the bar shows where its points come from. <b class="t-plat">Plat</b>: what its drops sell for per hour. <b class="t-wish">Wishlist</b>: relics with a part you are missing, or a fissure to crack yours. <b class="t-builds">Builds</b>: mods and arcanes your builds need and you lack. <b class="t-res">Resources</b>: resources you are short of, raised by Steel Path and Dark Sector bonuses.</p>
    </div>
    ${catTabs('miss-filter', 'fiss', f.fiss === 'mission' || f.fiss === 'fissure' ? f.fiss : '', [['mission', 'Missions', tabN.mission], ['fissure', 'Fissures', tabN.fissure]], tabN.mission + pool.filter((r) => r.fissure && r.score > 0).length)}
    <div class="toolbar">
      ${searchSuggest(`<input class="grow" type="search" placeholder="Search node, planet or drop" value="${esc(f.q)}" data-input="miss-q" data-focus="miss-q" aria-label="Search missions" autocomplete="off">`, FARM.missions.flatMap((m) => [m.node, m.planet]), f.q)}
      <label class="field">Type<select data-change="miss-filter" data-key="kind">${opt('', 'All', f.kind)}${[...new Set(FARM.missions.map(missionKind))].sort().map((k) => opt(k, k, f.kind)).join('')}</select></label>
      <label class="field">Planet<select data-change="miss-filter" data-key="planet">${opt('', 'All', f.planet)}${Object.keys(FARM.planets).map((p) => opt(p, p, f.planet)).join('')}</select></label>
      <label class="field">Resource<select data-change="miss-filter" data-key="res">${opt('', 'Any', f.res)}${FARM.resources.map((r) => opt(r, r, f.res)).join('')}</select></label>
      ${chipToggle('miss-filter', 'dark', f.dark, 'Dark Sectors')}
    </div>
    <div class="toolbar">
      <span class="small muted">${fissureStatus()}</span>
      <button class="small" data-action="fissures-refresh" ${fissures.busy ? 'disabled' : ''}>Refresh fissures</button>
      <span class="muted small tb-count">${rows.length} places</span>
    </div>
    ${
      !on.length
        ? '<div class="empty">Switch on at least one goal above.</div>'
        : rows.length
          ? `<div class="table-wrap"><table class="slim miss-table">
               <thead><tr><th>Where</th><th>What you get there</th><th class="num">Score</th></tr></thead>
               <tbody>${body.join('')}</tbody>
             </table></div>${pg.more}`
          : `<div class="empty">No place helps with these goals. Add sets to your wishlist or builds, or switch on Plat.</div>`
    }`;
};
ACTIONS['miss-goal'] = (el) => {
  const f = missionFilter();
  f.goals = { ...f.goals, [el.dataset.goal]: !f.goals[el.dataset.goal] };
  render();
};

INPUTS['miss-q'] = (el) => {
  missionFilter().q = el.value;
  render();
};
CHANGES['miss-filter'] = (el) => {
  missionFilter()[el.dataset.key] = el.type === 'checkbox' ? el.checked : el.value;
  if (el.dataset.key === 'res' && el.value) missionFilter().goals.res = true;
  render();
};

// ---- Mastery -------------------------------------------------------------------

function masteryShown() {
  const f = (ui.mastery ??= { q: '', category: '', prime: '', status: 'todo', sort: 'name', dir: 'asc' });
  const q = norm(f.q);
  // Ascending comparisons per column, the header click picks the column and direction.
  const sorters = {
    name: (a, b) => a.name.localeCompare(b.name),
    category: (a, b) => a.category.localeCompare(b.category),
    type: (a, b) => (a.type ?? '').localeCompare(b.type ?? ''),
    xp: (a, b) => b.xp - a.xp,
    mr: (a, b) => (a.mr ?? 0) - (b.mr ?? 0),
  };
  const sign = f.dir === 'desc' ? -1 : 1;
  const base = masteryItems().filter(
    (m) =>
      (!q || norm(m.name).includes(q)) &&
      (!f.prime || (f.prime === 'prime') === m.prime) &&
      (!f.status || (f.status === 'done') === Boolean(state.mastered[m.id])),
  );
  ui.masteryPool = base; // before the category, for the counts on the tabs
  return base
    .filter(
      (m) =>
        (!f.category || m.category === f.category) &&
        (!f.prime || (f.prime === 'prime') === m.prime) &&
        (!f.status || (f.status === 'done') === Boolean(state.mastered[m.id])),
    )
    .sort((a, b) => sign * (sorters[f.sort] ?? sorters.name)(a, b) || a.name.localeCompare(b.name));
}

VIEWS.mastery = () => {
  const items = masteryItems();
  const done = items.filter((m) => state.mastered[m.id]);
  const shown = masteryShown();
  const f = ui.mastery;
  const catN = countBy(ui.masteryPool, (m) => m.category);
  const tabs = [...new Set(items.map((m) => m.category))].sort((a, b) => (MASTERY_ORDER.indexOf(a) + 1 || 99) - (MASTERY_ORDER.indexOf(b) + 1 || 99) || a.localeCompare(b)).map((c) => [c, c, catN.get(c) ?? 0]);
  const seg = (key, cur, opts) => `<div class="seg" role="group">${opts.map(([v, l]) => `<button type="button" class="small${cur === v ? ' primary' : ''}" data-action="mastery-seg" data-key="${key}" data-value="${v}" aria-pressed="${cur === v}">${l}</button>`).join('')}</div>`;
  const pg = page('mastery', shown, f);
  // Like the game's Profile → Equipment (Danilo's pick on 2026-12-06): pictures, gold and ticked when
  // mastered, dim when not. Clicking a picture toggles it.
  const tiles = pg.items.map((m) => {
    const isDone = Boolean(state.mastered[m.id]);
    const wishable = m.prime && !isDone && DATA.sets[m.name] && !state.wishlist.includes(m.name);
    const pic = MODS?.img?.mastery?.[m.id];
    return `<div class="mt${isDone ? ' done' : ''}">
      <button type="button" class="mt-toggle" data-action="mastery-tile" data-id="${esc(m.id)}" aria-pressed="${isDone}" title="${esc(m.name)}: ${isDone ? 'mastered, click to unmark' : 'click to mark as mastered'}">
        <span class="mt-pic">${pic ? artImg(pic, '') : ''}${isDone ? '<span class="mt-check" aria-hidden="true">✓</span>' : ''}${m.mr ? `<span class="mt-mr" title="Mastery Rank needed">MR ${m.mr}</span>` : ''}</span>
        <span class="mt-name">${esc(m.name)}</span>
      </button>
      <span class="mt-tags">${m.prime && m.vaulted ? '<span class="badge vault">Vaulted</span>' : ''}${state.wishlist.includes(m.name) ? '<span class="badge wish">Wishlist</span>' : ''}${wishable ? `<button type="button" class="small mt-wish" data-action="wish-add" data-set="${esc(m.name)}">+ Wishlist</button>` : ''}</span>
    </div>`;
  });
  return `
    ${head('Mastery', 'Every masterable item we know of, like Profile → Equipment in the game. Click a picture to mark it mastered. For a fast first fill, pick a category and use “Mark all as mastered” (it covers every match, not only those on screen), or import screenshots of Profile → Equipment in <a href="#data">Data</a>.')}
    <div class="panel" style="margin-bottom:14px">
      <div class="row"><b>${fmtNum(masteryXp(done))}</b> <span class="muted">of ${fmtNum(masteryXp(items))} mastery points ·</span>
        <b>${done.length}</b> <span class="muted">of ${items.length} items</span></div>
      ${bar(masteryXp(done), masteryXp(items))}
    </div>
    ${catTabs('mastery-filter', 'category', f.category ?? '', tabs, ui.masteryPool.length)}
    <div class="toolbar">
      ${searchSuggest(`<input class="grow" type="search" placeholder="Search items" value="${esc(f.q)}" data-input="mastery-q" data-focus="mastery-q" autocomplete="off">`, masteryItems().map((m) => m.name), f.q)}
      ${seg('status', f.status ?? '', [['todo', 'Not mastered'], ['done', 'Mastered'], ['', 'All']])}
      ${seg('prime', f.prime ?? '', [['', 'Any'], ['prime', 'Prime'], ['normal', 'Not prime']])}
      ${sortField('mastery-filter', 'sort', f.sort ?? 'name', [['name', 'Name'], ['mr', 'MR needed'], ['xp', 'Mastery points'], ['type', 'Type']])}
    </div>
    <div class="toolbar">
      <span class="muted small">${shown.length} shown, ${fmtNum(masteryXp(shown.filter((m) => !state.mastered[m.id])))} points still to earn among them</span>
      <span class="spacer"></span>
      <button class="small" data-action="mastery-bulk" data-value="1" ${shown.length ? '' : 'disabled'}>Mark all ${shown.length} as mastered</button>
      <button class="small danger" data-action="mastery-bulk" data-value="0" ${shown.length ? '' : 'disabled'}>Unmark all ${shown.length}</button>
    </div>
    ${shown.length ? `<div class="mt-grid">${tiles.join('')}</div>${pg.more}` : '<div class="empty">Nothing matches these filters.</div>'}
    <p class="small muted">Not tracked yet: Amps, some MOA and Hound parts, Plexus, intrinsics and the star chart.</p>`;
};
const MASTERY_ORDER = ['Warframe', 'Primary', 'Secondary', 'Melee', 'Companion', 'Archwing', 'Necramech', 'Modular'];
ACTIONS['mastery-seg'] = (el) => {
  ui.mastery[el.dataset.key] = el.dataset.value;
  render();
};
ACTIONS['mastery-tile'] = (el) => {
  checkpoint();
  const id = el.dataset.id;
  const name = masteryItems().find((m) => m.id === id)?.name ?? 'Item';
  if (state.mastered[id]) delete state.mastered[id];
  else state.mastered[id] = true;
  save(`${name} ${state.mastered[id] ? 'mastered' : 'not mastered'}`, true);
  render();
};

INPUTS['mastery-q'] = (el) => {
  ui.mastery.q = el.value;
  render();
};
CHANGES['mastery-filter'] = (el) => {
  ui.mastery[el.dataset.key] = el.value;
  render();
};
CHANGES['mastery-toggle'] = (el) => {
  checkpoint();
  if (el.checked) state.mastered[el.dataset.id] = true;
  else delete state.mastered[el.dataset.id];
  save();
  render();
};
ACTIONS['mastery-bulk'] = async (el) => {
  const shown = masteryShown();
  const on = el.dataset.value === '1';
  if (!(await ask(`${on ? 'Mark' : 'Unmark'} all ${shown.length} items matching your filters as ${on ? '' : 'not '}mastered? This includes the ones not on screen yet.`))) return;
  checkpoint();
  for (const m of shown) {
    if (on) state.mastered[m.id] = true;
    else delete state.mastered[m.id];
  }
  save(`${shown.length} items ${on ? 'marked' : 'unmarked'}`, true);
  render();
};

// ---- Market (sell, ducat, dissolve, farm for plat) ---------------------------------------------------------------

function verdictFor(part) {
  const price = priceOf(part);
  const ducats = DATA.parts[part]?.ducats ?? 0;
  if (price == null || price <= 0) return { key: 'hold', label: 'Hold', ratio: null };
  const ratio = ducats / price;
  return ratio >= state.settings.ducatRatio ? { key: 'ducat', label: 'Ducats', ratio } : { key: 'sell', label: 'Sell', ratio };
}

// Complete sets you could assemble from spare parts alone, where the set sells for more than its parts.
function spareSets(need) {
  const out = [];
  for (const [set, s] of Object.entries(DATA.sets)) {
    const k = Math.min(...s.parts.map((p) => Math.floor(spareOf(need, p.name) / p.count)));
    if (!(k >= 1)) continue;
    const setP = setPrice(set);
    const partsP = s.parts.every((p) => priceOf(p.name) != null) ? sum(s.parts.map((p) => priceOf(p.name) * p.count)) : null;
    if (setP != null && partsP != null && setP > partsP) out.push({ set, k, setP, partsP });
  }
  return out.sort((a, b) => b.setP - b.partsP - (a.setP - a.partsP));
}

VIEWS.trade = () => {
  if (ui.tradeSec === 'farm') {
    return `${head('Market: sell, ducats, dissolve or farm', 'Where to farm, ranked by the plat per hour its rewards sell for on warframe.market and by what else it gives you: wishlist relics, mods your builds need, resources you are short of. Each place says what to aim for.')}
      ${pricePanel()}
      ${tradeSwitch('farm')}
      ${farmSpotsPanel()}
      ${MODS ? farmDropsPanel() : ''}`;
  }
  if (ui.tradeSec === 'arcanes' && MODS) {
    const partsN = Object.keys(state.parts).filter((p) => spareOf(needs(), p) > 0).length;
    return `${head('Market: sell, ducats, dissolve or farm', 'Spare arcanes at their ranks, plus arcanes no build uses. Prices are the lowest sell order from a player in game on warframe.market.')}
      ${pricePanel()}
      ${tradeSwitch('arcanes')}
      ${arcSellPanel()}`;
  }
  if (ui.tradeSec === 'mods' && MODS) {
    const partsN = Object.keys(state.parts).filter((p) => spareOf(needs(), p) > 0).length;
    return `${head('Market: sell, ducats, dissolve or farm', 'Spare mods at their ranks, plus mods no build uses. Prices are the lowest sell order from a player in game on warframe.market.')}
      ${pricePanel()}
      ${tradeSwitch('mods')}
      ${modSellPanel()}`;
  }
  const need = needs();
  const f = (ui.trade ??= { q: '', verdict: '', type: '', sort: 'verdict', dir: 'asc' });
  const q = norm(f.q);
  const spares = Object.keys(state.parts)
    .map((p) => ({ p, n: spareOf(need, p), price: priceOf(p), buy: priceEntry(p)?.buy ?? null, ducats: DATA.parts[p]?.ducats ?? 0, v: verdictFor(p) }))
    .filter((r) => r.n > 0);
  const pool = spares.filter((r) => (!q || norm(r.p).includes(q) || partSets(r.p).some((s) => norm(s).includes(q))) && (!f.type || partType(r.p) === f.type));
  const rows = pool.filter((r) => !f.verdict || r.v.key === f.verdict);
  const vN = countBy(pool, (r) => r.v.key);
  const order = { sell: 0, ducat: 1, hold: 2 };
  // Ascending comparisons per column; the header click picks the column and flips the direction.
  const sorters = {
    part: (a, b) => a.p.localeCompare(b.p),
    spare: (a, b) => a.n - b.n,
    price: (a, b) => (a.price ?? -1) - (b.price ?? -1),
    buy: (a, b) => (a.buy ?? -1) - (b.buy ?? -1),
    ducats: (a, b) => a.ducats - b.ducats,
    ratio: (a, b) => (a.v.ratio ?? -1) - (b.v.ratio ?? -1),
    verdict: (a, b) => order[a.v.key] - order[b.v.key] || (b.price ?? 0) * b.n - (a.price ?? 0) * a.n,
    value: (a, b) => (b.price ?? 0) * b.n - (a.price ?? 0) * a.n,
  };
  // Sort picks a column and a direction that reads best for it (most plat first, names A to Z).
  const desc = { price: true, buy: true, ducats: true, ratio: true, spare: true };
  rows.sort((a, b) => (desc[f.sort] ? -1 : 1) * (sorters[f.sort] ?? sorters.verdict)(a, b) || a.p.localeCompare(b.p));
  const th = (key, label, cls = '') => sortHeader('trade', f, key, label, cls);
  const filtered = rows.length !== spares.length;
  const sellPile = rows.filter((r) => r.v.key === 'sell');
  const ducatPile = rows.filter((r) => r.v.key === 'ducat');
  const sets = spareSets(need);
  const pg = page('trade', rows, f);
  const types = [...new Set(spares.map((r) => partType(r.p)))].sort();
  const opt = (v, l, cur) => `<option value="${esc(v)}"${cur === v ? ' selected' : ''}>${esc(l)}</option>`;

  return `
    ${head('Market: sell, ducats, dissolve or farm', 'Spare parts are the ones you own beyond what your wishlist needs. Prices are the lowest sell order from a player in game on warframe.market, at the time of the last refresh.')}
    ${pricePanel()}
    ${tradeSwitch('parts')}
    <div class="panel" style="margin-bottom:14px">
      <label class="row">Trade for ducats when one plat is worth at least
        <input type="number" min="1" step="1" value="${state.settings.ducatRatio}" data-change="ratio" data-focus="ratio" aria-label="Ducats per plat"> ducats</label>
      <p class="small muted" style="margin:6px 0 0">A part that sells for 5p and gives 100 ducats returns 20 ducats per plat, so it goes to Baro at a threshold of 10. Lower the number to send more to Baro.</p>
    </div>
    ${
      spares.length
        ? `${catTabs('trade-filter', 'verdict', f.verdict ?? '', [['sell', 'Sell', vN.get('sell') ?? 0], ['ducat', 'Ducats', vN.get('ducat') ?? 0], ['hold', 'No price', vN.get('hold') ?? 0]].filter((x) => x[2]), pool.length)}
           <div class="toolbar">
             ${searchSuggest(`<input class="grow" type="search" placeholder="Search spare parts or sets" value="${esc(f.q)}" data-input="trade-q" data-focus="trade-q" autocomplete="off">`, [...spares.map((r) => r.p), ...spares.flatMap((r) => partSets(r.p))], f.q)}
             <label class="field">Type<select data-change="trade-filter" data-key="type">${opt('', 'All', f.type)}${types.map((t) => opt(t, t, f.type)).join('')}</select></label>
             ${sortField('trade-filter', 'sort', f.sort in sorters ? f.sort : 'verdict', [['verdict', 'What to do'], ['value', 'Plat of the pile'], ['price', 'Price'], ['ratio', 'Ducats per plat'], ['ducats', 'Ducats'], ['spare', 'Spare count'], ['part', 'Name']])}
             <span class="muted small tb-count">${rows.length} of ${spares.length} parts</span>
           </div>`
        : ''
    }
    ${
      rows.length
        ? `<div class="table-wrap"><table class="slim tight trade-table">
            <colgroup><col><col class="c-num"><col class="c-num"><col class="c-act"></colgroup>
            <thead><tr><th>Part</th><th class="num">Plat</th><th class="num">Ducats</th><th class="pad-l">What to do</th></tr></thead>
            <tbody>${pg.items
              .map(
                (r) => `<tr>
                  <td><div class="row" style="flex-wrap:nowrap">${partPic(r.p)}<span>${marketUrl(r.p) ? `<a href="${esc(marketUrl(r.p))}" target="_blank" rel="noopener">${esc(r.p)}</a>` : esc(r.p)}${priceEntry(r.p)?.stale ? ' <span class="badge" title="Last refresh failed, showing an older price">old</span>' : ''}<span class="sub">${r.n} spare</span></span></div></td>
                  <td class="num"><b>${fmtP(r.price)}</b><span class="sub">${r.buy != null ? `${fmtP(r.buy)} instant sell` : 'no buyers'}</span></td>
                  <td class="num"><b>${fmtD(r.ducats)}</b><span class="sub">${r.v.ratio == null ? '–' : `${fmtNum(r.v.ratio, 1)} per plat`}</span></td>
                  <td class="pad-l"><span class="vtag ${r.v.key}">${r.v.key === 'hold' ? 'NO PRICE' : r.v.label.toUpperCase()}</span> ${r.v.key === 'sell' ? sellLink(r.p) : ''}<button class="small" data-action="part-sold" data-part="${esc(r.p)}" title="Take one out of your inventory">${r.v.key === 'ducat' ? 'Traded' : 'Sold'}</button></td>
                </tr>`,
              )
              .join('')}</tbody>
          </table></div>
          ${pg.more}
          <div class="grid stats" style="margin-top:14px">
            ${stat(filtered ? 'Sell pile (shown)' : 'Sell pile', fmtP(sum(sellPile.map((r) => r.price * r.n))), `${sum(sellPile.map((r) => r.n))} parts`)}
            ${stat(filtered ? 'Ducat pile (shown)' : 'Ducat pile', fmtD(sum(ducatPile.map((r) => r.ducats * r.n))), `${sum(ducatPile.map((r) => r.n))} parts for Baro Ki'Teer`)}
          </div>`
        : spares.length
          ? '<div class="empty">No spare part matches these filters.</div>'
          : '<div class="empty">No spare parts. Everything you own is needed by your wishlist, or you have not added parts yet.</div>'
    }
    ${
      sets.length
        ? `<div class="panel" style="margin-top:14px"><h3>Sell these as full sets</h3>
            <p class="small muted">Your spare parts complete these sets, and the set sells for more than the parts one by one.</p>
            <div class="rewards">${sets
              .map((s) => `<div class="reward"><span><b>${esc(s.set)}</b>${s.k > 1 ? ` ×${s.k}` : ''}</span><span class="meta">set ${fmtP(s.setP)} vs parts ${fmtP(s.partsP)} (+${fmtP(s.setP - s.partsP)})</span></div>`)
              .join('')}</div></div>`
        : ''
    }`;
};

// The Market tab's sections, switched at the top, each with how many rows it has and the plat its sell
// pile is worth, so the long lists do not bury each other.
function partSellPile() {
  const need = needs();
  return Object.keys(state.parts)
    .map((p) => ({ n: spareOf(need, p), price: priceOf(p), v: verdictFor(p) }))
    .filter((r) => r.n > 0);
}
function tradeSwitch(cur) {
  const parts = partSellPile();
  const mods = MODS ? modSellRows() : [];
  const arcs = MODS ? arcSellRows() : [];
  const plat = (xs) => sum(xs);
  const tabs = [
    ['parts', 'Prime parts', parts.length, plat(parts.filter((r) => r.v.key === 'sell').map((r) => r.n * (r.price ?? 0)))],
    ['mods', 'Mods', mods.length, plat(mods.filter((r) => r.verdict === 'sell').map((r) => r.n * (r.sell ?? r.buy ?? 0)))],
    ['arcanes', 'Arcanes', arcs.length, plat(arcs.filter((r) => r.verdict === 'sell').map((r) => r.total))],
  ];
  return `<div class="seg market-seg" style="margin:0 0 14px">${tabs
    .map(([v, l, n, p]) => `<button class="${cur === v ? 'primary' : ''}" data-action="trade-section" data-sec="${v}" title="${n} to sell or trade, ${fmtP(p)} in the sell pile">${l} · ${n}${p ? ` <span class="seg-sub">${fmtP(p)}</span>` : ''}</button>`)
    .join('')}<button class="${cur === 'farm' ? 'primary' : ''}" data-action="trade-section" data-sec="farm" title="Missions and drops worth the most plat">Farm for plat</button></div>`;
}
CHANGES['relic-sure'] = (el) => {
  const v = Number(el.value);
  if (v === 90) delete state.settings.relicSure;
  else state.settings.relicSure = v;
  save('Saved');
  render();
};
ACTIONS['trade-section'] = (el) => {
  ui.tradeSec = el.dataset.sec;
  render();
};

// ---- Farm for plat ------------------------------------------------------------------------
// A relic is worth whichever is more: selling it sealed (intact, see below) or opening it intact
// and selling the expected part. A mission is worth the sum over its reward table of the chance per
// reward times that value (farm.json e, rotations A A B C for endless missions).
const sealedValue = (name) => {
  const e = priceEntry(name);
  return Math.max(e?.buy ?? 0, (e?.sellers ?? 0) >= 3 ? e?.sell ?? 0 : 0);
};
const relicValue = (name) => {
  const r = name.replace(/ Relic$/, '');
  if (!DATA.relics[r]) return { plat: 0, how: '' };
  // Few players sell relics, and one seller asking 120p for a relic others buy at 8p is not a price.
  // Sealed relics count at the best buy order, or the lowest sell when at least three players sell.
  const sealed = sealedValue(name);
  const open = relicEV(r, 'intact').plat;
  if (sealed >= open) return { plat: sealed, how: 'sell sealed' };
  // Opening wins: the part that makes it worth it, the reward adding the most plat on average.
  const goal = DATA.relics[r].rewards
    .map((w) => ({ item: w.item, price: priceOf(w.item) ?? 0, chance: w.chance.intact }))
    .sort((a, b) => b.price * b.chance - a.price * a.chance)[0];
  return { plat: open, how: 'open intact', goal };
};
// Minutes one reward takes, by mission type: estimates (no feed has them), Danilo agreed on
// 2026-12-06. A bounty is a whole run with its four stage rewards, endless types are one rotation.
const MISSION_MINUTES = {
  Capture: 2, Excavation: 2.5, Interception: 3, Disruption: 3, Rescue: 3,
  Defense: 4, Exterminate: 4, Spy: 4, Sabotage: 4, 'Void Flood': 4, Alchemy: 4, Ascension: 4, Arena: 4, Pursuit: 4, Rush: 4,
  Survival: 5, 'Mobile Defense': 5, 'Void Cascade': 5, 'Void Armageddon': 5, Hijack: 5, Assassination: 5, Defection: 5,
  'Infested Salvage': 5, 'Shrine Defense': 5, "Follie's Hunt": 5,
  'Profit-Taker': 6, 'Isolation Vault': 8, Bounty: 10, Skirmish: 12,
};
const minutesFor = (m) => MISSION_MINUTES[missionKind(m)] ?? MISSION_MINUTES[m.type] ?? 5;

// What one item from a reward table sells for: mods and arcanes unranked, relics at relicValue.
// Under the dissolve threshold an item is not worth a trade (the Market says Dissolve), so it counts 0.
function rewardPlat(name) {
  const p = MODPRICES[name] ?? ARCPRICES[name];
  const v = / Relic$/.test(name) ? relicValue(name).plat : p?.r0?.sell ?? p?.r0?.sellMed ?? 0;
  return v >= dissolveBelow() ? v : 0;
}

// Every farmable place (and live fissure), scored on plat per hour (up to 100 points, the best place
// gets 100) and on what else it is good for (up to 50 points each, the best place for that gets 50):
// wishlist relics or a fissure crack for a missing part, mods and arcanes your builds still need,
// resources you are short of. Criteria agreed with Danilo on 2026-12-06.
function farmSpots() {
  if (!FARM) return [];
  const partNeed = needs();
  const resNeed = resourceNeeds();
  const shortRes = new Set(FARM.resources.filter((r) => shortOf(resNeed, r) > 0));
  const bn = MODS ? buildNeeds() : { mods: new Map() };
  const needMods = new Set([...bn.mods.keys()].filter((n) => modRank(n) == null));
  const needArcs = new Set([...arcaneNeeds()].filter(([n, e]) => (arcRank(n) ?? -1) < e.rank).map(([n]) => n));
  const now = Date.now();
  const entries = [
    ...FARM.missions.map((m) => ({ m, fissure: null })),
    ...(fissures.list ?? []).filter((x) => x.expiry > now).map((x) => ({ m: fissureMission(x), fissure: x })),
  ];
  const rows = entries.map(({ m, fissure }) => {
    const min = minutesFor(m);
    const ground = isStarNode(m) && !m.storm;
    const steel = fissure ? fissure.hard : true;
    const bonus = ground ? m.bonus + (steel ? 100 : 0) : 0;
    // Plat: every reward that sells, price times chance per reward.
    const sells = m.rewards
      .map((x) => ({ ...x, price: rewardPlat(x.i) }))
      .filter((x) => x.price > 0)
      .map((x) => ({ ...x, plat: x.e * x.price }))
      .sort((a, b) => b.plat - a.plat);
    let platPer = sum(sells.map((x) => x.plat));
    // A fissure crack uses up one of your relics: it only adds what opening beats selling it sealed.
    let crackPlat = null;
    if (fissure) {
      const mine = Object.keys(state.relics).filter((n) => DATA.relics[n] && (fissure.tier === 'Omnia' || DATA.relics[n].era === fissure.tier));
      const best = mine
        .map((n) => ({ relic: n, gain: relicEV(n, bestRef(n)).plat - (bestRef(n) === 'intact' ? sealedValue(`${n} Relic`) : 0) }))
        .sort((a, b) => b.gain - a.gain)[0];
      if (best && best.gain > 0) {
        crackPlat = best;
        platPer += best.gain;
      }
    }
    // Usefulness signals, each in its own unit, scaled further down.
    const wishRelics = m.rewards
      .filter((x) => DATA.relics[x.i.replace(/ Relic$/, '')])
      .map((x) => {
        const relic = x.i.replace(/ Relic$/, '');
        const part = DATA.relics[relic].rewards.filter((w) => missingOf(partNeed, w.item) > 0).sort((a, b) => b.chance.intact - a.chance.intact)[0];
        return { ...x, relic, part: part?.item, value: x.e * wantedChance(relic, 'intact', partNeed) };
      })
      .filter((x) => x.value > 0)
      .sort((a, b) => b.value - a.value);
    const crack = fissure ? bestCrack(fissure.tier, partNeed) : null;
    const forBuilds = m.rewards.filter((x) => needMods.has(x.i) || needArcs.has(x.i)).sort((a, b) => b.e - a.e);
    const here = ground ? (FARM.planets[m.planet] ?? []).filter((r) => shortRes.has(r)) : [];
    const resRewards = m.rewards.filter((x) => shortRes.has(x.i));
    return {
      m, fissure, min, sells, crackPlat, wishRelics, crack, forBuilds, here, resRewards, platPer,
      platHour: (platPer * 60) / min,
      wish: (sum(wishRelics.map((x) => x.value)) + (crack?.chance ?? 0)) / min,
      builds: sum(forBuilds.map((x) => x.e)) / min,
      res: (here.length * (1 + bonus / 100) + sum(resRewards.map((x) => Math.min(1, x.e / Math.max(1, shortOf(resNeed, x.i)))))) / min,
    };
  });
  const top = (k) => Math.max(0, ...rows.map((r) => r[k]));
  const tops = { platHour: top('platHour'), wish: top('wish'), builds: top('builds'), res: top('res') };
  const pts = (v, max, full) => (max ? Math.round((v / max) * full) : 0);
  for (const r of rows) {
    r.pts = { plat: pts(r.platHour, tops.platHour, 100), wish: pts(r.wish, tops.wish, 50), builds: pts(r.builds, tops.builds, 50), res: pts(r.res, tops.res, 50) };
    r.score = r.pts.plat + r.pts.wish + r.pts.builds + r.pts.res;
  }
  return rows;
}

// What a place gives, as chips coloured by goal (Danilo, 2026-12-06): gold for plat, green for the
// wishlist, blue for builds, violet for resources. goals limits them to the goals switched on.
function aimChips(r, goals = { plat: true, wish: true, builds: true, res: true }) {
  const pct = (e) => fmtPct(e * 100);
  const out = [];
  if (goals.plat) {
    for (const x of r.sells.slice(0, 3)) {
      const where = `${pct(x.e)}${x.r ? ` (rot. ${x.r})` : ''}`;
      const rv = / Relic$/.test(x.i) ? relicValue(x.i) : null;
      // A relic says what it is for: selling it sealed, or opening it for a given part.
      const what = !rv
        ? `<b>${esc(x.i)}</b> ${where} → sell ${fmtP(x.price)}`
        : rv.how === 'sell sealed'
          ? `<b>${esc(x.i)}</b> ${where} → sell it sealed ${fmtP(rv.plat)}`
          : `<b>${esc(x.i)}</b> ${where} → open it for <b>${esc(rv.goal.item)}</b> ${fmtP(rv.goal.price)} (${fmtPct(rv.goal.chance)}), ≈${fmtP(rv.plat, 1)} a crack`;
      out.push(`<span class="aim plat">${what}</span>`);
    }
    if (r.crackPlat) out.push(`<span class="aim plat">Crack <b>${esc(r.crackPlat.relic)}</b> +${fmtP(r.crackPlat.gain, 1)}</span>`);
  }
  if (goals.wish) {
    for (const x of r.wishRelics.slice(0, 2)) out.push(`<span class="aim wish"><b>${esc(x.relic)}</b> ${pct(x.e)}${x.part ? ` for ${esc(x.part)}` : ''}</span>`);
    if (r.crack) out.push(`<span class="aim wish">Crack <b>${esc(r.crack.relic)}</b>, ${fmtPct(r.crack.chance)} for your wishlist</span>`);
  }
  if (goals.builds) for (const x of r.forBuilds.slice(0, 3)) out.push(`<span class="aim build"><b>${esc(x.i)}</b> ${pct(x.e)}${x.r ? ` (rot. ${x.r})` : ''}</span>`);
  if (goals.res) {
    const res = [...new Set([...r.here, ...r.resRewards.map((x) => x.i)])];
    if (res.length) out.push(`<span class="aim res">Short: ${res.slice(0, 4).map(esc).join(', ')}</span>`);
  }
  return out.join('');
}

function farmSpotsPanel() {
  const f = (ui.farmplat ??= { q: '', type: '', fiss: '' });
  if (!fissures.list && !fissures.busy && !fissures.error) loadFissures();
  const all = farmSpots();
  const q = norm(f.q);
  const rows = all
    .filter(
      (r) =>
        r.platHour > 0 &&
        (!f.type || missionKind(r.m) === f.type) &&
        (f.fiss === '' || (f.fiss === 'only' ? r.fissure : !r.fissure)) &&
        (!q || norm(`${r.m.node} ${r.m.planet} ${r.m.type} ${r.sells.map((x) => x.i).join(' ')}`).includes(q)),
    )
    .sort((a, b) => b.platHour - a.platHour || a.m.node.localeCompare(b.m.node));
  const kinds = [...new Set(all.map((r) => missionKind(r.m)))].sort();
  const pg = page('farmplat', rows, f);
  const opt = (v, l, cur) => `<option value="${esc(v)}"${cur === v ? ' selected' : ''}>${esc(l)}</option>`;
  const pct = (e) => fmtPct(e * 100);
  const aim = (r) => aimChips(r);
  return `<div class="panel">
    <h3>Where to farm</h3>
    <details class="note small"><summary><b>How places are scored</b></summary>
      <p><b>Ranked by plat per hour</b> = each reward's price × its chance per reward, added up, × 60 ÷ minutes per reward. Mods and arcanes count unranked, a relic at the more of opening it intact or selling it sealed. Anything under your dissolve threshold (${dissolveBelow()}p, set in the Mods section) is not worth a trade and counts 0.</p>
      <p><b>The coloured chips</b> say what else a place is good for: relics with a part your wishlist is missing (and, in a fissure, cracking one of yours), mods and arcanes your builds lack, resources you are short of. To rank places by those too, use the Missions tab.</p>
      <p><b>Minutes per reward</b> are estimates: Capture 2, Excavation 2.5, Interception, Disruption and Rescue 3, Defense, Exterminate, Spy and Sabotage 4, Survival and Mobile Defense 5 (one rotation), a bounty run 10, Railjack 12, others 5. Endless missions count rotations A, A, B, C, bounties the four stage rewards over the three rotations. A fissure crack only adds the plat opening your relic beats selling it sealed. Only what drops today counts, and drops from killing a given enemy are not here.</p>
    </details>
    <div class="toolbar">
      ${searchSuggest(`<input type="search" placeholder="Search place or item" value="${esc(f.q)}" data-input="farmplat-q" data-focus="farmplat-q" aria-label="Search places" autocomplete="off">`, all.flatMap((r) => [r.m.node, r.m.planet, ...r.sells.map((x) => x.i)]), f.q)}
      <label class="field">Mission<select data-change="farmplat" data-key="type">${opt('', 'All', f.type)}${kinds.map((t) => opt(t, t, f.type)).join('')}</select></label>
      <label class="field">Fissures<select data-change="farmplat" data-key="fiss">${opt('', 'With fissures', f.fiss)}${opt('only', 'Only fissures', f.fiss)}${opt('none', 'No fissures', f.fiss)}</select></label>
      <span class="muted small">${rows.length} places${fissures.busy ? ' · reading fissures…' : ''}</span>
    </div>
    <p class="small muted" style="margin:0 0 8px">Colours: <b class="t-plat">plat</b> to sell, <b class="t-wish">wishlist</b> relics or cracks, <b class="t-builds">mods and arcanes your builds lack</b>, <b class="t-res">resources you are short of</b>.</p>
    ${
      rows.length
        ? `<div class="table-wrap"><table class="farm-table">
            <thead><tr><th>Where</th><th class="num">Plat / hour</th><th>Aim for</th></tr></thead>
            <tbody>${pg.items
              .map((r) => `<tr>
                <td><b>${esc(r.m.node)}</b> <span class="muted small">${esc(r.m.planet)}</span><br><span class="small">${esc(missionKind(r.m) === r.m.type ? r.m.type : r.m.type.replace(/^Level /, 'Lv '))}</span>
                  ${r.fissure ? `<br><span class="badge void">${esc(r.fissure.tier)} fissure${r.fissure.hard ? ', Steel Path' : r.fissure.storm ? ', Void Storm' : ''}</span>` : ''}</td>
                <td class="num"><b>${fmtP(r.platHour)}</b><div class="small muted">${fmtP(r.platPer, 1)} per reward<br>~${r.min} min each</div></td>
                <td><div class="aims">${aim(r) || '<span class="muted small">Nothing that sells</span>'}</div></td>
              </tr>`)
              .join('')}</tbody></table></div>${pg.more}`
        : `<div class="empty">No farm data or prices loaded.</div>`
    }
  </div>`;
}
INPUTS['farmplat-q'] = (el) => {
  ui.farmplat.q = el.value;
  render();
};
CHANGES['farmplat'] = (el) => {
  ui.farmplat[el.dataset.key] = el.value;
  render();
};

// Mods and arcanes worth farming: unranked market price times the drop chance of their best source
// (mods.json d, from the drop tables). Plat per 100 tries compares a 2% drop with a 0.1% one.
function farmDropRows() {
  const rows = [];
  const add = (kind, name, info, p) => {
    const price = p?.r0?.sell ?? p?.r0?.sellMed ?? null;
    if (price == null || !info.d?.length) return;
    // A 100% source is a vendor (syndicate, Conclave or Simaris standing), not a drop.
    const drops = info.d.filter((x) => x[1] < 100);
    const shops = info.d.filter((x) => x[1] >= 100);
    const base = { kind, name, info, price, slug: p.slug };
    if (drops.length) {
      const [src, chance] = drops.reduce((a, b) => (b[1] > a[1] ? b : a));
      rows.push({ ...base, how: 'drop', src, chance, per100: price * chance, more: drops.length - 1 });
    }
    if (shops.length) rows.push({ ...base, how: 'shop', src: shops.map((x) => x[0]).join(', '), chance: 100, per100: price * 100, more: 0 });
  };
  for (const [n, info] of Object.entries(MODS.mods)) add('Mod', n, info, MODPRICES[n]);
  for (const [n, info] of Object.entries(MODS.arcanes)) add('Arcane', n, info, ARCPRICES[n]);
  return rows;
}
function farmDropsPanel() {
  // Drops now live in Where to farm (per place and per hour). This keeps what is bought with standing.
  const f = (ui.farmdrop ??= { q: '', kind: '', sort: 'price', min: 10, how: 'shop' });
  const q = norm(f.q);
  const shop = f.how === 'shop';
  const rows = farmDropRows()
    .filter((r) => r.how === f.how && (!f.kind || r.kind === f.kind) && r.price >= (f.min || 0) && (!q || norm(`${r.name} ${r.src}`).includes(q)))
    .sort((a, b) => (shop || f.sort === 'price' ? b.price - a.price : b.per100 - a.per100) || a.name.localeCompare(b.name));
  const pg = page('farmdrop', rows, f);
  const opt = (v, l, cur) => `<option value="${esc(v)}"${String(cur) === String(v) ? ' selected' : ''}>${esc(l)}</option>`;
  return `<div class="panel" style="margin-top:14px">
    <h3>Buy with standing and sell</h3>
    <p class="small muted">${
      shop
        ? 'Mods and arcanes a syndicate, Conclave or Cephalon Simaris sells for standing, at their unranked price. Standing you would spend anyway can turn into plat this way.'
        : 'Unranked price (lowest sell order from a player in game) and the best place each one drops. Plat per 100 tries is price × chance, a try being one kill, one container or one reward, depending on the source. Rare items can take a while to sell.'
    }</p>
    <div class="toolbar">
      ${searchSuggest(`<input type="search" placeholder="Search item or source" value="${esc(f.q)}" data-input="farmdrop-q" data-focus="farmdrop-q" aria-label="Search drops" autocomplete="off">`, farmDropRows().filter((r) => r.how === f.how).map((r) => r.name), f.q)}
      <label class="field">Kind<select data-change="farmdrop" data-key="kind">${opt('', 'Mods and arcanes', f.kind)}${opt('Mod', 'Mods', f.kind)}${opt('Arcane', 'Arcanes', f.kind)}</select></label>
      <label class="field">Price at least<select data-change="farmdrop" data-key="min">${[0, 5, 10, 20, 50].map((v) => opt(v, v ? `${v}p` : 'Any', f.min)).join('')}</select></label>
      ${shop ? '' : `<label class="field">Sort<select data-change="farmdrop" data-key="sort">${opt('per100', 'Plat per 100 tries', f.sort)}${opt('price', 'Price', f.sort)}</select></label>`}
      <span class="muted small">${rows.length} shown</span>
    </div>
    ${
      rows.length
        ? `<div class="table-wrap"><table>
            <thead><tr><th>Item</th><th class="num">Price</th><th>${shop ? 'Sold by' : 'Best source'}</th>${shop ? '' : '<th class="num">Chance</th><th class="num">Per 100 tries</th>'}</tr></thead>
            <tbody>${pg.items
              .map((r) => `<tr>
                <td><div class="row" style="flex-wrap:nowrap">${r.kind === 'Arcane' ? arcFig(r.info, 'arc-xs') : artImg(r.info.i, 'thumb')}<span>${r.slug ? `<a href="https://warframe.market/items/${esc(r.slug)}" target="_blank" rel="noopener">${esc(r.name)}</a>` : esc(r.name)}<br><span class="muted small">${r.kind}${r.info.t ? ` · ${esc(r.info.t)}` : ''}</span></span></div></td>
                <td class="num">${fmtP(r.price)}</td>
                <td>${esc(r.src)}${r.more ? ` <span class="muted small">+${r.more} more</span>` : ''}</td>
                ${shop ? '' : `<td class="num">${fmtPct(r.chance)}</td><td class="num"><b>${fmtP(r.per100, 1)}</b></td>`}
              </tr>`)
              .join('')}</tbody></table></div>${pg.more}`
        : `<div class="empty">Nothing matches. Lower the price filter.</div>`
    }
  </div>`;
}
INPUTS['farmdrop-q'] = (el) => {
  ui.farmdrop.q = el.value;
  render();
};
ACTIONS['farmdrop-how'] = (el) => {
  ui.farmdrop.how = el.dataset.how;
  render();
};
CHANGES['farmdrop'] = (el) => {
  const k = el.dataset.key;
  ui.farmdrop[k] = k === 'min' ? Number(el.value) : el.value;
  render();
};

// ---- Arcanes to sell or dissolve -----------------------------------------------------
// Like the mods: spare copies at their own ranks, and your copy when no build uses it. A max rank one
// sells at the maxed price, an unranked one at the unranked price, one in between at its copies times
// the unranked price (the market lists only those two). When your unranked spares make a max rank
// one that sells for more than they do one by one, the row says to fuse them first.
function arcSellRows() {
  const need = arcaneNeeds();
  const rows = [];
  const priceAt = (p, r, max) => {
    const r0 = p?.r0?.sell ?? p?.r0?.sellMed ?? null;
    const top = p?.top?.sell ?? p?.top?.sellMed ?? null;
    if (r >= max && top != null) return { each: top, buy: p?.top?.buy ?? null, est: false };
    return { each: r0 == null ? null : r0 * arcaneCopies(r), buy: p?.r0?.buy == null ? null : p.r0.buy * arcaneCopies(r), est: r > 0 };
  };
  for (const name of new Set([...Object.keys(state.arcanes), ...Object.keys(state.arcSpares)])) {
    const info = MODS.arcanes[name];
    if (!info) continue;
    const p = ARCPRICES[name];
    const add = (rank, n, kind) => {
      const pr = priceAt(p, rank, info.max);
      const unit = pr.each ?? pr.buy ?? 0;
      rows.push({ name, rank, n, kind, ...pr, slug: p?.slug, total: n * unit, verdict: unit < dissolveBelow() ? 'dissolve' : 'sell' });
    };
    for (const [r, n] of Object.entries(sparesOf('arc', name))) add(Number(r), n, 'spare');
    if (state.arcanes[name] != null && !need.has(name)) add(state.arcanes[name], 1, 'copy');
    const r0 = sparesOf('arc', name)[0] ?? 0;
    const per = arcaneCopies(info.max);
    const top = p?.top?.sell ?? p?.top?.sellMed ?? null;
    const each = p?.r0?.sell ?? p?.r0?.sellMed ?? null;
    const row = rows.find((x) => x.name === name && x.kind === 'spare' && x.rank === 0);
    if (row && r0 >= per && top != null && each != null && top > per * each) {
      row.fuse = Math.floor(r0 / per);
      row.fusePrice = top;
      row.per = per;
      row.verdict = 'sell';
    }
  }
  return rows.sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
}
function arcSellPanel() {
  const f = (ui.arcsell ??= { verdict: '' });
  const all = arcSellRows();
  const rows = all.filter((r) => !f.verdict || r.verdict === f.verdict);
  const vN = countBy(all, (r) => r.verdict);
  const pg = page('arcsell', rows, f);
  const opt = (v, l, cur) => `<option value="${v}"${String(cur) === String(v) ? ' selected' : ''}>${l}</option>`;
  return `<div class="panel">
    <h3>Arcanes to sell or dissolve</h3>
    <p class="small muted">Your spare copies at their ranks, and your copy of an arcane no build uses. A rank between unranked and max is priced as its copies unranked (≈). When a max rank one sells for more than its copies, fuse them first. Set spares in the <a href="#arcanes">Arcanes</a> tab.</p>
    <label class="row" style="margin:8px 0">Dissolve for Vosfor when a copy sells for less than
      <input type="number" min="1" step="1" value="${dissolveBelow()}" data-change="dissolve-below" data-focus="dissolve-below-arc" style="width:70px"> plat</label>
    ${all.length ? catTabs('arcsell-filter', 'verdict', f.verdict ?? '', [['sell', 'Sell', vN.get('sell') ?? 0], ['dissolve', 'Dissolve', vN.get('dissolve') ?? 0]], all.length) : ''}
    <div class="toolbar">
      <span class="muted small tb-count">sell ${fmtP(sum(rows.filter((r) => r.verdict === 'sell').map((r) => r.total)))} · dissolve ${fmtNum(sum(rows.filter((r) => r.verdict === 'dissolve').map((r) => r.n)))} copies</span>
    </div>
    ${
      rows.length
        ? `<div class="table-wrap"><table class="slim tight">
            <colgroup><col><col class="c-num"><col class="c-act"></colgroup>
            <thead><tr><th>Arcane</th><th class="num">Plat</th><th class="pad-l">What to do</th></tr></thead>
            <tbody>${pg.items
              .map((r) => `<tr>
                <td><div class="row" style="flex-wrap:nowrap">${arcFig(MODS.arcanes[r.name], 'arc-xs')}<span>${r.slug ? `<a href="https://warframe.market/items/${esc(r.slug)}" target="_blank" rel="noopener">${esc(r.name)}</a>` : esc(r.name)}<span class="sub">${r.kind === 'spare' ? `Spare R${r.rank}` : `Your R${r.rank} copy, in no build`}${r.n > 1 ? ` ×${fmtNum(r.n)}` : ''}</span></span></div>
                  ${r.fuse ? `<div class="small ok">Fuse ${r.fuse} max rank (${r.per} copies each) and sell for ${fmtP(r.fusePrice)} each</div>` : ''}</td>
                <td class="num"><b>${r.est && r.each != null ? '≈' : ''}${fmtP(r.each ?? r.buy)}</b><span class="sub">${r.n > 1 ? `${fmtP(r.total)} in all` : 'each'}</span></td>
                <td class="pad-l"><span class="vtag ${r.verdict}">${r.verdict === 'sell' ? 'SELL' : 'DISSOLVE'}</span> <button class="small" data-action="arc-sold" data-name="${esc(r.name)}" data-kind="${r.kind}" data-rank="${r.rank}" title="Take one copy out of your arcanes">${r.verdict === 'sell' ? 'Sold 1' : 'Dissolved 1'}</button></td>
              </tr>`)
              .join('')}</tbody></table></div>${pg.more}`
        : `<div class="empty">${Object.keys(state.arcanes).length ? 'No spare arcanes, and your builds use every arcane you have.' : 'No arcanes yet. Add yours in the <a href="#arcanes">Arcanes</a> tab.'}</div>`
    }
  </div>`;
}
CHANGES['arcsell-filter'] = (el) => {
  ui.arcsell[el.dataset.key] = el.value;
  render();
};
ACTIONS['arc-sold'] = (el) => {
  checkpoint();
  const { name, kind, rank } = el.dataset;
  if (kind === 'spare') setSpare('arc', name, Number(rank), (sparesOf('arc', name)[rank] ?? 0) - 1);
  else delete state.arcanes[name];
  save(`${el.dataset.name}: one copy out`, true);
  render();
};

// ---- Mods to sell or dissolve ------------------------------------------------------
// Spare copies at their ranks, and your copy of a mod no build uses, each priced at its rank: maxed
// at the max rank price, anything else at the unranked one (the market has few orders in between). Sorted by price, highest first.
// Verdict, like ducats for parts: a mod that sells for less than settings.dissolveBelow plat (or has
// no live orders) is not worth a trade, so dissolve it for Endo, otherwise sell it.
const DISSOLVE_BELOW = 5;
const dissolveBelow = () => state.settings.dissolveBelow ?? DISSOLVE_BELOW;
const modVerdict = (r) => ((r.sell ?? r.buy ?? 0) < dissolveBelow() ? 'dissolve' : 'sell');
const modPrice = (p, rank) => {
  const at = rank > 0 && rank >= p.max && p.top ? p.top : p.r0;
  return { sell: at?.sell ?? at?.sellMed ?? null, buy: at?.buy ?? null, maxed: at === p.top && rank > 0 };
};
function modSellRows() {
  const used = buildNeeds().mods;
  const rows = [];
  for (const name of new Set([...Object.keys(state.mods), ...Object.keys(state.modSpares)])) {
    const p = MODPRICES[name];
    if (!p) continue;
    for (const [r, n] of Object.entries(sparesOf('mod', name)))
      rows.push({ name, kind: 'spare', n, rank: Number(r), ...modPrice(p, Number(r)), what: `${n} spare${n > 1 ? 's' : ''} at R${r}` });
    const rank = state.mods[name];
    if (rank != null && !used.has(name))
      rows.push({ name, kind: 'copy', n: 1, rank, ...modPrice(p, rank), what: `Your R${rank} copy, in no build` });
  }
  for (const r of rows) r.verdict = modVerdict(r);
  return rows;
}
function modSellPanel() {
  const f = (ui.modsell ??= { min: 0, kind: '', verdict: '' });
  const all = modSellRows();
  const pool = all.filter((r) => (r.sell ?? r.buy ?? 0) >= f.min && (!f.kind || r.kind === f.kind));
  const vN = countBy(pool, (r) => r.verdict);
  const rows = pool.filter((r) => !f.verdict || r.verdict === f.verdict).sort((a, b) => (b.sell ?? b.buy ?? 0) - (a.sell ?? a.buy ?? 0) || a.name.localeCompare(b.name));
  const pg = page('modsell', rows, f);
  const opt = (v, l, cur) => `<option value="${v}"${String(cur) === String(v) ? ' selected' : ''}>${l}</option>`;
  const owned = Object.keys(state.mods).length + Object.keys(state.modSpares).length;
  return `<div class="panel" style="margin-top:14px">
    <h3>Mods to sell or dissolve</h3>
    <p class="small muted">Spare copies at their ranks, and your copy of a mod no build uses, each priced at its rank (maxed, or unranked for anything below max). Lowest sell order from a player in game, mod prices from ${MODPRICES_AT ? new Date(MODPRICES_AT).toLocaleDateString('en', { month: 'short', day: 'numeric' }) : 'never'}. Set spares in the <a href="#mods">Mods</a> tab.</p>
    <label class="row" style="margin:8px 0">Dissolve for Endo when a mod sells for less than
      <input type="number" min="1" step="1" value="${dissolveBelow()}" data-change="dissolve-below" data-focus="dissolve-below" aria-label="Dissolve below this many plat"> plat</label>
    <p class="small muted" style="margin:0 0 8px">Below that a trade is not worth your time, and mods with no live orders cannot be sold, so they go to Dissolve. Raise the number to dissolve more.</p>
    ${
      !Object.keys(MODPRICES).length
        ? '<div class="empty">No mod prices yet. They refresh once a day.</div>'
        : !owned
          ? '<div class="empty">No mods yet. Add yours in the <a href="#mods">Mods</a> tab.</div>'
          : `${catTabs('modsell-filter', 'verdict', f.verdict ?? '', [['sell', 'Sell', vN.get('sell') ?? 0], ['dissolve', 'Dissolve', vN.get('dissolve') ?? 0]], pool.length)}
             <div class="toolbar">
               <label class="field">Show<select data-change="modsell-filter" data-key="kind">${opt('', 'Spares and unused copies', f.kind)}${opt('spare', 'Only spares', f.kind)}${opt('copy', 'Only unused copies', f.kind)}</select></label>
               <label class="field">Price<select data-change="modsell-filter" data-key="min">${[0, 5, 10, 20, 50].map((v) => opt(v, v ? `${v}p and up` : 'Any', f.min)).join('')}</select></label>
               <span class="muted small tb-count">sell ${fmtP(sum(rows.filter((r) => r.verdict === 'sell').map((r) => (r.sell ?? 0) * r.n)))} · dissolve ${sum(rows.filter((r) => r.verdict === 'dissolve').map((r) => r.n)).toLocaleString('en')} copies</span>
             </div>
             ${
               rows.length
                 ? `<div class="table-wrap"><table class="slim tight">
                     <colgroup><col><col class="c-num"><col class="c-act"></colgroup>
                     <thead><tr><th>Mod</th><th class="num">Plat</th><th class="pad-l">What to do</th></tr></thead>
                     <tbody>${pg.items
                       .map((r) => {
                         const p = MODPRICES[r.name];
                         return `<tr>
                           <td><div class="row" style="flex-wrap:nowrap">${artImg(MODS.mods[r.name]?.i, 'thumb')}<span><a href="https://warframe.market/items/${esc(p.slug)}" target="_blank" rel="noopener">${esc(r.name)}</a>${p.stale ? ' <span class="badge" title="Last refresh failed, showing an older price">old</span>' : ''}<span class="sub">${esc(r.what)}${r.rank > 0 && !r.maxed ? ', priced unranked' : r.maxed ? ', maxed price' : ''}</span></span></div></td>
                           <td class="num"><b>${fmtP(r.sell)}</b><span class="sub">${r.n > 1 && r.sell != null ? `×${r.n} = ${fmtP(r.sell * r.n)} · ` : ''}${r.buy != null ? `${fmtP(r.buy)} instant` : 'no buyers'}</span></td>
                           <td class="pad-l"><span class="vtag ${r.verdict}">${r.verdict === 'sell' ? 'SELL' : 'DISSOLVE'}</span> <button class="small" data-action="mod-sold" data-name="${esc(r.name)}" data-kind="${r.kind}" data-rank="${r.rank}" title="${r.kind === 'spare' ? 'Take one spare copy out' : 'Take this copy out of your mods'}">${r.verdict === 'sell' ? 'Sold' : 'Dissolved'}</button></td>
                         </tr>`;
                       })
                       .join('')}</tbody>
                   </table></div>${pg.more}`
                 : '<div class="empty">Nothing matches these filters.</div>'
             }`
    }
  </div>`;
}
CHANGES['modsell-filter'] = (el) => {
  ui.modsell[el.dataset.key] = el.dataset.key === 'min' ? Number(el.value) : el.value;
  render();
};
ACTIONS['mod-sold'] = (el) => {
  const name = el.dataset.name;
  checkpoint();
  if (el.dataset.kind === 'spare') setSpare('mod', name, Number(el.dataset.rank), (sparesOf('mod', name)[el.dataset.rank] ?? 0) - 1);
  else delete state.mods[name];
  save(`${el.textContent.trim()} ${name}`, true);
  render();
};

// A table header that sorts by its column: click to sort, click again to reverse.
// Text columns and Verdict start A to Z (Sell first), number columns start with the biggest.
function sortHeader(table, f, key, label, cls = '') {
  const on = f.sort === key;
  const arrow = on ? (f.dir === 'desc' ? ' ▼' : ' ▲') : '';
  return `<th class="sortable${cls ? ` ${cls}` : ''}${on ? ' sorted' : ''}" data-action="th-sort" data-table="${table}" data-key="${key}" data-start="${cls === 'num' ? 'desc' : 'asc'}" title="Sort by ${esc(label)}">${esc(label)}${arrow}</th>`;
}
ACTIONS['th-sort'] = (el) => {
  const f = ui[el.dataset.table];
  if (f.sort === el.dataset.key) f.dir = f.dir === 'desc' ? 'asc' : 'desc';
  else Object.assign(f, { sort: el.dataset.key, dir: el.dataset.start });
  render();
};
INPUTS['trade-q'] = (el) => {
  ui.trade.q = el.value;
  render();
};
CHANGES['trade-filter'] = (el) => {
  ui.trade[el.dataset.key] = el.value;
  render();
};
CHANGES['dissolve-below'] = (el) => {
  const v = Number(el.value);
  if (v > 0) state.settings.dissolveBelow = v;
  save('Threshold saved');
  render();
};
CHANGES.ratio = (el) => {
  const v = Number(el.value);
  if (v > 0) state.settings.ducatRatio = v;
  save('Threshold saved');
  render();
};

// ---- Data: backup, import and bulk paste ---------------------------------------

// Reads "3x Neo H4", "Neo H4 Relic (Radiant) x3", "Ash Prime Systems x2" and so on.
// Returns candidate readings, most likely first: with a quantity split off, then the whole line as a name
// (so a relic like "Lith X1" is not mistaken for "Lith" times 1).
function quantityReadings(line) {
  const s = line.replace(/[()[\],]/g, ' ').replace(/\s+/g, ' ').trim();
  const out = [];
  let m;
  if ((m = s.match(/^(\d+)\s*x?\s+(.+)$/i))) out.push({ qty: Number(m[1]), rest: m[2] });
  else if ((m = s.match(/^(.+?)\s+(?:x\s*(\d+)|(\d+)\s*x)$/i))) out.push({ qty: Number(m[2] || m[3]), rest: m[1] });
  out.push({ qty: 1, rest: s });
  return out;
}

function matchInventoryLine(line) {
  for (const { qty, rest } of quantityReadings(line)) {
    if (qty < 1) continue;
    const refMatch = norm(rest).match(new RegExp(`\\b(${REFS.join('|')})\\b`));
    const ref = refMatch?.[1] ?? 'intact';
    const relic = resolveRelic(norm(rest).replace(refMatch?.[0] ?? '\u0000', ''));
    if (relic) return { kind: 'relic', name: relic, ref, qty };
    const part = resolvePart(rest);
    if (part) return { kind: 'part', name: part, qty };
  }
  return null;
}

function matchMasteryLine(line) {
  const t = norm(line);
  if (!t) return [];
  const exact = masteryItems().filter((m) => norm(m.name) === t);
  if (exact.length) return exact;
  const names = [...new Set(masteryItems().filter((m) => norm(m.name).startsWith(t)).map((m) => m.name))];
  return names.length === 1 ? masteryItems().filter((m) => m.name === names[0]) : [];
}

function bulkApply(text, mode) {
  const matched = [];
  const unmatched = [];
  for (const line of text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
    if (mode === 'mastery') {
      const hits = matchMasteryLine(line);
      if (!hits.length) unmatched.push(line);
      else {
        for (const m of hits) state.mastered[m.id] = true;
        matched.push(`${line} → ${hits[0].name} mastered`);
      }
      continue;
    }
    const hit = matchInventoryLine(line);
    if (!hit) unmatched.push(line);
    else if (hit.kind === 'relic') {
      const r = (state.relics[hit.name] ??= {});
      r[hit.ref] = (r[hit.ref] ?? 0) + hit.qty;
      matched.push(`${line} → ${hit.qty}× ${hit.name} ${REF_LABEL[hit.ref]}`);
    } else {
      state.parts[hit.name] = owned(hit.name) + hit.qty;
      matched.push(`${line} → ${hit.qty}× ${hit.name}`);
    }
  }
  return { matched, unmatched };
}

// ---- Screenshots: read item names from images the player saved ----------------

const fuzzyInventory = () =>
  (fuzzyInventory.fn ??= createFuzzy([
    ...Object.keys(DATA.relics).flatMap((r) => [
      { key: norm(r), value: `relic|${r}` },
      { key: `${norm(r)} relic`, value: `relic|${r}` },
    ]),
    ...(FARM?.resources ?? []).map((r) => ({ key: norm(r), value: `resource|${r}` })),
    ...Object.keys(DATA.parts).flatMap((p) => [
      { key: norm(p), value: `part|${p}` },
      // "Ash Prime Systems" may lose its "Blueprint" line, but a set's main blueprint must say so.
      ...(p.endsWith(' Blueprint') && !DATA.sets[p.slice(0, -10)] ? [{ key: norm(p.slice(0, -10)), value: `part|${p}` }] : []),
    ]),
  ]));
const fuzzyRef = createFuzzy(REFS.map((r) => ({ key: r, value: r })));

// Exact name first, then the closest known name allowing OCR slips. Stricter than bulk paste:
// a partly read tile such as "Aksomati Prime" must not turn into a blueprint by prefix.
function matchReadText(text) {
  const readings = quantityReadings(text);
  for (const { qty, rest } of readings) {
    const relic = resolveRelic(rest);
    if (relic) return { kind: 'relic', name: relic, qty: Math.max(1, qty) };
    const part = partIndex().get(norm(rest));
    if (part) return { kind: 'part', name: part, qty: Math.max(1, qty) };
    const resource = FARM?.resources.find((r) => norm(r) === norm(rest));
    if (resource) return { kind: 'resource', name: resource, qty: Math.max(1, qty) };
  }
  for (const { qty, rest } of readings) {
    const hit = fuzzyInventory()(norm(rest));
    if (hit) {
      const [kind, name] = hit.split('|');
      return { kind, name, qty: Math.max(1, qty) };
    }
  }
  return null;
}

const masteryNames = () => (masteryNames.map ??= new Map(masteryItems().map((m) => [norm(m.name), m.name])));
const fuzzyMastery = () => (fuzzyMastery.fn ??= createFuzzy([...masteryNames()].map(([key, value]) => ({ key, value }))));

// Profile → Equipment tiles read "<NAME> MAX RANK" once mastered ("RANK 28" while levelling).
// Art behind the label adds junk words, so try runs of words, longest first, exact before fuzzy.
function readMasteryTile(words) {
  const rest = words.filter((w) => w !== 'max' && w !== 'rank' && !/^\d+$/.test(w));
  const runs = [];
  for (let len = rest.length; len >= 1; len--) for (let i = 0; i + len <= rest.length; i++) runs.push(rest.slice(i, i + len).join(' '));
  const name = runs.map((r) => masteryNames().get(r)).find(Boolean) ?? runs.filter((r) => r.length >= 4).map((r) => fuzzyMastery()(r)).find(Boolean);
  if (!name) return null;
  const item = { kind: 'mastery', name, ref: null };
  return { ...item, key: shotRowKey(item) };
}

// Relic codes are one letter then digits ("S18", "I1", "Z7"). OCR swaps look-alikes both ways
// ("Z7" comes back as "77", "A4" as "Ad"), so every likely reading is tried and only codes of real
// relics count. When two real relics fit, this pass stays silent and the other passes decide.
const fuzzyEra = createFuzzy(['lith', 'meso', 'neo', 'axi', 'requiem', 'vanguard'].map((e) => ({ key: e, value: e })));
const AS_LETTER = { 0: 'od', 1: 'i', l: 'i', 2: 'z', 4: 'a', 5: 's', 6: 'g', 7: 'tz', 8: 'b' };
const AS_DIGIT = { o: '0', d: '04', i: '1', l: '1', t: '17', z: '2', s: '5', g: '6', b: '68', q: '9', a: '4' };
function codeReadings(raw) {
  if (raw.length < 2 || raw.length > 4) return [];
  const firsts = /[a-z]/.test(raw[0]) ? [raw[0]] : [...(AS_LETTER[raw[0]] ?? '')];
  let codes = firsts;
  for (const c of raw.slice(1)) {
    const opts = /\d/.test(c) ? [c] : [...(AS_DIGIT[c] ?? '')];
    codes = codes.flatMap((code) => opts.map((o) => code + o));
  }
  return codes;
}
function readRelicCode(words) {
  const found = new Set();
  for (let i = 0; i < words.length; i++) {
    const era = words[i].length >= 3 && fuzzyEra(words[i], 0.34);
    if (!era) continue;
    // The code normally follows the era. Only when that gives nothing, try the word before it,
    // since some reads come back as "75 Relic Neo" (and junk before the era must not compete).
    for (const raw of [words[i + 1], words[i - 1]]) {
      if (!raw || raw === 'relic') continue;
      for (const code of codeReadings(raw)) {
        const name = resolveRelic(`${era} ${code}`);
        if (name) found.add(name);
      }
      if (found.size) break;
    }
    if (found.size) break;
  }
  return found.size === 1 ? [...found][0] : null;
}

function readTile(tile) {
  // Some reads drop spaces ("AxiA11 Relic", "Neo N12Relic"): put them back around era and "Relic".
  const spaced = norm(tile.text)
    .replace(/\b(lith|meso|neo|axi|requiem)(?=[a-z0-9])/g, '$1 ')
    .replace(/(?<=[a-z0-9])relic\b/g, ' relic')
    .replace(/\bmaxrank\b/g, 'max rank');
  const all = spaced.split(' ');
  if (all.includes('rank')) return all.includes('max') ? readMasteryTile(all) : null;
  let ref = 'intact';
  const words = spaced
    .split(' ')
    .filter((w) => {
      const r = w.length >= 5 && fuzzyRef(w, 0.25);
      if (r) ref = r;
      return !r;
    });
  const relic = readRelicCode(words);
  let hit = relic ? { kind: 'relic', name: relic } : words.length ? matchReadText(words.join(' ')) : null;
  // Icon art above the name can come back as a stray word ("E Ferrite"). Dropping leading words is
  // only trusted when what is left is exactly a known name.
  for (let i = 1; !hit && i < words.length; i++) {
    const rest = words.slice(i).join(' ');
    const resource = FARM?.resources.find((r) => norm(r) === rest);
    const part = partIndex().get(rest);
    hit = resource ? { kind: 'resource', name: resource } : part ? { kind: 'part', name: part } : null;
  }
  if (!hit) return null;
  // The quantity comes from the count drawn on the tile, never from numbers inside the name text.
  const item = { kind: hit.kind, name: hit.name, ref: hit.kind === 'relic' ? ref : null };
  return { ...item, key: shotRowKey(item) };
}

const shotRowKey = (r) => `${r.kind}|${r.name}|${r.ref ?? ''}`;

async function runShots(files) {
  const sh = ui.shots;
  const images = [...files].filter((f) => f.type.startsWith('image/'));
  if (sh.busy || !images.length) return;
  Object.assign(sh, { busy: true, progress: 'Loading the text reader…' });
  render();
  try {
    const pages = await readScreens(images, (msg) => {
      sh.progress = msg;
      const el = document.getElementById('shot-progress');
      if (el) el.textContent = msg;
    });
    // Screenshots taken while scrolling overlap, so an item seen twice counts once, at its highest quantity.
    const rows = new Map(sh.rows.map((r) => [shotRowKey(r), r]));
    const unread = new Set(sh.unread);
    const addRow = ({ key, kind, name, ref, qty, read, sure }) => {
      const prev = rows.get(key);
      // A resource tile shows your whole stack, so by default it replaces the count instead of adding.
      if (!prev || prev.qty < qty) rows.set(key, { kind, name, ref, qty, read, sure: sure || Boolean(prev?.sure), on: true, ok: true, replace: kind === 'resource' });
    };
    for (const page of pages) {
      if (page.mode === 'tiles') {
        // Each tile was read on its own: its name lines, its count and how lit its icon is.
        for (const t of page.tiles) {
          const hit = readTile({ text: t.text, qty: t.count });
          if (!hit) {
            if (/\b(prime|relic|blueprint)\b/i.test(t.text) && !/\brank\b/i.test(t.text)) unread.add(t.text);
            continue;
          }
          if (hit.kind === 'relic' && t.light < 0.02) {
            sh.greyed = (sh.greyed ?? 0) + 1;
            continue;
          }
          addRow({ ...hit, qty: t.count ?? 1, read: t.text, sure: t.conf >= 0.9 });
        }
        continue;
      }
      const { passes, light } = page;
      const found = combinePasses(passes, readTile);
      for (const { key, kind, name, ref, qty, read, box, sure } of found.items) {
        // The relic screen also lists relics you do not own, with a greyed out icon.
        if (kind === 'relic' && light(box) < 0.015) {
          sh.greyed = (sh.greyed ?? 0) + 1;
          continue;
        }
        addRow({ key, kind, name, ref, qty, read, sure });
      }
      // Only text that looks like an item name is worth showing, not menu labels.
      for (const t of found.unread) if (/\b(prime|relic|blueprint)\b/i.test(t) && !/\brank\b/i.test(t)) unread.add(t);
    }
    // Rows the passes disagreed on come first, they are the ones worth checking.
    sh.rows = [...rows.values()].sort((a, b) => a.sure - b.sure || a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name, 'en', { numeric: true }));
    sh.unread = [...unread];
    toast(`Found ${sh.rows.length} item${sh.rows.length === 1 ? '' : 's'}, check them before adding`);
  } catch (err) {
    toast(`Could not read the screenshots: ${err.message}`);
  } finally {
    sh.busy = false;
    render();
  }
}

// What the vault holds now for a review row.
function shotHave(r) {
  if (r.kind === 'mastery') return masteryItems().some((m) => m.name === r.name && state.mastered[m.id]) ? 1 : 0;
  if (r.kind === 'relic') return state.relics[r.name]?.[r.ref] ?? 0;
  if (r.kind === 'resource') return ownedRes(r.name);
  return owned(r.name);
}

function shotsPanel() {
  const sh = (ui.shots ??= { busy: false, progress: '', rows: [], unread: [], greyed: 0 });
  const checked = sh.rows.filter((r) => r.on && r.ok).length;
  const owning = sh.rows.filter((r) => r.ok && r.kind !== 'mastery' && shotHave(r) > 0);
  const unsure = sh.rows.filter((r) => !r.sure).length;
  const vaultCell = (r, i) => {
    const have = shotHave(r);
    if (r.kind === 'mastery') return have ? '<span class="muted small">Already mastered</span>' : '<span class="muted small">New</span>';
    if (!have) return '<span class="muted small">New</span>';
    return `<span class="warn small">Have ${have}</span>
      <label class="small"><input type="checkbox" ${r.replace ? 'checked' : ''} data-change="shot-field" data-field="replace" data-i="${i}"> Replace</label>
      <div class="small muted">${r.replace ? `Will be set to ${r.qty}` : `Will become ${have + r.qty}`}</div>`;
  };
  const rows = sh.rows.map(
    (r, i) => `<tr class="${r.on ? '' : 'dim'}">
      <td><input type="checkbox" ${r.on ? 'checked' : ''} data-change="shot-field" data-field="on" data-i="${i}" aria-label="Add this item"></td>
      <td><input class="grow" list="${r.kind === 'mastery' ? 'dl-mastery' : 'dl-inventory'}" value="${esc(r.name)}" data-change="shot-name" data-i="${i}" data-focus="shot-name:${i}" aria-label="Item">
        ${r.ok ? '' : '<div class="miss small">Unknown name, pick one from the list</div>'}
        ${r.sure ? '' : '<span class="badge check" title="The reading passes disagreed on this tile, or only one could read it. Compare with the Read as column.">check</span>'}</td>
      <td>${
        r.kind === 'relic'
          ? `<select data-change="shot-field" data-field="ref" data-i="${i}" aria-label="Refinement">${REFS.map((x) => `<option value="${x}"${r.ref === x ? ' selected' : ''}>${REF_LABEL[x]}</option>`).join('')}</select>`
          : `<span class="muted small">${{ mastery: 'Mastered', resource: 'Resource' }[r.kind] ?? 'Part'}</span>`
      }</td>
      <td class="num">${r.kind === 'mastery' ? '' : `<input type="number" min="1" value="${r.qty}" data-change="shot-field" data-field="qty" data-i="${i}" data-focus="shot-qty:${i}" aria-label="Quantity">`}</td>
      <td>${vaultCell(r, i)}</td>
      <td class="muted small hide-sm">${esc(r.read)}</td>
    </tr>`,
  );
  return `
    <div class="panel">
      <h3>Add from screenshots</h3>
      <ol class="small shot-steps">
        <li>In game, open <b>Inventory → Prime Parts</b>, <b>Void Relics</b> or <b>Resources</b>, or <b>Profile → Equipment</b> for mastery (MAX RANK items count as mastered), and take screenshots with the GeForce Now overlay or your screenshot key.</li>
        <li>Choose them below, drop them on the box, or paste one with Ctrl+V.</li>
        <li>Check the names and counts in the table, since text reading makes mistakes, then add them.</li>
      </ol>
      <p class="small muted">Read on your device, the images are never uploaded. The reader downloads about 28 MB the first time. Resource counts replace yours, since the screen shows the whole stack. Mods and arcanes are not read here: paste them as a list above.</p>
      <div class="drop" data-drop>
        <button type="button" data-action="shots-pick" ${sh.busy ? 'disabled' : ''}>Choose screenshots</button>
        <input type="file" accept="image/*" multiple data-change="shots-files" hidden>
        <span class="small muted">${sh.busy ? `<span id="shot-progress">${esc(sh.progress)}</span>` : 'or drop images here, or paste one'}</span>
      </div>
      ${
        sh.rows.length
          ? `${sh.greyed ? `<p class="small muted" style="margin-top:12px">Skipped ${sh.greyed} greyed out relic${sh.greyed === 1 ? '' : 's'} you do not own.</p>` : ''}
             ${unsure ? `<p class="small"><span class="badge check">check</span> ${unsure} row${unsure === 1 ? '' : 's'} where the reading passes disagreed are listed first. Look at those names before adding, misreads such as S3 for B3 end up there.</p>` : ''}
             ${owning.length ? `<p class="small"><span class="warn">${owning.length} of these are already in your vault.</span> By default the new quantity is added to what you have. Tick Replace to set it to the screenshot's number instead, which is what you want when re-scanning a screen.</p>` : ''}
             <div class="table-wrap" style="margin-top:12px"><table>
               <thead><tr><th></th><th>Item</th><th>Refinement</th><th class="num">Qty</th><th>In vault</th><th class="hide-sm">Read as</th></tr></thead>
               <tbody>${rows.join('')}</tbody>
             </table></div>
             <div class="toolbar">
               <button class="primary" data-action="shots-add" ${checked ? '' : 'disabled'}>Add ${checked} checked to vault</button>
               <button class="ghost" data-action="shots-clear">Discard</button>
               ${owning.length ? `<button class="small" data-action="shots-replace-all" data-value="${owning.every((r) => r.replace) ? '0' : '1'}">${owning.every((r) => r.replace) ? 'Add to all instead' : `Replace all ${owning.length} already in vault`}</button>` : ''}
               <span class="spacer"></span>
               <span class="small muted">Added to what you have unless Replace is ticked.</span>
             </div>`
          : ''
      }
      ${
        sh.unread.length
          ? `<details><summary class="small muted">${sh.unread.length} bits of text not recognised as an item</summary>
               <div class="small muted">${sh.unread.map(esc).join('<br>')}</div>
               <p class="small muted">If one of these is an item, add it by hand or fix it in Bulk paste below.</p></details>`
          : ''
      }
    </div>`;
}

ACTIONS['shots-pick'] = () => view.querySelector('input[data-change=shots-files]')?.click();
CHANGES['shots-files'] = (el) => runShots(el.files ?? []);
CHANGES['shot-field'] = (el) => {
  const row = ui.shots.rows[el.dataset.i];
  if (!row) return;
  if (el.dataset.field === 'on') row.on = el.checked;
  if (el.dataset.field === 'ref') row.ref = el.value;
  if (el.dataset.field === 'qty') row.qty = Math.max(1, Math.floor(Number(el.value) || 1));
  if (el.dataset.field === 'replace') row.replace = el.checked;
  render();
};
ACTIONS['shots-replace-all'] = (el) => {
  for (const r of ui.shots.rows) if (r.ok && r.kind !== 'mastery' && shotHave(r) > 0) r.replace = el.dataset.value === '1';
  render();
};
CHANGES['shot-name'] = (el) => {
  const row = ui.shots.rows[el.dataset.i];
  if (!row) return;
  if (row.kind === 'mastery') {
    const hits = matchMasteryLine(el.value);
    Object.assign(row, hits.length ? { name: hits[0].name, ok: true, on: true, sure: true } : { name: el.value, ok: false });
    return render();
  }
  const hit = matchInventoryLine(el.value) ?? matchReadText(el.value);
  if (hit) Object.assign(row, { kind: hit.kind, name: hit.name, ref: hit.kind === 'relic' ? (row.ref ?? 'intact') : null, ok: true, on: true, sure: true });
  else Object.assign(row, { name: el.value, ok: false });
  render();
};
ACTIONS['shots-add'] = () => {
  const take = ui.shots.rows.filter((r) => r.on && r.ok);
  checkpoint();
  for (const r of take) {
    if (r.kind === 'mastery') {
      for (const m of masteryItems()) if (m.name === r.name) state.mastered[m.id] = true;
    } else if (r.kind === 'relic') {
      const c = (state.relics[r.name] ??= {});
      c[r.ref] = (r.replace ? 0 : (c[r.ref] ?? 0)) + r.qty;
    } else if (r.kind === 'resource') {
      state.resources[r.name] = (r.replace ? 0 : ownedRes(r.name)) + r.qty;
    } else state.parts[r.name] = (r.replace ? 0 : owned(r.name)) + r.qty;
  }
  ui.shots.rows = ui.shots.rows.filter((r) => !(r.on && r.ok));
  if (!ui.shots.rows.length) Object.assign(ui.shots, { unread: [], greyed: 0 });
  save(`Added ${take.length} item${take.length === 1 ? '' : 's'} from screenshots`, true);
  render();
};
ACTIONS['shots-clear'] = () => {
  Object.assign(ui.shots, { rows: [], unread: [], greyed: 0 });
  render();
};

view.addEventListener('dragover', (e) => {
  const zone = e.target.closest('[data-drop]');
  if (!zone) return;
  e.preventDefault();
  zone.classList.add('over');
});
view.addEventListener('dragleave', (e) => e.target.closest('[data-drop]')?.classList.remove('over'));
view.addEventListener('drop', (e) => {
  if (!e.target.closest('[data-drop]')) return;
  e.preventDefault();
  runShots(e.dataTransfer?.files ?? []);
});
document.addEventListener('paste', (e) => {
  if (currentTab() !== 'data') return;
  const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'));
  if (!files.length) return;
  e.preventDefault();
  runShots(files);
});

// What each kind of pasted list does, with an example, shown on the Data tab's Add a list panel.
const BULK_KINDS = {
  inventory: {
    label: 'Relics and prime parts',
    does: 'Adds to what you have. A relic line may say the refinement, a part line may skip "Blueprint".',
    example: '3x Lith G1\nNeo H4 Relic (Radiant) x2\n2 Axi S2 Exceptional\nLoki Prime Chassis\nAsh Prime Systems x2',
    tab: 'relics',
  },
  mods: {
    label: 'Mods',
    does: 'Sets each mod you list: the highest rank becomes your copy, the other copies are spares at their own ranks. Mods you do not list stay as they are.',
    example: 'Serration R10\nVitality x3\nPrimed Continuity R10\n3x Redirection\nStretch R5 x2',
    tab: 'mods',
    needs: () => MODS,
  },
  arcanes: {
    label: 'Arcanes',
    does: 'Sets each arcane you list, like mods: the highest rank becomes your copy, the other copies are spares at their own ranks (x2 is two copies). Arcanes you do not list stay as they are.',
    example: 'Arcane Energize R5\nArcane Grace R3 x2\nMolt Augmented R0 x7\nPrimary Merciless R5',
    tab: 'arcanes',
    needs: () => MODS,
  },
  mastery: {
    label: 'Mastered items',
    does: 'Marks each item you list as mastered.',
    example: 'Loki Prime\nSoma Prime\nNikana',
    tab: 'mastery',
  },
};
function vaultSummary() {
  const n = (o) => Object.keys(o).length;
  const items = [
    ['relics', 'Relics', sum(Object.values(state.relics).map((r) => sum(Object.values(r))))],
    ['parts', 'Prime parts', sum(Object.values(state.parts))],
    ['mods', 'Mods', n(state.mods)],
    ['arcanes', 'Arcanes', n(state.arcanes)],
    ['resources', 'Resources', n(state.resources)],
    ['mastery', 'Mastered', n(state.mastered)],
    ['wishlist', 'Wishlist sets', state.wishlist.length],
    ['builds', 'Builds', state.builds.length],
  ];
  return `<div class="grid stats vault-sum">${items
    .map(([tab, l, v]) => `<a class="stat${v ? '' : ' zero'}" href="#${tab}"><div class="label">${l}</div><div class="value">${fmtNum(v)}</div></a>`)
    .join('')}</div>`;
}
VIEWS.data = () => {
  const b = (ui.bulk ??= { mode: 'inventory', text: '', report: null });
  if (!BULK_KINDS[b.mode]) b.mode = 'inventory';
  const k = BULK_KINDS[b.mode];
  const r = b.report;
  const ok = !k.needs || k.needs();
  return `
    ${head('Data', 'Everything you enter in bulk goes in here: paste a list, read screenshots, and keep a backup. Your inventory lives only in this browser.')}
    <h3 class="section-h">Your vault</h3>
    ${vaultSummary()}
    <h3 class="section-h">Fill your vault</h3>
    <div class="panel">
      <h3>Add a list</h3>
      <p class="small muted">Pick what you are pasting, then one item per line. Names are matched without caring about capitals, and a unique start of a name is enough.</p>
      <div class="seg bulk-kinds">${Object.entries(BULK_KINDS)
        .map(([v, x]) => `<button type="button" class="${b.mode === v ? 'primary' : ''}" data-action="bulk-mode" data-mode="${v}">${x.label}</button>`)
        .join('')}</div>
      <form data-form="bulk">
        <input type="hidden" name="mode" value="${b.mode}">
        <p class="small bulk-does">${esc(k.does)}</p>
        <textarea name="text" rows="8" data-focus="bulk-text" spellcheck="false" placeholder="${esc(k.example)}">${esc(b.text)}</textarea>
        <div class="row" style="margin-top:8px">
          <button class="primary"${ok ? '' : ' disabled'}>${b.mode === 'inventory' || b.mode === 'mastery' ? 'Add to vault' : `Set these ${k.label.toLowerCase()}`}</button>
          <span class="small muted">Then check them in <a href="#${k.tab}">${k.tab === 'relics' ? 'Relics and Prime parts' : k.label}</a>.</span>
        </div>
      </form>
      ${
        r
          ? `<div class="bulk-report">
               <p class="small"><span class="ok">${r.matched.length} matched</span>${r.unmatched.length ? `, <span class="miss">${r.unmatched.length} not recognised</span>` : ''}</p>
               ${r.unmatched.length ? `<div class="note small"><b>Not recognised</b>, left in the box above to fix and add again:<br>${r.unmatched.map(esc).join('<br>')}</div>` : ''}
               ${r.matched.length ? `<details><summary class="small muted">Show what was added</summary><div class="small muted">${r.matched.map(esc).join('<br>')}</div></details>` : ''}
             </div>`
          : ''
      }
    </div>
    ${shotsPanel()}
    <h3 class="section-h">Keep it safe</h3>
    <div class="panel">
      <h3>Backup file</h3>
      <p class="small muted">A backup is one JSON file with everything above. Importing one replaces what this browser has.</p>
      <div class="row" style="margin-top:8px">
        <button class="primary" data-action="export">Download a backup</button>
        <label class="row"><button type="button" data-action="import-pick">Restore from a backup</button>
          <input type="file" accept="application/json,.json" data-change="import" hidden></label>
      </div>
    </div>
    ${syncPanel()}
    <details class="panel danger-zone">
      <summary><b>Start over</b> <span class="small muted">delete everything in this vault</span></summary>
      <p class="small muted">Download a backup first if you are not sure. ${sync?.token ? 'Sync is on, so your other devices are cleared too.' : ''}</p>
      <button class="danger" data-action="reset">Reset everything</button>
    </details>`;
};

FORMS.bulk = (form, fd) => {
  const mode = fd.get('mode');
  const text = String(fd.get('text') ?? '');
  checkpoint();
  const report = mode === 'mods' ? applyModList(text) : mode === 'arcanes' ? applyArcaneList(text) : bulkApply(text, mode);
  ui.bulk = { mode, text: report.unmatched.join('\n'), report };
  save(report.matched.length ? `Added ${report.matched.length} line${report.matched.length === 1 ? '' : 's'}` : '', report.matched.length > 0);
  render();
};
ACTIONS['bulk-mode'] = (el) => {
  ui.bulk.text = view.querySelector('textarea[name=text]')?.value ?? '';
  ui.bulk.mode = el.dataset.mode;
  ui.bulk.report = null;
  render();
};
// Links from the Mods and Arcanes tabs open Data with that kind picked.
ACTIONS['bulk-goto'] = (el, e) => {
  e?.preventDefault();
  ui.bulk = { mode: el.dataset.mode, text: '', report: null };
  location.hash = '#data';
};
ACTIONS.export = () => {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `lokisvault-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  toast('Backup downloaded');
};
ACTIONS['import-pick'] = () => view.querySelector('input[data-change=import]')?.click();
CHANGES.import = async (el) => {
  const file = el.files?.[0];
  if (!file) return;
  try {
    const raw = JSON.parse(await file.text());
    if (!raw || typeof raw !== 'object' || raw.v !== 1) throw new Error('not a Loki’s Vault backup');
    if (!(await ask('Replace everything in this browser with this backup?'))) return;
    checkpoint();
    state = sanitize(raw);
    save('Backup imported', true);
    render();
  } catch (err) {
    toast(`Import failed: ${err.message}`);
  }
};
ACTIONS.reset = async () => {
  const where = sync?.token ? 'in this browser and, through sync, on your other devices' : 'in this browser';
  if (!(await ask(`Delete every relic, part, wishlist set and mastery mark stored ${where}? Export a backup first if unsure.`))) return;
  checkpoint();
  state = emptyState();
  save('Vault reset', true);
  render();
};

// ---- Sync: optional copy in the player's own secret GitHub Gist ------------------
// Off unless the player pastes a GitHub token that can only manage gists. The token stays in this
// browser under its own key, so it is never part of an exported backup. Newest copy wins.

const SYNC_KEY = 'lokisvault:sync';
const BEFORE_SYNC_KEY = 'lokisvault:v1:before-sync';
const GIST_FILE = 'lokisvault.json';
const TOKEN_URL = 'https://github.com/settings/tokens/new?scopes=gist&description=Loki%27s%20Vault%20sync';

const readJson = (key) => {
  try {
    return JSON.parse(localStorage.getItem(key) || 'null');
  } catch {
    return null;
  }
};
const writeJson = (key, value) => {
  try {
    if (value == null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {}
};

let sync = DEMO ? null : readJson(SYNC_KEY); // { token, gistId, at } or null, never in the demo
let syncBusy = null;
let syncAgain = false; // a change landed while a sync was running
let pushTimer;
const syncStatus = { error: null };

const isEmptyVault = (s) =>
  !Object.keys(s.relics).length && !Object.keys(s.parts).length && !s.wishlist.length && !Object.keys(s.mastered).length;

async function gh(path, { method = 'GET', body, token = sync?.token } = {}) {
  const res = await fetch(`https://api.github.com${path}`, {
    method,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
  });
  if (res.status === 401) throw Object.assign(new Error('GitHub rejected the token, it may have expired'), { status: 401 });
  if (res.status === 404) throw Object.assign(new Error('not found'), { status: 404 });
  if (!res.ok) throw Object.assign(new Error(`GitHub answered ${res.status}`), { status: res.status });
  return res.status === 204 ? null : res.json();
}

async function gistVault(gist) {
  const file = gist.files?.[GIST_FILE];
  if (!file) return null;
  const text = file.truncated ? await (await fetch(file.raw_url, { cache: 'no-store' })).text() : file.content;
  const raw = JSON.parse(text);
  return raw?.v === 1 ? raw : null;
}

async function findVaultGist(token) {
  for (let page = 1; page <= 5; page++) {
    const list = await gh(`/gists?per_page=100&page=${page}`, { token });
    const hit = list.find((g) => g.files?.[GIST_FILE]);
    if (hit) return hit.id;
    if (list.length < 100) return null;
  }
  return null;
}

const gistBody = () => ({
  description: "Loki's Vault: Warframe inventory backup (https://dpaess.github.io/LokisVault/)",
  files: { [GIST_FILE]: { content: JSON.stringify(state, null, 1) } },
});

async function pushGist() {
  if (sync.gistId) {
    try {
      return await gh(`/gists/${sync.gistId}`, { method: 'PATCH', body: gistBody() });
    } catch (err) {
      if (err.status !== 404) throw err; // the gist was deleted on GitHub: make a new one
    }
  }
  const gist = await gh('/gists', { method: 'POST', body: { ...gistBody(), public: false } });
  sync.gistId = gist.id;
  return gist;
}

// Replaces this browser's vault with one from the Gist, keeping the old one restorable.
function adoptRemote(remote) {
  if (!isEmptyVault(state)) writeJson(BEFORE_SYNC_KEY, state);
  state = sanitize(remote);
  writeLocal();
}

// Pulls when the Gist is newer, pushes when this browser is newer. Runs one at a time.
function syncNow({ quiet = true } = {}) {
  if (!sync?.token) return Promise.resolve();
  if (syncBusy) {
    syncAgain = true;
    return syncBusy;
  }
  syncBusy = (async () => {
    try {
      let remote = null;
      if (sync.gistId) {
        try {
          remote = await gistVault(await gh(`/gists/${sync.gistId}`));
        } catch (err) {
          if (err.status !== 404) throw err;
        }
      }
      const remoteAt = Number(remote?.savedAt) || 0;
      if (remote && remoteAt > state.savedAt) {
        adoptRemote(remote);
        toast('Loaded newer data from your Gist');
        render();
      } else if (!remote || remoteAt < state.savedAt) {
        await pushGist();
        if (!quiet) toast('Saved to your Gist');
      } else if (!quiet) toast('Already in sync');
      sync.at = Date.now();
      syncStatus.error = null;
      writeJson(SYNC_KEY, sync);
    } catch (err) {
      syncStatus.error = err.message;
      if (!quiet || err.status === 401) toast(`Sync failed: ${err.message}`);
    } finally {
      syncBusy = null;
      if (syncAgain) {
        syncAgain = false;
        schedulePush();
      }
      // Refresh the status, but never under someone typing (a half written bulk paste would be lost).
      if (currentTab() === 'data' && !view.contains(document.activeElement)) render();
    }
  })();
  return syncBusy;
}

function schedulePush() {
  if (!sync?.token) return;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => syncNow(), 2000);
}

function syncPanel() {
  if (DEMO) return '<div class="panel"><h3>Sync between devices</h3><p class="small muted">Off in the demo vault, so the demo never reaches your Gist.</p></div>';
  const when = (t) => (t ? new Date(t).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' }) : 'never');
  const prev = readJson(BEFORE_SYNC_KEY);
  const body = sync?.token
    ? `<p class="small">Connected. Last synced ${esc(when(sync.at))}${syncBusy ? ', syncing now…' : ''}.
         ${sync.gistId ? `Your data is in <a href="https://gist.github.com/${esc(sync.gistId)}" target="_blank" rel="noopener">this secret Gist</a>.` : ''}</p>
       ${syncStatus.error ? `<div class="note small">Last sync failed: ${esc(syncStatus.error)}. Your data is still saved in this browser.</div>` : ''}
       <div class="row" style="margin-top:8px">
         <button data-action="sync-now" ${syncBusy ? 'disabled' : ''}>Sync now</button>
         ${prev ? '<button class="ghost" data-action="sync-restore">Restore the copy from before the last download</button>' : ''}
         <span class="spacer"></span>
         <button class="danger" data-action="sync-off">Disconnect this browser</button>
       </div>`
    : `<ol class="small">
         <li><a href="${TOKEN_URL}" target="_blank" rel="noopener">Create a GitHub token</a> (GitHub account needed). The link already ticks only the <b>gist</b> permission, so the token cannot touch anything else. Pick an expiry you like and click Generate.</li>
         <li>Paste it below and connect. The site finds your existing vault Gist or creates a new secret one.</li>
         <li>Do the same on your other devices with the same token.</li>
       </ol>
       <form class="toolbar" data-form="sync-connect">
         <input class="grow" type="password" name="token" placeholder="ghp_…" autocomplete="off" spellcheck="false" required aria-label="GitHub token">
         <button class="primary">Connect</button>
       </form>`;
  return `
    <details class="panel"${sync?.token ? ' open' : ''}>
      <summary><h3 style="display:inline">Sync between devices (optional)</h3></summary>
      <p class="small muted">Keeps a copy of your vault in a secret Gist on your own GitHub account, so your PC and phone show the same data.
        It loads the newest copy when you open the site and saves about two seconds after each change. The token stays in this browser only and is never part of an exported backup.
        Secret Gists are unlisted, not encrypted: anyone with the exact link could read your inventory.</p>
      ${body}
    </details>`;
}

FORMS['sync-connect'] = async (form, fd) => {
  const token = String(fd.get('token') ?? '').trim();
  if (!token) return;
  try {
    toast('Connecting to GitHub…');
    const gistId = await findVaultGist(token);
    sync = { token, gistId, at: null };
    if (gistId) {
      const remote = await gistVault(await gh(`/gists/${gistId}`));
      const choice = remote && !isEmptyVault(state)
        ? await ask(`Your Gist already has a vault, saved ${new Date(Number(remote.savedAt) || 0).toLocaleString('en')}. Load it into this browser (the data here is kept as a restorable copy), or keep this browser's data and upload it to the Gist?`, { ok: 'Load the Gist', cancel: 'Keep this browser' })
        : true;
      const useRemote = Boolean(remote) && choice;
      if (useRemote) adoptRemote(remote);
      else {
        state.savedAt = Date.now();
        writeLocal();
        await pushGist();
      }
    } else await pushGist();
    sync.at = Date.now();
    syncStatus.error = null;
    writeJson(SYNC_KEY, sync);
    toast(gistId ? 'Connected to your existing vault Gist' : 'Connected, created a secret Gist for your vault');
  } catch (err) {
    sync = null;
    toast(`Could not connect: ${err.message}`);
  }
  render();
};
ACTIONS['sync-now'] = () => syncNow({ quiet: false });
ACTIONS['sync-off'] = async () => {
  if (!(await ask('Disconnect this browser? Your data stays here and in the Gist, only the token is removed from this browser.'))) return;
  sync = null;
  writeJson(SYNC_KEY, null);
  toast('Disconnected');
  render();
};
ACTIONS['sync-restore'] = async () => {
  const prev = readJson(BEFORE_SYNC_KEY);
  if (!prev || !(await ask('Replace the current data with the copy this browser had before the last download from your Gist?'))) return;
  state = sanitize(prev);
  writeJson(BEFORE_SYNC_KEY, null);
  save('Previous copy restored');
  render();
};

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && sync?.token && Date.now() - (sync.at ?? 0) > 30000) syncNow();
});

// ---- Rendering and events --------------------------------------------------

// ---- Market price refresh ---------------------------------------------------------
// The browser cannot ask warframe.market itself (it allows no requests from other sites), so
// Refresh prices starts this repo's GitHub Action, which fetches every price at the market's rate
// limit (about 12 minutes) and redeploys the site. That takes a GitHub token allowed to run
// Actions on the repo. It is kept only in this browser, never exported and never synced.

const ACTIONS_KEY = 'lokisvault:actions';
const REPO = 'DPaess/LokisVault';
const WORKFLOW = 'update-and-deploy.yml';
const ACTIONS_TOKEN_URL = 'https://github.com/settings/personal-access-tokens/new';
const priceRun = { token: readJson(ACTIONS_KEY)?.token ?? null, busy: false, run: null, error: '', setup: false, note: '' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function reloadPrices() {
  const before = PRICES_AT;
  // GitHub Pages can serve the old file for a minute after the deploy, so try a few times.
  for (let i = 0; i < 6; i++) {
    const res = await fetch(`data/prices.json?t=${Date.now()}`, { cache: 'no-store' });
    const data = res.ok ? await res.json() : null;
    if (data?.prices && data.generatedAt !== before) {
      PRICES = data.prices;
      PRICES_AT = data.generatedAt;
      fillSources();
      return true;
    }
    await sleep(20000);
  }
  return false;
}

async function startPriceRefresh() {
  if (priceRun.busy || !priceRun.token) return;
  Object.assign(priceRun, { busy: true, error: '', note: '' });
  render();
  const token = priceRun.token;
  // Runs that fetch prices: the daily schedule and manual ones (a push does not).
  const priceRuns = async () =>
    ((await gh(`/repos/${REPO}/actions/workflows/${WORKFLOW}/runs?per_page=10`, { token })).workflow_runs ?? []).filter((r) =>
      ['schedule', 'workflow_dispatch'].includes(r.event),
    );
  const latest = async () => (await priceRuns()).find((r) => r.event === 'workflow_dispatch') ?? null;
  try {
    // A refresh already running, scheduled or started by hand, is followed instead of starting a second one.
    let run = (await priceRuns()).find((r) => r.status !== 'completed') ?? null;
    if (!run) {
      const asked = Date.now();
      await gh(`/repos/${REPO}/actions/workflows/${WORKFLOW}/dispatches`, { method: 'POST', body: { ref: 'main' }, token });
      // The new run takes a few seconds to appear.
      for (let i = 0; i < 20; i++) {
        await sleep(3000);
        run = await latest();
        if (run && Date.parse(run.created_at) >= asked - 60000) break;
      }
    }
    priceRun.run = run;
    render();
    while (priceRun.run && priceRun.run.status !== 'completed') {
      await sleep(30000);
      priceRun.run = await gh(`/repos/${REPO}/actions/runs/${priceRun.run.id}`, { token });
      render();
    }
    if (priceRun.run?.conclusion !== 'success') throw new Error(`the GitHub run ended as ${priceRun.run?.conclusion ?? 'unknown'}`);
    priceRun.note = (await reloadPrices())
      ? 'Prices refreshed.'
      : 'The run finished but the prices did not change. warframe.market may have failed, the run log says more.';
    toast(priceRun.note);
  } catch (err) {
    priceRun.error = err.status === 401 || err.status === 403
      ? 'GitHub rejected the token. It needs Actions read and write on LokisVault, and may have expired.'
      : err.status === 404
        ? 'GitHub did not find the workflow. The token must have access to the LokisVault repository.'
        : err.message;
  } finally {
    priceRun.busy = false;
    render();
  }
}

function pricePanel() {
  const day = PRICES_AT ? new Date(PRICES_AT).toLocaleString('en', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'never';
  const run = priceRun.run;
  const mins = run ? Math.max(0, Math.round((Date.now() - Date.parse(run.run_started_at ?? run.created_at)) / 60000)) : 0;
  const status = priceRun.busy
    ? run
      ? `Running on GitHub (${esc(run.status.replace('_', ' '))}, ${mins} min so far, about 12 in all). <a href="${esc(run.html_url)}" target="_blank" rel="noopener">See the run ↗</a>`
      : 'Starting the refresh on GitHub…'
    : priceRun.error
      ? `<span class="warn">${esc(priceRun.error)}</span>`
      : esc(priceRun.note);
  const setup = priceRun.setup || (!priceRun.token && priceRun.error);
  return `
    <div class="panel" style="margin-bottom:14px">
      <div class="row" style="justify-content:space-between">
        <span>Market prices from <b>${esc(day)}</b></span>
        <span class="row">
          ${priceRun.token ? `<button class="small primary" data-action="prices-refresh" ${priceRun.busy ? 'disabled' : ''}>Refresh prices</button>
             <button class="small ghost" data-action="prices-token-forget" ${priceRun.busy ? 'disabled' : ''}>Forget token</button>`
          : '<button class="small" data-action="prices-token-setup">Set up Refresh prices</button>'}
        </span>
      </div>
      ${status ? `<p class="small" style="margin:8px 0 0">${status}</p>` : ''}
      ${
        setup && !priceRun.token
          ? `<form data-form="prices-token" style="margin-top:10px">
               <p class="small muted" style="margin:0 0 8px">Refreshing runs this site's GitHub Action, so it only works for the repository owner.
                 <a href="${ACTIONS_TOKEN_URL}" target="_blank" rel="noopener">Create a fine grained token ↗</a> with access to <b>only the LokisVault repository</b> and the permission <b>Actions: Read and write</b>, then paste it here. It stays in this browser.</p>
               <div class="row"><input class="grow" name="token" type="password" autocomplete="off" placeholder="github_pat_…" aria-label="GitHub token" required>
                 <button class="primary small">Save and refresh</button></div>
             </form>`
          : ''
      }
    </div>`;
}

ACTIONS['prices-refresh'] = () => startPriceRefresh();
ACTIONS['prices-token-setup'] = () => {
  priceRun.setup = true;
  render();
};
ACTIONS['prices-token-forget'] = async () => {
  if (!(await ask('Forget the GitHub token for Refresh prices on this browser?'))) return;
  writeJson(ACTIONS_KEY, null);
  Object.assign(priceRun, { token: null, setup: false, error: '', note: '' });
  render();
};
FORMS['prices-token'] = (form, fd) => {
  const token = String(fd.get('token') ?? '').trim();
  if (!token) return;
  writeJson(ACTIONS_KEY, { token });
  Object.assign(priceRun, { token, setup: false });
  startPriceRefresh();
};

const currentTab = () => {
  const t = location.hash.slice(1);
  if (VIEWS[t]) return t;
  // A new visitor starts on Home, a returning one on the Wishlist as before.
  const empty = !Object.keys(state.relics).length && !Object.keys(state.parts).length && !state.wishlist.length && !Object.keys(state.mastered).length && !Object.keys(state.mods).length && !state.builds.length;
  return empty ? 'home' : 'wishlist';
};

// Re-rendering replaces the DOM, so remember which field had focus (by data-focus) and restore it.
function render() {
  hideZoom();
  const tab = currentTab();
  const active = document.activeElement;
  const key = view.contains(active) ? active.dataset.focus : null;
  const sel = key && 'selectionStart' in active ? [active.selectionStart, active.selectionEnd] : null;

  for (const a of document.querySelectorAll('#tabs a')) {
    const on = a.getAttribute('href') === `#${tab}`;
    a.classList.toggle('active', on);
    if (on) a.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  // Keep each sideways list (the mod strips) where it was scrolled, so adding a mod does not jump back.
  const scrolls = [...view.querySelectorAll('.strip')].map((el) => [el.closest('[data-build]')?.dataset.build, el.scrollLeft]);
  view.innerHTML = VIEWS[tab]();
  for (const [id, left] of scrolls) {
    const el = view.querySelector(id ? `[data-build="${CSS.escape(id)}"] .strip` : '.strip');
    if (el) el.scrollLeft = left;
  }

  if (key) {
    const el = view.querySelector(`[data-focus="${CSS.escape(key)}"]`);
    if (el) {
      el.focus();
      if (sel) try { el.setSelectionRange(...sel); } catch {}
    }
  }
}

view.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (el && ACTIONS[el.dataset.action]) ACTIONS[el.dataset.action](el, e);
});
view.addEventListener('change', (e) => {
  const el = e.target.closest('[data-change]');
  if (el && CHANGES[el.dataset.change]) CHANGES[el.dataset.change](el, e);
});
view.addEventListener('submit', (e) => {
  const form = e.target.closest('[data-form]');
  if (!form || !FORMS[form.dataset.form]) return;
  e.preventDefault();
  FORMS[form.dataset.form](form, new FormData(form));
});
// Name fields suggest from a datalist only once you type (Danilo, 2026-12-06: an empty field listed
// every frame). The field keeps its datalist in data-list and gets list= from 2 letters on.
document.addEventListener('input', (e) => {
  const el = e.target;
  if (!el.dataset?.list) return;
  if (el.value.trim().length >= 2) el.setAttribute('list', el.dataset.list);
  else el.removeAttribute('list');
});
let inputTimer;
view.addEventListener('input', (e) => {
  const el = e.target.closest('[data-input]');
  if (!el || !INPUTS[el.dataset.input]) return;
  clearTimeout(inputTimer);
  inputTimer = setTimeout(() => INPUTS[el.dataset.input](el), 150);
});
// Ctrl+Z (Cmd+Z) undoes the last change, unless you are typing in a field.
document.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.key.toLowerCase() !== 'z') return;
  if (e.target.closest?.('input, textarea, select, [contenteditable]')) return;
  e.preventDefault();
  undo();
});
window.addEventListener('hashchange', () => {
  render();
  window.scrollTo(0, 0);
});

function fillDatalists() {
  const opts = (names) => names.map((n) => `<option value="${esc(n)}"></option>`).join('');
  document.getElementById('dl-relics').innerHTML = opts(Object.keys(DATA.relics));
  document.getElementById('dl-parts').innerHTML = opts(Object.keys(DATA.parts).sort());
  document.getElementById('dl-sets').innerHTML = opts(Object.keys(DATA.sets).sort());
  document.getElementById('dl-mastery').innerHTML = opts([...new Set(masteryItems().map((m) => m.name))].sort());
  document.getElementById('dl-inventory').innerHTML = opts([...Object.keys(DATA.relics), ...Object.keys(DATA.parts).sort()]);
  if (!MODS) return;
  // Builds: frames and weapons, and for each kind of item the mods and arcanes that fit it.
  const list = (id, names) => {
    const el = document.getElementById(id) ?? document.body.appendChild(Object.assign(document.createElement('datalist'), { id }));
    el.innerHTML = opts(names);
  };
  list('dl-build-items', Object.keys(MODS.items));
  list('dl-all-mods', Object.keys(MODS.mods));
  list('dl-all-arcanes', Object.keys(MODS.arcanes));
  for (const cat of Object.keys(SLOTS)) {
    list(`dl-build-${cat}`, [
      ...Object.keys(MODS.mods).filter((n) => MOD_TYPES[cat].includes(MODS.mods[n].t)),
      ...Object.keys(MODS.arcanes).filter((n) => ARCANE_TYPES[cat].includes(MODS.arcanes[n].t)),
    ]);
  }
}

function fillSources() {
  const day = (iso) => (iso ? new Date(iso).toLocaleDateString('en', { year: 'numeric', month: 'short', day: 'numeric' }) : 'never');
  document.getElementById('sources').textContent =
    `Game data ${day(DATA.generatedAt)} (${DATA.sources.items}). Prices ${day(PRICES_AT)}, mod prices ${day(MODPRICES_AT)}, from warframe.market.`;
}

async function init() {
  try {
    const [items, prices, farm, mods, modprices] = await Promise.all([
      fetch('data/items.json').then((r) => {
        if (!r.ok) throw new Error(`items.json HTTP ${r.status}`);
        return r.json();
      }),
      fetch('data/prices.json').then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch('data/farm.json').then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch('data/mods.json').then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch('data/modprices.json').then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]);
    DATA = items;
    FARM = farm;
    MODS = mods;
    PRICES = prices?.prices ?? {};
    PRICES_AT = prices?.generatedAt ?? null;
    MODPRICES = modprices?.mods ?? {};
    ARCPRICES = modprices?.arcanes ?? {};
    MODPRICES_AT = modprices?.generatedAt ?? null;
  } catch (err) {
    view.innerHTML = `<div class="empty">Could not load game data (${esc(err.message)}). Try reloading.</div>`;
    return;
  }
  state = loadState();
  if (DEMO && isEmptyVault(state)) await loadDemo();
  if (DEMO) await demoPrices();
  if (DEMO) demoBanner();
  fillDatalists();
  fillSources();
  render();
  syncNow();
}

async function loadDemo() {
  try {
    const r = await fetch('data/demo.json', { cache: 'no-store' });
    state = sanitize(await r.json());
    save();
  } catch {
    toast('Could not load the demo data');
  }
}
// The demo's few made-up prices go over the real ones, so every Wishlist case shows.
async function demoPrices() {
  try {
    const d = await (await fetch('data/demo.json', { cache: 'no-store' })).json();
    for (const [k, v] of Object.entries(d.demoPrices ?? {})) PRICES[k] = { ...PRICES[k], ...v };
  } catch {}
}
function demoBanner() {
  const bar = document.createElement('div');
  bar.className = 'demo-bar';
  bar.innerHTML = `<b>Demo vault</b> <span>Made-up data and a few made-up prices to try things. Your own vault is untouched.</span>
    <button class="small" data-demo="reset">Reset demo</button>
    <a class="small" href="${location.pathname}#home">Leave demo</a>`;
  bar.querySelector('[data-demo=reset]').addEventListener('click', async () => {
    try {
      localStorage.removeItem(STORE_KEY);
    } catch {}
    await loadDemo();
    render();
    toast('Demo reset');
  });
  document.body.prepend(bar);
}

init();
