# Loki's Vault: handoff and project brief

Read this whole file before doing anything. It is the spec and the status of the project.

## Rules for this repo

* Everything in the repo is written in **English**: code, comments, UI text, README, commit messages.
* The owner (Danilo, GitHub `DPaess`, in game nick `Z.e.r.0`, favourite frame Loki) may write in Portuguese or English. Answer in English. Tell him what you are doing as you go.
* Work in small steps and commit after each one (Conventional Commits, e.g. `feat(relics): ...`). Claude co-author trailers are fine.
* When writing prose to Danilo, never use dashes or hyphens as punctuation and never use semicolons. Prefer flowing prose over short fragmented sentences.
* **Digital Extremes terms come first.** Before building any feature, check it against DE's EULA and Terms of Use and tell Danilo the verdict before writing code. Never build anything that reads game memory, sniffs or alters network traffic, injects into or automates the game client, uses his account credentials or tokens against DE's servers, automates trading, or redistributes DE art and icons (copies them into the repo or serves them from our site), even if asked. Showing DE's images by loading them from DE's own Public Export is allowed, see the next point. Explain why and offer a compliant alternative instead.
* Public repo, MIT license. Fan project, never Digital Extremes or Warframe logos (DE's Content Policy needs written consent for those). Keep the footer disclaimer. **In game item images** (mod art, arcanes, frames, weapons and other items) may be shown on the site, Danilo's decision on 2026-12-01 after reading DE's Content Policy (July 2020: "Use of Warframe assets must be non-commercial", no charging for access): the site loads them in the browser straight from DE's Public Export (`https://content.warframe.com/PublicExport` + the item's `textureLocation` from `ExportManifest`), they are never committed to the repo or copied into `public/`, and the site stays free and non-commercial. No images from the wiki or other fan sites. Used today in Builds (mod cards, arcanes, the build's item, Archon shards), Wishlist (each set's frame or weapon) and Resources (icons). `scripts/build-mods.mjs` writes the paths into `mods.json` (`i` on mods, arcanes and items, `img.sets`, `img.resources`, `img.shards` keyed `Crimson` or `Tauforged Crimson`, from DE's `ArchonCrystal<Amar|Boreal|Nira|Green|Orange|Violet>` and its `Mythic` variant) from `ExportManifest` and `ExportResources`, and keeps the previous paths if DE's export cannot be read. The one exception is the cropped how-to screenshots in `docs/screenshots/` used by the README (Danilo approved them on 2026-10-25, allowed by DE's Content Policy for non-commercial use). They never go into `public/`, and must be cropped so no nick, currency or overlay shows. The second exception is the eight **polarity symbols** (Madurai, Vazarin, Naramon, Zenurik, Unairu, Penjaga, Umbra, Any), Danilo's call on 2026-12-04 so the Builds tab matches the game: they are not in DE's Public Export, so they were downloaded once from the official wiki (wiki.warframe.com, files `<Name> Pol(xBlack).svg` and `Any Pol(xBlack).png`, marked there as fair use or used with permission) and committed in `public/img/polarity/`, credited to Digital Extremes in the footer, used only to show polarity, and the site stays free and non commercial. The third exception is the **mod card frames**, Danilo's call on 2026-12-05 so cards look exactly like the game's: the top and bottom frame pieces per card style (`<Style>FrameTop.png` and `<Style>FrameBottom.png` for Bronze, Silver, Gold, Legendary, Amalgam, Galvanized and Peculiar), also absent from the Public Export, downloaded once from the same wiki into `public/img/frames/`, credited to Digital Extremes, used only to frame mod cards. The fourth exception is the **arcane bases**, Danilo's call on 2026-12-05 so arcanes look like the game's: the four `ArcaneBackground<Rarity>.png` images (Common, Uncommon, Rare, Legendary, the pedestal an arcane sits on), also absent from the Public Export, downloaded once from the same wiki (marked there as used with permission) into `public/img/arcanes/`, credited to Digital Extremes, used only behind arcane icons. The fifth exception is the **Tauforged Archon shard icons**, Danilo's call on 2026-12-06 so Tauforged shards look like the game's: DE's Public Export only has their glow layer, so the six `Tauforged<Color>ArchonShard.png` images (Crimson, Azure, Amber, Violet, Emerald, Topaz) were downloaded once from the same wiki into `public/img/shards/`, credited to Digital Extremes, used only to show Tauforged shards. Regular shards still load from the Public Export. No other DE or wiki image may be committed or hotlinked, and never Overframe's files.

## What this is and why

Danilo plays Warframe through **GeForce Now** (cloud). Overlay tools such as AlecaFrame, WFInfo live mode or WFIT cannot read his inventory because the game does not run on his machine (and memory reading tools violate DE's terms anyway). He wants one place to:

1. Track the **relics** he owns (count per refinement: intact, exceptional, flawless, radiant).
2. Track the **prime parts** he owns.
3. Keep a **wishlist** of prime sets he wants to build, see which parts are missing, which of **his relics** drop them, and which **relics he should farm** (or buy) to get them.
4. Track **mastery**: every masterable item, prime and non prime, marked mastered or not, with remaining mastery points.
5. Decide which spare prime parts to **sell for platinum** and which to **trade for ducats** (Baro Ki'Teer), based on **warframe.market** prices.

All inventory is entered **by hand** in the site (Danilo is fine with that). Nothing ever touches the game. Inventory lives in the browser (`localStorage`) with JSON export/import for backup.

## Architecture

Static site on **GitHub Pages**, no backend, no server, no paid hosting.

```
public/                 # what Pages serves
  index.html            # shell: header, tabs, <main id="view">, datalists   (DONE)
  style.css             # dark theme, Orokin gold accent                      (DONE)
  favicon.svg           # original hammerhead silhouette (Loki Prime colours), off-white and gold, not DE art               (DONE)
  app.js                # all UI logic, vanilla JS ES module                  (DONE)
  data/items.json       # generated by scripts/build-data.mjs                 (DONE, committed)
  data/prices.json      # generated by scripts/fetch-prices.mjs               (DONE, committed)
  data/modprices.json   # generated by scripts/fetch-mod-prices.mjs           (DONE, committed)
  data/farm.json        # generated by scripts/build-farm.mjs                 (DONE, committed)
  data/mods.json        # generated by scripts/build-mods.mjs                 (DONE, committed)
scripts/
  build-data.mjs        # game data pipeline                                  (DONE, tested)
  fetch-prices.mjs      # warframe.market price pipeline                      (DONE, tested)
.github/workflows/      # daily refresh + Pages deploy                        (DONE)
README.md               # public readme                                       (DONE)
```

Why prices are fetched by a GitHub Action instead of the browser: warframe.market asks for at most 3 requests per second and may not send CORS headers, so the browser only reads `data/prices.json` that the Action writes once a day.

### Data sources

* `@wfcd/items` (npm, Warframe Community Developers): masterable items, prime sets, components, ducats. Note: in current versions the items only reference components by `uniqueName`. Full component records (name, `ducats`, `tradable`, `drops`) live in `data/json/Components.json`. The package `exports` field blocks `require('@wfcd/items/...')` subpaths, so the script reads files from `node_modules/@wfcd/items/data/json` by path.
* `https://raw.githubusercontent.com/WFCD/warframe-drop-data/main/data/relics.json`: every relic with rewards and chances per refinement (DE's official drop tables).
* `.../data/all.slim.json`: every mission/bounty drop. A relic counts as **farmable now** if `"<Era> <Name> Relic"` appears there. Prime Resurgence (Varzia, Aya) relics are not in drop tables, so they show as vaulted. Mention that in the UI.
* `https://api.warframe.market/v2`: `GET /items` (catalog with `slug`, `i18n.en.name`, `ducats`) and `GET /orders/item/{slug}/top` (top buy and sell orders, `data.buy[]` / `data.sell[]` with `platinum`, `rank`, `user.status`). Send headers `Language: en`, `Platform: pc`, `Crossplay: true`. Only orders whose user status is `ingame` count (Danilo, 2026-12-06: online on the website is not enough).

### `public/data/items.json` shape (produced by build-data.mjs)

```jsonc
{
  "generatedAt": "ISO date",
  "sources": { "items": "@wfcd/items 1.1276.34", "drops": "..." },
  "relics": {
    "Neo H4": {
      "era": "Neo",
      "farmable": false,                       // dropping in missions/bounties today
      "rewards": [
        { "item": "Larkspur Prime Blueprint", "rarity": "common",
          "chance": { "intact": 25.33, "exceptional": 23.33, "flawless": 20, "radiant": 16.67 } }
      ]                                         // sorted common first; rarity derived from intact chance
    }
  },
  "sets": {
    "Loki Prime": { "id": "/Lotus/...", "category": "Warframe", "type": "Warframe", "vaulted": true,
                    "parts": [ { "name": "Loki Prime Chassis Blueprint", "count": 1 } ] }
  },
  "parts": {
    "Loki Prime Chassis Blueprint": { "ducats": 45, "sets": ["Loki Prime"],
                                      "relics": ["Lith G2", "Lith O2"], "farmable": false }
  },
  "mastery": [
    { "id": "/Lotus/Powersuits/Loki/LokiPrime", "name": "Loki Prime", "category": "Warframe",
      "type": "Warframe", "prime": true, "xp": 6000, "mr": 0, "vaulted": true }
  ]
}
```

Current numbers: 809 masterable items, 162 prime sets, 594 prime parts, 801 relics (35 dropping now). Part names are exactly the relic reward names (e.g. `Wisp Prime Chassis Blueprint`), which is also how the game names them in the inventory. Some relic rewards are not prime parts (`Forma Blueprint`, `2X Forma Blueprint`, Requiem mods, Kuva, Riven Sliver, Exilus adapter, Ayatan star). Kavasa Prime collar parts are prime parts with `sets: []`.

Mastery categories in the data: Warframe, Primary, Secondary, Melee, Archwing (incl. arch guns/melee), Companion (sentinels, pets, companion weapons), Modular (Zaw strikes, Kitgun chambers, K-drive decks), Necramech. Known gaps: Amps, MOA/Hound parts beyond what @wfcd lists, Plexus, intrinsics and star chart are not included. Fine for v1, mention it in the README.

Mastery points: 200 per rank for frames, companions, archwings, necramechs, K-drives, 100 per rank for weapons. Rank cap 30 (40 for Kuva/Tenet/Coda style weapons and necramechs, taken from `maxLevelCap`).

### `public/data/prices.json` shape (produced by fetch-prices.mjs)

```jsonc
{ "generatedAt": "ISO date or null", "source": "...",
  "prices": {
    "Loki Prime Chassis Blueprint": { "slug": "...", "sell": 5, "sellMed": 6, "buy": 4, "sellers": 5, "ducats": 45 },
    "Loki Prime Set": { ... },
    "Neo H4 Relic": { ... }
  } }
```

Keys are our names, plus ` Set` for sets and ` Relic` for relics (intact price). `sell` is the cheapest live seller (use this as "the price", Danilo's choice on 2026-10-25), `sellMed` the median of the five cheapest live sellers (fallback), `buy` the best live buy order. Entries can carry `stale: true` when a fetch failed and the previous value was kept.

**fetch-prices.mjs is tested** against the real v2 API. Names match almost one to one (1555 of 1557, the two misses are relics the market does not list). Relic orders carry a `subtype` (refinement), only `intact` orders are priced. `/orders/item/{slug}/top` returns at most five orders per side. A full run takes about 10 minutes.

## The web app to build (`public/app.js`)

Vanilla JS ES module, no framework, no build step. Hash routing on the tabs already in `index.html` (`#home`, `#relics`, `#parts`, `#wishlist`, `#builds`, `#mods`, `#arcanes`, `#mastery`, `#trade` (Market), `#data`; the site opens on `#home` when the vault is empty and on `#wishlist` otherwise). Toolbars follow Danilo's pick A (2026-12-06): one line, every control 36px high, dropdown labels inside the box (`.toolbar > .field`), switches joined (`.seg`), all from shared CSS. Render into `<main id="view">` with template strings, always HTML escape names, use event delegation. Fill the three `<datalist>`s (`dl-relics`, `dl-parts`, `dl-sets`) for autocomplete. Every search field shows up to 8 suggestions from what it searches while it has focus (`searchSuggest`, the site's own list since the view redraws as you type and the browser's popup would close, arrow keys and Enter work). Name fields keep their datalist in `data-list` and only get `list=` once two letters are typed (Danilo, 2026-12-06: an empty field listed every frame). Fill `#sources` in the footer with the data and price timestamps. CSS classes already exist in `style.css` (`.panel`, `.grid.stats`, `.stat`, `.bar`, `.toolbar`, `.table-wrap`, `.badge.farm|vault|gold|void`, `.verdict.sell|ducat|hold`, `.card`, `.counts`, `.rewards`, `.reward.common|uncommon|rare|want`, `.part-line`, `.empty`, `.note`, `.toast`), reuse them.

### State (localStorage key `lokisvault:v1`)

```js
{
  v: 1,
  relics:   { "Neo H4": { intact: 2, exceptional: 0, flawless: 0, radiant: 1 } },
  parts:    { "Loki Prime Chassis Blueprint": 1 },
  resources: { "Rubedo": 1200 },            // only names in farm.json resources
  wishlist: ["Loki Prime"],                 // set names
  mastered: { "/Lotus/Powersuits/Loki/LokiPrime": true },   // keyed by mastery id
  mods:     { "Primed Continuity": 5 },     // rank of your copy, 0 is valid (owned unranked)
  modSpares: { "Vitality": { "0": 2, "10": 1 } },   // copies beyond yours, per rank (a plain number from before 2026-12-06 is R0 spares)
  arcanes:  { "Arcane Energize": 5 },       // rank of your copy, one copy serves every build like a mod (since 2026-12-06)
  arcSpares: { "Arcane Grace": { "0": 2 } }, // arcane copies beyond yours, per rank
  arcV: 2,                                   // absent: arcanes held copies, converted on load (most copies make your rank, the rest spares at the ranks they make)
  builds:   [{ id, item: "Loki Prime", name, link,                 // link: https only (Overframe)
               pols: { n: [8 slot polarities], top: "naramon", x: "" },   // per slot, start from the item's
               mods: [{ name, rank, slot: "aura"|"stance"|"exilus"|"n", pos: 0-7 for "n" }],
               cond: ["Galvanized Chamber"],                       // conditional effects counted
               arcanes: [{ name, rank }],                          // done when your copy (state.arcanes) reaches rank
               shards: [{ color: "Crimson", tau: false, done: false }],
               forma: 1,                                           // Forma applied so far
               potato: ""|"need"|"done" }],                       // Reactor or Catalyst
  wallet:   { endo: 50000, credits: 0 },
  settings: { ducatRatio: 10, cards: "compact", dissolveBelow: 5, relicSure: 95 },   // relicSure 80 or 95 (absent: 90)   // ducats per plat threshold, mod card style (absent: full), dissolve mods under this many plat
  savedAt: 1761350000000                     // ms, bumped by save(), newest copy wins in sync
}
```

A **demo vault** (2026-12-06, so Danilo can try features on sample data): `?demo` in the address loads `public/data/demo.json` (made up, from `scripts/build-demo.mjs`, `npm run build:demo`, seeded so it is the same every run) under its own key `lokisvault:demo`, with sync off and a banner with Reset demo and Leave demo. Its wishlist shows every case (Acceltra ready to build, Burston with Crack, Relics and Buy, Citrine with Farm, vaulted Loki), helped by a few made-up prices in `demoPrices` that only the demo merges over the real ones. Home links to it. The real vault is never touched.

Optional Gist sync keeps its own keys, never exported: `lokisvault:sync` (`{ token, gistId, at }`) and `lokisvault:v1:before-sync` (the local copy replaced by the last download, for Restore). The Gist file is `lokisvault.json` and holds the state above.

Drop zero counts from storage. Wrap every localStorage access in try/catch.

Helper: `priceOf(name)` returns `prices[name]?.sell ?? prices[name]?.sellMed ?? null`. Sets use `"<set> Set"`, relics `"<relic> Relic"`.

Derived "need" for a part = sum over wishlist sets of `part.count`. "Missing" = need minus owned (min 0). "Spare" = owned minus need (min 0). Parts of wishlist sets are **wanted**.

### Tabs

0. **Home** (`#home`, added 2026-12-05 at Danilo's request): a setup guide for newcomers, eight steps (relics, prime parts, wishlist, resources, mastery, mods, builds, backup) each ticked from the state (backup counts as done once sync has a token), the first open step highlighted as next, and an Every session list. Returning players see "Welcome back" and how many steps are done.
1. ~~Overview~~: removed on 2026-10-25 at Danilo's request (he did not use it; its numbers live in the other tabs).
2. **Relics**: input with `list="dl-relics"` plus Add button. One `.card` per owned relic: name, era, badge "Dropping now" (`.farm`) or "Vaulted" (`.vault`), four number inputs for the refinements, rewards list colored by rarity showing chance for the best refinement owned and the price (`p`) and ducats, rewards needed for the wishlist highlighted with `.want`. Show expected value per opening (sum of chance × price) for intact and radiant, plat and ducats. Toolbar: filter (all, has wanted parts, vaulted only), sort (EV, name, count). Remove button on each card.
3. **Prime parts**: input with `list="dl-parts"` and quantity, Add. Table of owned parts: name, set(s), owned (editable number), needed for wishlist, ducats, price. Group or sort by set. Show sets you can build right now from owned parts.
4. **Wishlist**: input with `list="dl-sets"`, Add. One card per set: completion bar, set market price, each part as a `.part-line` with have/need and, when missing, where to get it:
   * "In your relics:" owned relics that contain it with counts and chance for the owned refinement.
   * "Farm:" relics that contain it and are `farmable`, sorted by chance.
   * **Buy the part, buy relics or farm relics** (Danilo's rules on 2026-12-06, `getChoice` and `getLines`), all in plat, a tag with one word on the line to follow, each word its own colour (Buy green, Crack gold, Farm blue, Relics violet, Danilo 2026-12-06), Danilo's rules on 2026-12-06 (`getTag`): Buy when buying the part is cheapest, Crack when relics beat it and you own some that drop it, and when you own none, Farm or Relics for whichever is cheaper, farming the relics or buying them, in plain words with the numbers on hover. Your time is worth your best plat per hour in Market, Where to farm (automatic, Danilo's pick), opening a relic takes `CRACK_MIN` 5 minutes (he opens one per rotation in endless fissures, 3 or 4 a mission). Relics you own that hold the part are free cracks first, at their refinement's chance (and if they reach the certainty the card just says crack them). The rest of the way is n = ln((1 − sure) / miss) / ln(1 − q) cracks, `settings.relicSure` 80, 90 (default) or 95%. Buy the part: its price. Buy relics: n × (relic lowest sell − other drops sold to buy orders, under the dissolve threshold 0) + n × 5 min of time. Farm relics: n × (minutes per relic at the fastest farm.json place, `minutesFor(m) / e`, + 5) of time − n × the other drops; vaulted relics say farming is not possible. With real prices buying the part wins nearly always.
   * if every relic is vaulted: "Vaulted. Buy on warframe.market for ~Xp" (link to `https://warframe.market/items/<slug>` when the slug is known) and mention Prime Resurgence.
   Mark set as built: removes it from the wishlist and uses up its parts and resources, with no confirmation dialog (an Undo toast instead, since a blocked dialog made the button look dead for Danilo on 2026-11-15). It does not touch mastery. Every other confirmation goes through `ask(message, { ok, cancel, danger })`, the site's own dialog (Danilo, 2026-12-06: not the browser's), which returns a promise, so handlers that confirm are async and `await ask(...)`.
5. **Mastery**: summary bar (mastered points / total, items). Filters: search, category, prime or non prime, status (default: not mastered). Table with checkbox, name, category, type, xp, MR requirement, badge for prime vaulted. For an unmastered prime that is not in the wishlist, an "Add to wishlist" button. Bulk actions: "Mark all shown as mastered" and "Unmark all shown", both with `confirm()`. This bulk action is how Danilo will do the first fill quickly.
6. **Market** (`#trade`, named Sell or ducat until 2026-12-05, then Sell guide, Market since 2026-12-06 at Danilo's request): every part with spare > 0. Columns: part, spare, price (lowest live sell), instant sell (best live buy order), ducats, ducats per plat, verdict. Verdict: no price data → "Hold" (`.hold`). `ducats / price >= settings.ducatRatio` → "Ducats" (`.ducat`), otherwise "Sell" (`.sell`). The ratio is editable at the top (default 10, explain it in one line). Totals at the bottom for the sell pile in plat and the ducat pile in ducats. Also list full spare sets where selling the set beats selling parts separately. Since 2026-12-05 the tab has sections switched at the top (`ui.tradeSec`), Prime parts, Mods and Arcanes, each with its count and the plat in its sell pile, and **Farm for plat** (2026-12-06, criteria agreed with Danilo the same day): **Where to farm** ranks every farm.json place (missions, bounties, vaults, Railjack) and live fissure by points. Plat, up to 100 (best place 100): plat per hour = Σ reward price × chance per reward (farm.json `e`, now with mod and arcane rewards) × 60 ÷ minutes per reward (`MISSION_MINUTES`, estimates: Capture 2, Excavation 2.5, Interception, Disruption, Rescue 3, Defense, Exterminate, Spy, Sabotage 4, Survival, Mobile Defense 5, bounty run 10, Railjack 12, else 5). Mods and arcanes count unranked, a relic at the more of opening intact and selling sealed (best buy order, or lowest sell with three or more sellers, since one seller's ask is not a price), anything under the dissolve threshold counts 0. A fissure crack adds only what opening your best relic of the tier beats selling it sealed. Usefulness, up to 50 each, per minute against the best place: wishlist relics or a crack for a missing part, mods and arcanes builds need and you lack, short resources. Each row lists what to aim for there (top selling rewards with chance and rotation, a relic saying whether to sell it sealed or open it for a named part with its price and chance, wishlist relics with the part, build mods, short resources) and the points breakdown. Enemy specific drops are not counted. Under it, mods and arcanes sold for standing (syndicates, Conclave, Simaris) are listed by price, so the mod list is not buried under the parts table. The Mods section is **Mods to sell or dissolve** (added 2026-12-05): spare copies (`modSpares`) at their ranks (maxed price at max rank, else unranked), and your one copy of a mod no build uses at its rank (maxed price at max rank, else unranked), highest price first, with a Sold or Dissolved button. Verdict like the ducat one, Danilo's rule on 2026-12-05: a mod selling for less than `settings.dissolveBelow` plat (default 5, editable on the panel), or with no live orders, gets "Dissolve" (`.verdict.dissolve`), otherwise "Sell". Dissolve Endo values are not used (DE publishes none). The **Arcanes** section lists spares at their ranks and your copy of an arcane no build uses (maxed price at max rank, unranked price at R0, copies × unranked price in between, marked ≈), suggests fusing unranked spares into max rank ones when one sells for more than its copies, and uses the same threshold to say Dissolve (for Vosfor). `fetch-mod-prices.mjs` prices arcanes too (`arcanes` in modprices.json, warframe.market tag `arcane_enhancement`, `--only mods|arcanes`). Mod prices come from `data/modprices.json` (`fetch-mod-prices.mjs`: every tradable mod, `top?rank=0` and `top?rank=<max>`, about 2,800 requests and half an hour, so it is its own script and runs only on the daily schedule, keeping Refresh prices quick). A Market prices panel on top has **Refresh prices**: warframe.market sends no CORS header and rejects the preflight (403, checked 2026-11-13), so the button starts the workflow through `POST /repos/DPaess/LokisVault/actions/workflows/update-and-deploy.yml/dispatches` with a fine grained token (only LokisVault, Actions read and write) kept in `lokisvault:actions`, never exported or synced. It follows the run and reloads `data/prices.json` when it succeeds. A scheduled or manual run already in progress is followed instead of starting another.
7. **Data** (every bulk input lives here, Danilo's call on 2026-12-06, the other tabs keep only their one item Add field and link here): a vault summary (counts linking to each tab), **Add a list** (one textarea, kind picked with buttons in `BULK_KINDS`: relics and parts, mods, arcanes, mastered items, each with what it does and an example; mods go through `applyModList`, arcanes through `applyArcaneList`, the rest through `bulkApply`; unrecognised lines stay in the box), Add from screenshots, then Keep it safe: export JSON (download `lokisvault-backup-YYYY-MM-DD.json`), import JSON file (validate, replace state), sync, and reset (confirm) folded under Start over. The Mods and Arcanes tabs link to it with that kind picked (`bulk-goto`). Line formats:
   * relics: lines like `Neo H4`, `2 Neo H4 Radiant`, `Neo H4 Relic (Radiant) x3`, `3x lith g1`.
   * parts: `Loki Prime Chassis`, `2x Loki Prime Chassis Blueprint`, `Ash Prime Systems x2`. Match case insensitively, accept a missing trailing "Blueprint", accept a unique prefix match.
   * mastered: one item name per line.
   * mods: `Serration R10`, `Vitality R0 x3`, `3x Redirection` (sets each listed mod: the highest rank is your copy, the rest spares at their ranks). Arcanes the same way: `Arcane Energize R5`, `Arcane Grace R3 x2`.
   Relics and parts add to the existing counts and shows a report of matched lines and unmatched ones.

**Builds** (`#builds`, added 2026-12-01): track what is left to finish a build. Since 2026-12-06 (Danilo's request) each build is a short card until clicked open (`ui.buildOpen`, a new build opens by itself) showing % done and chips for what is left (Endo, mods to find or rank, arcane copies, Forma, Reactor or Catalyst, shards), each frame or weapon is one card with its builds as tabs like the game's configs (Danilo's pick on 2026-12-06, `ui.buildTab`, a + New build tab adds one for that item, and switching tabs keeps the card open or closed as it was), its header adding up what all its builds need, an open build ends with its own Still to find Archon shards as a row of slots showing DE's shard icon (a drawn diamond in the shard colour if the icon is missing, dim while planned) with an editor under the row for colour, Tauforged, Planned or Installed and Remove (`shardRow`), a Finish this build section (Forma as a − + counter with a pip per Forma, the Reactor or Catalyst as Not needed, Needed, Installed buttons, then Still to find with only mods, arcanes and shards), and a red Delete build button kept apart from Close (Danilo mixed them up). The open card has no typed Add field or Paste a list any more (Danilo, 2026-12-06): mods come from the list under the slots or the empty slot panel, every build has a name (empty means the item and a number, `nextBuildName`, and a name cannot be cleared), and the totals for all builds (with the Endo and credits you have) come last (`needsOf(list)`, `buildNeeds(list)`). The build is laid out like the game's upgrade screen (Danilo compared it with an in game screenshot on 2026-12-04 and asked for the same screen): a left column with capacity as remaining/total and a bar, then the stats as the game lists them (Health, Shield, Armor, Energy, Sprint Speed, then Ability; weapons get Damage, Weapon and Average groups); the middle with aura or stance and exilus centered over the 8 normal slots in two rows of four; the arcanes stacked on the right with diamond rank pips, clicked to edit like a slot; and under it a collection strip (two rows scrolling sideways, search, sort, My mods or All mods). The Builds tab uses the whole screen width (`main.wide`, up to 1760px) so cards reach the game's size. Mods show as cards drawn like the game's: a metal frame in the rarity's colours with cut corners and a crest, the mod art from DE's Public Export, drain and polarity in a tag at the top right (green when the slot matches, red when not), rank pips under the frame. Two styles, switched by Full cards or Compact in the toolbar of the cards (the Mods tab's filters and each open build's mod list, Danilo 2026-12-06) and kept in `settings.cards`: full (default, like the game's expanded card: art, name, the mod's text at its rank from mods.json `s` with signed numbers scaled by `(rank + 1) / (max + 1)`, type) and compact (225 by 110, art filling the frame, name centered). The frame and pips are our CSS, polarity shows as DE's symbol from `public/img/polarity/` (see the exception above), drawn as a CSS mask so it takes the tag's colour. Polarity belongs to the slot (`pols`, starting from the item's innate polarities in the game data's order). Click a slot to edit it in the panel under the grid (Danilo asked for a friendlier one on 2026-12-05): a header with the mod, rarity, Not owned and Remove and close buttons, where to find it when not owned, your copy and the build's rank as clickable rank buttons (`rankPicker`), the slot polarity as its symbols (`polPicker`, with whether it matches), and Move to; an empty slot gets a name field and the polarity symbols, drag a mod onto another slot to move or swap, drag one from the strip onto a slot to put it there (the mod in that slot goes back), double click a strip card to fill the selected slot when it is empty, else the best free one (`bestFreeSlot`, Danilo's order on 2026-12-05: same polarity, no polarity, Any, other polarity, the exilus included for mods that fit it and first on a tie) (one click only picks it, Danilo's call on 2026-12-05: a single click equipping made a double click equip the next mod that slid under the pointer), double click a slotted mod or use its ✕ to take it out, drag a slotted mod onto the strip to take it out. Double clicks are detected in `isDouble()` by what was clicked, since the first click redraws the page. The strip uses the same cards as the slots and keeps its scroll position across redraws. Every card of a style has the same size (Danilo, 2026-12-05): on full cards the name is cut at two lines and the text at two, with an ellipsis, and the hover zoom shows them whole. A Stat select in the strip bar (next to Sort, options from `statChoices`) filters the strip to the mods that change that stat, and clicking a stat in the stats panel sets the same select (`modHasStat`: the parsed effects in `e`, else words in the mod text, and combined elements count their two parts), again to clear. Builds saved before positions (polarity on each mod) are converted in `cleanBuild`. The **Mods** tab (`#mods`, a view inside Builds until Danilo asked for its own tab on 2026-12-05) shows the whole collection as cards with one card per rank you hold, like the game's collection (Danilo's pick on 2026-12-06, `stacksOf`, `stackCtl`): the top one says Your copy, the others Spare, and each has a Rank stepper (− value +, Max; it moves one copy, so a stack of several splits like in the game) and a Copies stepper (typeable, then ✕ that removes those copies after a confirmation), no Used by line (the filter stays), and links to Data for a pasted list (`Serration R10`, `Vitality R0 x3`, `3x Redirection`): each listed mod is set, the highest rank is your copy and the other copies are spares at their ranks. Danilo fills it from screenshots of the game's mod screen that Claude reads and turns into such a list. The selected slot narrows the strip (Danilo, 2026-12-05): exilus shows only exilus mods, aura or stance only those, a normal slot only normal mods, and an arcane slot turns the strip into the arcanes the item takes (`arcaneStrip`, double click or drag onto an arcane slot). The slot drop attribute is `data-slot-drop` because the Data tab's screenshot zone uses `data-drop`. Danilo plans on Overframe (no API, scraping it is off limits, so builds keep its link and take mod names typed in a slot or picked from the list). `mods.json` comes from `@wfcd/items` (which is built from DE's Public Export): mods with rarity, max rank, polarity, base drain, compat and exilus flag, arcanes with max rank, and Warframes, primaries, secondaries and melee with innate polarities, aura or stance polarity, exilus polarity and base stats. Rivens, Focus Ways and set bonus entries are skipped. Mods are shared across builds (one ranked copy serves all), so Endo is counted once per mod at the highest target: `10 × rarity factor (C1 U2 R3 L4) × (2^rank − 1)`, credits 48.3 per Endo. Arcanes are shared like mods: rank n is `(n+1)(n+2)/2` copies fused. Forma needed = slots whose polarity differs from the item's innate one at that position. Mods and arcanes that do not fit the item, and augments for another frame, are refused. Capacity (step 2, rules from the wiki's Mods, Polarity and Aura pages on 2026-12-01): drain = base drain + rank, matching slot halves rounded up, mismatched +25% rounded to nearest, Any (Omni) halves all but Umbra, aura or stance value ×2 matching, ×0.8 rounded down mismatched, total = item rank (`cap`, 30 or 40) ×2 with Reactor or Catalyst (counted when the plan has one). Non Umbra mods in Umbra slots are unconfirmed, counted as no modifier. Stats (step 3, approximate): mods.json `e` holds effects parsed from the mod text at max rank (`[stat, value, conditional, stacks]`), scaled by `(rank + 1) / (max + 1)`. Conditional ones count only when ticked in the build (`cond`), at full stacks. Frames: Strength, Duration, Efficiency (cap 175%), Range, and health, shield, armor, energy from base values. Weapons: damage per type with elements combined in mod order then the innate element, crit, status, multishot, fire rate, magazine, reload, average per shot (`hit × (1 + cc × (cm − 1)) × multishot`), burst and sustained per second. Not counted: arcanes, Archon shards, Helminth, set bonuses, mods whose text is not a plain stat. Same named mods have hidden Beginner, Intermediate and Expert variants in @wfcd: build-mods.mjs keeps the regular record.

**Arcanes** (`#arcanes`, added 2026-12-05 at Danilo's request): the arcane collection as cards like the Mods tab (2026-12-06), rank diamonds in blue like the game, and the hover zoom shows the arcane large with its text at your rank (mods.json arcanes `s`, text per rank): the arcane on its base, one card per rank you hold with the same controls as a mod card (`stackCtl`), no box around each arcane, plus search, type filter and Used by my builds. Since 2026-12-06 (Danilo) an arcane works like a mod: your copy at a rank serves every build, spares are kept per rank, and a build's arcane is done when your copy reaches its rank. A list pasted in Data (`Arcane Energize R5`, `Arcane Grace R3 x2`, `Molt Augmented R0 x7`) sets each listed arcane like the mods. The arcane slot panel sets your copy's rank (`arc-rank-set`) and the build's rank.

**Resources** (`#resources`): owned, needed by the wishlist, short, planets, and a link to Missions filtered to that resource.

**Missions** (`#missions`): ranks `farm.json` missions by resources, wishlist relics or both. Three signals, each scaled against the best mission and added: planet drops (short resources on that planet times the drop bonus, regular star chart nodes only), mission rewards (share of the shortfall covered per reward), wishlist relics (chance per reward of a relic and then a missing part at Intact). Dark Sector and Steel Path bonuses stack additively. `farm.json` holds per reward averages (`e`, using A, A, B, C for endless missions) and the best rotation (`r`). Planet resources and Dark Sector bonuses are hand kept tables in `scripts/build-farm.mjs`, from the wiki.

**Void Fissures** are rows of the Missions table (Danilo's call on 2026-11-13, replacing a separate panel), read on first open and on Refresh fissures, never on a timer. A fissure row reuses its node's normal mission (planet drops, reward table) and adds the crack: the best owned relic of that tier (Omnia takes any) for a missing part at its best owned refinement, added to the wishlist signal in the same unit (percent per run). Danilo always plays Steel Path when possible (2026-11-13), so every star chart row gets +100% with no checkbox, and only normal fissures (normal mode only) go without it. Void Storms get no planet resources (Railjack). Filter `fiss`: missions and fissures (default), only fissures (lists all, even scoring 0), only normal, Steel Path or Void Storm fissures, no fissures. Tries DE's `https://api.warframe.com/cdn/worldState.php` first (decoded with `farm.json` `nodes` and `missionTypes`, from WFCD/warframe-worldstate-data), and falls back to `https://api.warframestat.us/pc/fissures` because DE's feed sends no CORS header today (checked 2026-11-13, the old `content.warframe.com/dynamic/worldState.php` is 404). Danilo asked to switch to DE's feed only once it works, which this does by itself. Do not fetch DE's feed from a server instead: on 2026-11-15 a GitHub Action reading it got `HTTP 403 from AkamaiGHost`, DE refuses cloud servers (likely why WFCD's feed went stale too), so that Action was reverted and getting around the block is off limits. 

Show a small `.toast` after saves and imports. Everything must work at phone width.

## GitHub Action (`.github/workflows/update-and-deploy.yml`)

* Triggers: push to `main`, `schedule` once a day (e.g. `17 9 * * *` UTC), and `workflow_dispatch`.
* Permissions: `contents: write`, `pages: write`, `id-token: write`.
* Job 1 `data`: checkout, setup Node 22, `npm ci`, `npm run build:data`, `npm run build:mods`, `npm run build:farm` with `continue-on-error: true`, `npm run fetch:prices` with `continue-on-error: true` (keep the committed prices if it fails) on `schedule` and `workflow_dispatch`, not on push (dropped on 2026-11-13, the daily schedule was brought back on 2026-11-16 next to the button), then `npm run fetch:modprices` with `continue-on-error: true` on `schedule` only, commit `public/data/*.json` if changed with message `chore(data): daily refresh` as `github-actions[bot]`, using `[skip ci]` to avoid loops, push.
* Job 1 then runs `actions/configure-pages` and `actions/upload-pages-artifact` with `path: public`. Job 2 `deploy` (needs data) only runs `actions/deploy-pages`. Keep upload and deploy in separate jobs: in one job deploy-pages kept failing with "No artifacts named github-pages" (Nov 22 to 24, 2026).
* Danilo must set **Settings → Pages → Source: GitHub Actions** once. Tell him.

## README.md (English)

Explain what it is and the GeForce Now motivation, the live link `https://dpaess.github.io/LokisVault/` (confirm the exact URL after Pages is on), features per tab, privacy (inventory only in your browser, export to back up), data sources with credits (WFCD warframe-items, WFCD warframe-drop-data, warframe.market), how to run locally (`npm ci`, `npm run build:data`, `npm run fetch:prices`, `npm run serve`), why it is safe with DE's terms (no game interaction, public data, rate limited market API), known gaps (Amps and a few modular items, Prime Resurgence relics show as vaulted), MIT license, fan disclaimer.

## Suggested order of work

1. `npm ci` then `npm run build:data` to confirm the pipeline still works.
2. Test and fix `fetch-prices.mjs` against the real API (see above).
3. Write `public/app.js` tab by tab, test with `npm run serve` in a browser.
4. Add the workflow and README, commit, push, ask Danilo to enable Pages with GitHub Actions as source, watch the first run with `gh run watch`.
5. Ask Danilo to try the bulk mastery marking and the bulk paste, then iterate on his feedback.

Ideas for later (do not build unless asked): Baro Ki'Teer current inventory from the worldstate, Varzia Prime Resurgence rotation, radiant vs intact share calculator for squads.
