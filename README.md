# <img src="public/favicon.svg" alt="" width="44" valign="middle"> Loki's Vault

A Warframe planner for players who cannot run overlays. Track the relics and prime parts you own, plan the prime sets you want, tick off mastery, and decide which spare parts to sell for platinum or trade to Baro Ki'Teer for ducats.

**Live site: https://dpaess.github.io/LokisVault/**

## Why

I play Warframe through GeForce Now. The game runs in the cloud, so tools like AlecaFrame, WFInfo or WFIT cannot see my inventory. Loki's Vault is the low-tech answer: you type in what you own, paste a list or drop in screenshots, and the site does the planning with public game data and market prices.

## Getting started

The site opens on **Home** the first time, with these steps ticked off as you fill them in. Everything is entered once, and screenshots of the game's own screens do most of the typing (see [Adding items from screenshots](#adding-items-from-screenshots)).

1. **Relics.** Screenshot the Void Relics screen, one image per era tab, and drop the images in **Data**. Check the review table and click **Add checked to vault**. You can also type relics in the Relics tab (`Neo H4`, `2 Neo H4 Radiant`).
2. **Prime parts.** Screenshot Inventory → Prime Parts the same way, or add parts by hand in **Prime parts**.
3. **Wishlist.** Add the prime sets you want. Each missing part now shows which of your relics drop it, which relics you can farm today, or a market price when it is vaulted.
4. **Resources.** Screenshot Inventory → Resources. Only resources your wishlist needs are kept, and **Missions** uses the shortfall to rank where to farm.
5. **Mastery.** Screenshot Profile → Equipment (every MAX RANK tile is marked), or use the bulk buttons in **Mastery** for a quick first fill.
6. **Mods.** In **Data**, pick **Mods** under Add a list and paste your collection one mod per line (`Serration R10`, `Vitality x3`). Spare copies then show up in the **Market** tab.
7. **Arcanes.** In **Data**, pick **Arcanes** and paste yours one per line (`Arcane Energize R5`, `Molt Augmented x7`). Builds take the copies their ranks need.
8. **Builds.** Start a build for a frame or weapon to see the Forma, Endo, arcanes and mods still missing.
9. **Backup.** Your vault lives only in this browser. Export a JSON backup in **Data**, or turn on sync to keep it in a secret Gist on your own GitHub account.

After that, each session is quick: **Missions** tells you where to farm, **Relics** which relics to crack, **Market** what to sell, trade to Baro, dissolve or farm for plat, and **Builds** what to rank next. Update what changed when you finish playing, and use **Mark as built** in the Wishlist when you craft a set so its parts are used up.

## Features

* **Home**: the setup steps above, ticked from your vault, with the next one highlighted, and what to check every session.
* **Relics**: your relics by refinement (intact, exceptional, flawless, radiant), their rewards with drop chance, price and ducats, parts you still need highlighted, and the expected value of one opening. Relics are tagged as dropping now or vaulted, and can be filtered by type (Lith, Meso, Neo, Axi, Requiem).
* **Prime parts**: the parts you own, how many your wishlist needs, and which sets you can build right now.
* **Wishlist**: prime sets you want. Each missing part shows which of your relics drop it, which relics you can farm today, or a warframe.market link when every source is vaulted, and the best way to get it: buy the part, buy relics or farm relics, all compared in plat (your time counts at what your best farm earns per hour, opening a relic at 5 minutes, enough relics for the certainty you pick, and relics you already own count first). Mark a set as built to use up its parts and resources. Search, filter (category, ready or missing parts, vaulted, missing parts in my relics) and sort (closest to done, fewest missing, set price).
* **Builds**: plan a build for a frame or weapon (here, or on Overframe with the link kept on the build) and track what is left to finish it. The build is laid out like the game's upgrade screen: capacity and stats on the left, aura or stance and exilus over the eight slots, arcanes on the right, and your mod collection in a strip underneath. Mods show as game sized cards in the game's own frames (bronze, silver, gold, primed, Galvanized, Amalgam, Peculiar), either full (with the mod's text at its rank) or compact, and the drain and polarity symbol turn green or red as the slot's polarity matches or not. Click a slot to edit it, drag a mod to move or swap it, and drag one from the strip onto a slot (or click it) to put it in. The Forma the plan needs is worked out from the polarities the item comes with, capacity shows whether the build fits (drain by polarity, aura or stance bonus, Reactor or Catalyst), and approximate stats compare the build with the base item: ability Strength, Duration, Efficiency and Range for frames, damage per type, crit, status, multishot and damage per second for weapons (conditional effects such as Galvanized stacks can be switched on). Your mod collection is shared by every build, so Endo and credits are counted once per mod, at the highest rank any build wants. Arcane copies (21 for rank 5), Archon shards and the Reactor or Catalyst are tracked per build. A "Still to find" list shows where each missing mod and arcane drops. **Market tab** also lists the mods you could sell (spare copies, and mods no build uses) by their warframe.market price, with a verdict: sell, or dissolve for Endo when it fetches less than a plat threshold you choose.
* **Mods**: your whole mod collection as cards with ranks and spare copies, shared by every build, and the mods your builds still need. Paste your whole mod list in **Data** (`Serration R10`, `Vitality x3`) to fill it quickly.
* **Arcanes**: your arcane collection counted in copies (21 make a rank 5), shared by every build, with what your builds still need. Paste a list to fill it quickly.
* **Resources**: the resources you own against what your wishlist costs, part recipes included, and how much you are short of each.
* **Missions**: star chart nodes ranked by the resources you are short of, the relics that drop missing wishlist parts, or both. Missions are counted on Steel Path (+100% resource drops) plus any Dark Sector bonus, since you can play every star chart node on Steel Path. The Void Fissures open right now are ranked in the same table, next to the normal version of each node, adding the best relic of yours to crack there. A filter shows only fissures (or only Steel Path ones, or Void Storms) and a button refreshes the rotation.
* **Mastery**: every masterable item with mastered or not, remaining mastery points, filters and bulk marking for a quick first fill.
* **Market**: every spare part with its market price, ducat value and a verdict based on a ducats per plat threshold you choose, plus spare sets worth more sold whole, your spare mods with a sell or dissolve for Endo verdict, and your spare arcane copies with a sell or dissolve verdict and a hint when fusing a max rank one pays more. Prices refresh once a day, and the repository owner can also press **Refresh prices** at any time, which runs the GitHub Action (about 12 minutes) with a GitHub token kept only in that browser, since warframe.market does not accept requests straight from a browser. A **Farm for plat** section ranks where to farm by plat per hour (each reward's price times its chance, over an estimated time per reward) plus points for what else the place gives you (wishlist relics, mods your builds need, resources you are short of, a fissure crack), and says what to aim for at each place. Mods and arcanes sold for standing are listed apart.
* **Data**: every bulk input in one place. A summary of your vault, **Add a list** for relics and prime parts, mods, arcanes or mastered items (`3x Lith G1`, `Serration R10`, `Arcane Energize R5`, `Loki Prime`...), relics, prime parts, resources and mastery from screenshots (see below), a JSON backup to download or restore, optional sync between devices through a secret Gist on your own GitHub account, and Start over tucked away at the bottom.

## Adding items from screenshots

Typing hundreds of items is slow, so the Data tab can read them from screenshots you take in game. With GeForce Now, the overlay screenshot or your system's screenshot key both work. Choose, drop or paste one or many screenshots, check the list it finds, then click **Add checked to vault**. Text recognition runs in your browser with Tesseract.js and your images are never uploaded.

Four screens work today:

**Inventory → Prime Parts.** Names and the ✓ count in each tile's corner are read. A tile without a number counts as one.

![Prime Parts inventory screen](docs/screenshots/prime-parts.jpg)

**Void Relics.** The relic name, the `x22` style count and the refinement (`[Radiant]`) are read. The "Possible Rewards" panel on the right is ignored, those are not items you own, and so are greyed out relics (the ones with an eye icon instead of a count), which the screen lists although you do not have them. Take screenshots per era tab.

![Void Relics screen](docs/screenshots/void-relics.jpg)

**Inventory → Resources.** The resources your prime sets use are read with their full stack count (`714,853`), and the screenshot's number replaces what you had, since the screen shows the whole stack. Other resources on the screen are skipped.

**Profile → Equipment.** Every tile showing **MAX RANK** is marked as mastered. Tiles still levelling (`RANK 28`) and greyed out items are skipped, and nothing is ever unmarked.

![Profile Equipment screen used for mastery](docs/screenshots/equipment-mastery.jpg)

In the review table, rows marked **check** are the ones where the reading passes disagreed: on ten real relic screens every misread (such as S3 read as B3) was among them, so look at those first. Items already in your vault show what you have, and the default adds the new count on top. Tick **Replace** (or "Replace all") to set the vault to the screenshot's number instead, which is what you want when re-scanning a screen.

Tips: scroll and keep taking screenshots, overlap is fine because an item seen twice counts once. Each screenshot is read in four passes, so allow a few seconds per image. Always glance over the review table, recognition is good but not perfect.

<sub>Screenshots of Warframe © Digital Extremes Ltd., cropped to the item grid and used non-commercially under the [Warframe Content Policy](https://www.warframe.com/contentpolicy).</sub>

## Privacy

Your inventory is stored in your browser (`localStorage`). Nothing is sent anywhere unless you turn on sync.

**Optional sync.** In Data → Sync between devices you can paste a GitHub token that only has the `gist` permission. The site then keeps your vault in a secret Gist on your own account (`lokisvault.json`) and talks only to `api.github.com`. The newest copy wins, and the copy it replaced stays restorable in that browser. The token is stored only in that browser and is never part of an exported backup. Secret Gists are unlisted, not encrypted, so anyone with the exact link could read your inventory. Screenshots you import are read on your device by [Tesseract.js](https://github.com/naptha/tesseract.js) and never uploaded (only the engine and its English model are downloaded from jsDelivr the first time). Use **Data → Export JSON** to keep a backup or move to another device.

## Is this safe with DE's terms?

Yes. The site never touches the game: no memory reading, no screen capture, no automation. Mod, arcane and item pictures are loaded in your browser straight from DE's own [Public Export](https://content.warframe.com/PublicExport/index_en.txt.lzma), as DE's [Content Policy](https://www.warframe.com/contentpolicy) allows for free, non-commercial fan creations. They are never copied into this repository, with a few small exceptions DE's export does not include: the eight polarity symbols (`public/img/polarity/`), the mod card frame pieces (`public/img/frames/`), the four arcane bases (`public/img/arcanes/`), the six Tauforged Archon shard icons (`public/img/shards/`) and the planet pictures for Missions (`public/img/planets/`), all from the Warframe Wiki and credited to Digital Extremes. The site uses no Warframe or Digital Extremes logos. The screenshot import only reads image files you saved and chose yourself, after the fact, the same way you would type the names by hand. It uses public community data, and market prices are fetched once a day by a GitHub Action that stays under warframe.market's rate limit.

## Data sources

* [WFCD/warframe-items](https://github.com/WFCD/warframe-items) (`@wfcd/items`): masterable items, prime sets, components and ducats, and for Builds the mods, arcanes, slot polarities, base stats and drop sources.
* [DE's Public Export](https://content.warframe.com/PublicExport/index_en.txt.lzma): the recipes behind what each prime set costs, and the in game images shown in Builds, Wishlist and Resources (loaded from DE's server, not stored here).
* [The Warframe Wiki](https://wiki.warframe.com/): resources per planet and Dark Sector bonuses, kept by hand in `scripts/build-farm.mjs`, and the polarity symbols, mod card frames, arcane bases, the six Tauforged Archon shard icons and the planet pictures (© Digital Extremes).
* The public world state for live Void Fissures: DE's own feed when browsers are allowed to read it, otherwise [WFCD's API](https://api.warframestat.us/) with node names from [WFCD/warframe-worldstate-data](https://github.com/WFCD/warframe-worldstate-data).
* [WFCD/warframe-drop-data](https://github.com/WFCD/warframe-drop-data): relic reward tables and current mission drops, from DE's official drop tables.
* [Tesseract.js](https://github.com/naptha/tesseract.js): in browser text recognition for the screenshot import.
* [warframe.market](https://warframe.market) API: live sell and buy orders. A price is the lowest sell order from a player who is in game, refreshed once a day.

Thanks to the Warframe Community Developers and the warframe.market team.

## Run locally

Requires Node 18 or newer.

```sh
npm ci
npm run build:data     # writes public/data/items.json
npm run build:farm     # writes public/data/farm.json, needs python3
npm run build:mods     # writes public/data/mods.json
npm run fetch:prices   # writes public/data/prices.json, takes about 10 minutes
npm run serve          # http://localhost:8080
```

`npm run fetch:prices -- --limit 20` fetches only the first 20 items, handy for testing.

The GitHub Action in `.github/workflows/update-and-deploy.yml` rebuilds the data every day, commits it when it changed, and deploys `public/` to GitHub Pages.

## Known gaps

* The Missions ranking is per reward, not per hour, because nothing publishes how long missions take. Drop rates per planet are not published either, so planet drops only count how many resources you need drop there.
* Amps, some MOA and Hound parts, Plexus, intrinsics and the star chart are not counted for mastery.
* Relics only available through Prime Resurgence (Varzia) are not in mission drop tables, so they show as vaulted.
* Builds cover Warframes, primaries, secondaries and melee. Stats are approximate: they use the base values in the game data and only the mod effects written as plain stats, without arcanes, Archon shards, Helminth or set bonuses, and the ability numbers themselves are not in the data. Companions, archwings and necramechs are not there yet, and Rivens are left out because each one is unique.
* Prices refresh once a day, so they lag the live market a little.

## License

[MIT](LICENSE). Fan made and not affiliated with or endorsed by Digital Extremes. Warframe and all related names are trademarks of Digital Extremes Ltd.
