# Third-party notices

KatanaConsole itself is licensed under AGPL-3.0-only (see [LICENSE](LICENSE) and [NOTICE](NOTICE)). This file lists the
third-party material that ships in this repository or in the built application, and the licenses it comes under.
It was compiled on 2026-10-17 from the files in this repository and from `pnpm licenses list --prod` (production
dependencies only); regenerate the dependency part when dependencies change.

All licenses below are permissive and can be combined with AGPL-3.0-only, with one exception: the koi pond under
`src/ui/koi-pond/vendor/` (see "Vendored third-party code"), whose upstream has no license file. (Apache-2.0 and the MIT, ISC, BSD and OFL
licenses are on the Free Software Foundation's list of free licenses. The list was not re-read from gnu.org when this
file was compiled, so treat the compatibility statement as the maintainers' reading, not legal advice.)

## Fonts in this repository

The font files in [`design/fonts/`](design/fonts) are licensed under the SIL Open Font License 1.1. The full license
text sits next to each font, as the license requires. The copyright lines name no Reserved Font Name.

| Font | Files | Copyright | License text |
| --- | --- | --- | --- |
| Barlow Condensed (SemiBold, Bold) | `barlow-semibold-full.woff2`, `barlow-bold-full.woff2` | Copyright 2017 The Barlow Project Authors (https://github.com/jpt/barlow) | [`barlow-OFL.txt`](design/fonts/barlow-OFL.txt) |
| DM Mono (Regular) | `dm-regular-full.woff2` | Copyright 2020 The DM Mono Project Authors (https://www.github.com/googlefonts/dm-mono) | [`dm-OFL.txt`](design/fonts/dm-OFL.txt) |
| Maple Mono NF CN (Medium, Latin subset) | `maple-medium-latin.woff2` | Copyright 2022 The Maple Mono Project Authors (https://github.com/subframe7536/maple-font) | [`maple-OFL.txt`](design/fonts/maple-OFL.txt) |

The files are converted to WOFF2 and subset. The Maple Mono subset has 1,427 glyphs and none of them is in the Unicode
private use area, so it carries none of the icon glyphs that Nerd Fonts patches add (and their separate licenses).

`design/tokens.json` also lists fonts that are **not** in this repository (Ark Pixel, Doto, further Maple Mono and DM Mono
weights). Add each one's OFL text next to the file when the file is added.

Two font families come in through npm and are bundled into the build, under the OFL 1.1 with the license text in the
package: `@fontsource-variable/inter` 5.3.0 (Copyright 2016 The Inter Project Authors, https://github.com/rsms/inter) and
`@fontsource/jetbrains-mono` 5.3.0 (Copyright 2020 The JetBrains Mono Project Authors,
https://github.com/JetBrains/JetBrainsMono).

## Icons and images

- **Application icons** come from `lucide-react` 1.52.0 (ISC, Copyright 2026 Lucide Icons and Contributors). Some Lucide
  icons derive from Feather and are under the MIT License, Copyright 2013-present Cole Bemis; both notices are in the
  package's `LICENSE`.
- **Coin, token and exchange logos** come from `@web3icons/common` and `@web3icons/react` (MIT). The logos depict
  trademarks of their owners (Binance, Coinbase, OKX, Bybit and others). They are used only to name the venue or asset in
  the interface, and the MIT license of the package does not grant any trademark rights. Venues without a logo in the
  package get a letter block.
- **`public/favicon.svg`** is drawn for this project (the K/ mark).
- There are no other image, audio or video files.

## Vendored third-party code

Vendored third-party material: a set of Claude Code skills (agent instructions in Markdown, not shipped in the
built application) in [`.claude/skills/`](.claude/skills/README.md):

| Skills | Source | Copyright | License text |
| --- | --- | --- | --- |
| `grilling`, `codebase-design`, `diagnosing-bugs`, `to-spec`, `to-tickets` | https://github.com/mattpocock/skills | Copyright (c) 2026 Matt Pocock | MIT, [`LICENSE-mattpocock-skills.txt`](.claude/skills/LICENSE-mattpocock-skills.txt) |
| `verification-before-completion`, `receiving-code-review` | https://github.com/obra/superpowers | Copyright (c) 2025 Jesse Vincent | MIT, [`LICENSE-superpowers.txt`](.claude/skills/LICENSE-superpowers.txt) |
| `arena`, `attack-the-premise`, `benchmark-checklist`, `blast-radius`, `build-the-lever`, `encode-lessons-in-structure`, `explain-the-number`, `fix-root-causes`, `how`, `interrogate`, `laziness-protocol`, `prove-it-works`, `redesign-from-first-principles`, `separate-before-serializing-shared-state`, `show-me-your-work`, `unslop`, `why` | https://github.com/cursor/plugins (`pstack/`, commit `ab69380`), adapted by [XartLab/Agentskills](https://github.com/XartLab/Agentskills) | Copyright (c) 2026 Lauren Tan | MIT, `LICENSE` in each skill directory (upstream path in its `SOURCE.json`) |

- **`factory/`, `.claude/agents/`, `.claude/skills/factory/`** hold the software factory (`issue-factory`) from
  [XartLab/Agentskills](https://github.com/XartLab/Agentskills) (`external/zazencodes/skills/issue-factory`), an adaptation
  of [zazencodes/zazencodes-season-3](https://github.com/zazencodes/zazencodes-season-3/tree/11def63dff45dc13e2e161118d76cde0f316ed4f/src/software-factory-claude-code-v2)
  (commit `11def63`), GNU General Public License v3.0, full text in [`factory/LICENSE`](factory/LICENSE). It is development
  tooling for agents (Python scripts, Markdown prompts, a local dashboard page) and is not part of the built application.
  Source files with a header carry `SPDX-License-Identifier: GPL-3.0-only`. GPL-3.0 code can be combined with
  AGPL-3.0-only code (section 13 of both licenses).
- **`packages/chart/src/studies/pine/vendor/`** holds the TradingView built-in indicators and candlestick patterns of
  [lightweight-charts-indicators](https://github.com/deepentropy/lightweight-charts-indicators) v0.10.0 (commit
  `6d6e7ec`), MIT License, Copyright (c) 2025 Odyssée. Each file keeps an `SPDX-License-Identifier: MIT` header and
  names its upstream path; the license text is in [`LICENSE`](packages/chart/src/studies/pine/vendor/LICENSE) in that
  directory, and what was changed is listed in its [README](packages/chart/src/studies/pine/vendor/README.md).
- **`src/ui/koi-pond/vendor/`** holds the character-art koi pond (fish simulation, renderer and engine) from the
  `src/app/components/koi-pond/` directory of the maintainer's fork
  [2233admin/portfolio](https://github.com/2233admin/portfolio) (branch `feat/gate-moods`, commit `3d8c838`), which is
  based on [Dao-Ho/Design-Portfolio](https://github.com/Dao-Ho/Design-Portfolio) by Dao Ho (the koi pond on daoho.dev;
  base commit `7fe372a`). **The upstream repository has no license file.** The maintainer decided on 2026-10-27 to use
  it with attribution; the author is reported by the maintainer to have approved the use, with no written record. This
  is not a license grant: the files carry `SPDX-License-Identifier: LicenseRef-KoiPond-Attribution` and the upstream
  path, and [`authorization.md`](src/ui/koi-pond/vendor/authorization.md) in that directory records the facts and the
  decision. Authorship credit and the link must stay. Until the author adds a license (or grants one in writing), this
  is the one item in this file that is not under a permissive license; remove the directory if the author asks. What
  was changed is listed in its [README](src/ui/koi-pond/vendor/README.md).
- **Drawing tools core** in [`packages/chart/src/drawings/`](packages/chart/src/drawings) is copied from
  [lightweight-charts-drawing](https://github.com/deepentropy/lightweight-charts-drawing) 0.6.2 (commit `0291d9c`,
  MIT License, Copyright (c) 2026 deepentropy): the drawing model, TradingView factory styles, hit tests, placement and
  drag rules, scenes and their canvas renderer. `packages/chart/src/primitives/drawings.ts` and `drawing-coords.ts` are
  adapted from its runtime. Each of these files names its source in its header (`SPDX-License-Identifier:
  AGPL-3.0-only AND MIT`), and the full MIT license text is in [`packages/chart/NOTICE`](packages/chart/NOTICE).
- **Drawing toolbar, edit bar, style popovers and colour panel** in [`src/panels/chart/`](src/panels/chart) come from
  [OpenTrader](https://github.com/deepentropy/opentrader) (commit `28b5ede`, 2026-10-22, MIT License, Copyright (c)
  2026 OpenTrader contributors), the host application of lightweight-charts-drawing, from `src/window/drawings/`:
  `toolbar-groups.ts` and `palette.ts` are copied (imports changed); the tool groups, sections and order of `drawings.ts` are taken from `src/data/drawing-toolbar.ts` (names translated, icons replaced); `SelectedToolbar.tsx`, `DrawingStylePopovers.tsx`,
  `ColorPanel.tsx`, `LineEndSelect.tsx` and `templates.ts` are rewritten from SolidJS to React on this project's own
  components and storage, and so are the inline text editor, the table cell editor and the image dialog
  (`DrawingTextEdit.tsx`, `DrawingTableEdit.tsx`, `DrawingImageDialog.tsx`, `drawing-images.ts`, `drawing-text.ts`). The drawing settings dialog is the same: `drawing-settings/kind-config.ts` is copied from `src/window/drawings/settings/` (imports changed), and `DrawingSettingsDialog.tsx` with the other files in `drawing-settings/` are rewritten from SolidJS to React.
  The drawing context menu, clipboard, icon and emoji picker and favorites bar come from the same place:
  `font-icons-catalog.ts` and `emoji-catalog.ts` are copied verbatim (header added); `DrawingContextMenu.tsx`,
  `FontIconPicker.tsx`, `FavoritesToolbar.tsx`, `clipboard.ts` and `favorite-tools.ts` are rewritten (as
  `drawing-context-menu.tsx`, `FontIconPicker.tsx`, `FavoritesToolbar.tsx` and `drawing-clipboard.ts` in
  `src/panels/chart/`, and the favorites position in `src/panels/kit/drawing-tools.ts`). Each file names its upstream
  path in its header (`SPDX-License-Identifier: AGPL-3.0-only AND
  MIT`). OpenTrader's CSS is not used. The full license text:

  ```text
  MIT License

  Copyright (c) 2026 OpenTrader contributors

  Permission is hereby granted, free of charge, to any person obtaining a copy
  of this software and associated documentation files (the "Software"), to deal
  in the Software without restriction, including without limitation the rights
  to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
  copies of the Software, and to permit persons to whom the Software is
  furnished to do so, subject to the following conditions:

  The above copyright notice and this permission notice shall be included in all
  copies or substantial portions of the Software.

  THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
  IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
  FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
  AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
  LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
  OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
  SOFTWARE.
  ```
- **A-share limit-up pools** in
  [`packages/service/src/exchanges/ashare/pools.ts`](packages/service/src/exchanges/ashare/pools.ts) adapt the Eastmoney
  endpoint paths, sort parameters and row field mapping of [stock-sdk](https://github.com/chengzuopeng/stock-sdk) 2.4.6
  (`src/providers/eastmoney/topicData.ts`, ISC License, Copyright (c) 2025 chengzuopeng). The file header
  (`SPDX-License-Identifier: AGPL-3.0-only AND ISC`) carries the full ISC notice. stock-sdk is not a dependency: its
  request layer turns upstream errors into empty tables, which our data contract does not allow.
- **A-share dragon-tiger board** in
  [`packages/service/src/exchanges/ashare/dragon-tiger.ts`](packages/service/src/exchanges/ashare/dragon-tiger.ts) adapts the
  Eastmoney datacenter-web report names, columns, filter and sort parameters, paging and row field mapping of
  [stock-sdk](https://github.com/chengzuopeng/stock-sdk) 2.4.6 (`src/providers/eastmoney/dragonTiger.ts` and
  `datacenter.ts`, ISC License, Copyright (c) 2025 chengzuopeng; read 2026-10-26). The file header
  (`SPDX-License-Identifier: AGPL-3.0-only AND ISC`) carries the full ISC notice. stock-sdk is not a dependency: it treats a
  response without `result` as an empty table, which our data contract does not allow. The split of the board into
  all / institution / hot-money-seat views and the separate flag for institutional seats follow
  [tick-stock-panel](https://github.com/shy3130/tick-stock-panel) `backend/app/services/dragon_tiger.py` (MIT License,
  Copyright (c) 2026 tick-stock-panel contributors; read 2026-10-26); no code or column names were taken from it, because
  it reads a different upstream.
- **A-share stock changes** in
  [`packages/service/src/exchanges/ashare/changes.ts`](packages/service/src/exchanges/ashare/changes.ts) adapt the
  Eastmoney change-type codes, request parameters, paging and row field mapping of
  [stock-sdk](https://github.com/chengzuopeng/stock-sdk) 2.4.6 (`src/providers/eastmoney/topicData.ts`
  `getStockChanges`, ISC License, Copyright (c) 2025 chengzuopeng; read 2026-10-26). The file header
  (`SPDX-License-Identifier: AGPL-3.0-only AND ISC`) carries the full ISC notice. stock-sdk is not a dependency, for the
  same reason as above.
- **A-share sector boards** in
  [`packages/service/src/exchanges/ashare/boards.ts`](packages/service/src/exchanges/ashare/boards.ts) adapt the Eastmoney
  board-list query parameters, field list, row field mapping and paging of
  [stock-sdk](https://github.com/chengzuopeng/stock-sdk) 2.4.6 (`src/providers/eastmoney/boardCommon.ts` `fetchBoardList`
  and `utils.ts` `fetchPaginatedData`, ISC License, Copyright (c) 2025 chengzuopeng; read 2026-10-26). The file header
  (`SPDX-License-Identifier: AGPL-3.0-only AND ISC`) carries the full ISC notice. stock-sdk is not a dependency, for the
  same reason as above.
- **Sentiment score** in [`packages/market/src/emotion-score.ts`](packages/market/src/emotion-score.ts) is ported to
  TypeScript from [tick-stock-panel](https://github.com/shy3130/tick-stock-panel) `backend/app/services/emotion_score.py`
  (MIT License, Copyright (c) 2026 tick-stock-panel contributors; read 2026-10-23): dimensions, terms, ranges, weights,
  level thresholds and rounding. The file header (`SPDX-License-Identifier: AGPL-3.0-only AND MIT`) carries the full MIT
  notice.

- **Nasdaq economic calendar** in
  [`packages/service/src/exchanges/nasdaq/calendar.ts`](packages/service/src/exchanges/nasdaq/calendar.ts) is ported to
  TypeScript from [OpenBB](https://github.com/OpenBB-finance/OpenBB) (Apache License 2.0, Copyright (c) 2021-2026
  OpenBB Inc.; read 2026-10-26 on the `develop` branch, commit `7df7d0c`):
  `openbb_platform/providers/nasdaq/openbb_nasdaq/models/economic_calendar.py` (one request per day, the row fields,
  the handling of `&nbsp;` and of rows without a time) and `openbb_platform/providers/nasdaq/openbb_nasdaq/utils/helpers.py`
  (request headers, the `rCode` check). The file header (`SPDX-License-Identifier: AGPL-3.0-only AND Apache-2.0`) names
  the upstream paths and states the changes; the license text is in
  [`LICENSE-openbb.txt`](packages/service/src/exchanges/nasdaq/LICENSE-openbb.txt) next to it. OpenBB ships no NOTICE
  file. OpenBB is not a dependency.

There is no other vendored third-party source. The repository does not contain the TradingView Charting Library or its
licensed vendor bundle. TradingView, ATAS and OpenMarket were used as references for behavior and layout; the
repository rule is to read and measure them and not to copy code or assets. Code ported from open-source projects under
a license compatible with AGPL-3.0 is allowed and is listed in this section, with its source and license, when it is added.

## npm dependencies

Production dependencies of the application and the packages (`pnpm licenses list --prod`, 2026-10-22):

| License | Count | Packages other than MIT |
| --- | ---: | --- |
| MIT | 167 | |
| BSD-3-Clause | 8 | `diff`, `lit`, `lit-element`, `lit-html`, `@lit/context`, `@lit/reactive-element`, `@lit-labs/ssr-dom-shim`, `secure-json-parse` |
| ISC | 6 | `d3-hierarchy`, `d3-path`, `d3-shape`, `idb`, `lucide-react`, `zod-to-json-schema` |
| Apache-2.0 | 11 | `@a2ui/react`, `@a2ui/web_core`, `@a2ui/markdown-it`, `react-aria-components`, `react-aria`, `react-stately`, `@internationalized/date`, `@internationalized/number`, `@internationalized/string`, `@react-types/shared`, `@swc/helpers` |
| OFL-1.1 | 2 | `@fontsource-variable/inter`, `@fontsource/jetbrains-mono` |
| 0BSD | 1 | `tslib` |
| BSD-2-Clause | 1 | `entities` |
| MPL-2.0 OR Apache-2.0 | 1 | `dompurify` (dual-licensed; either license may be chosen) |
| Python-2.0 | 1 | `argparse` |
| Unlicense | 1 | `isbot` |

The chart package depends on `three` (MIT, Copyright 2010-2026 three.js authors) `@ixjb94/indicators` (MIT,
Copyright 2022 IX JB) and `oakscriptjs` (MIT, Copyright (c) 2025-2026 Odyssée; the runtime of the vendored indicators), all
named in [`packages/chart/NOTICE`](packages/chart/NOTICE). The chat panel is drawn with
`@assistant-ui/react` (MIT, Copyright 2026 AgentbaseAI Inc.), which brings most of the extra MIT packages (Radix UI,
zustand and others). The date and time inputs use `react-aria-components` and `@internationalized/date` (Apache-2.0,
Copyright Adobe), which bring `react-aria`, `react-stately`, `@react-types/shared`, the other `@internationalized` packages and `@swc/helpers`.

The analysis components draw charts and run data transforms with `vega` 6.4.0, `vega-lite` 6.5.0 and `vega-interpreter` 2.3.2
(BSD-3-Clause, Copyright (c) 2015-2026 University of Washington Interactive Data Lab and Vega contributors), which bring the
other `vega-*` packages (BSD-3-Clause) and the `d3-*` packages (ISC, `d3-ease` BSD-3-Clause). They load only when an analysis panel
is opened. Expressions are evaluated by `vega-interpreter`, not by `eval`.

The web edition's program is a Node.js single executable: it carries the Node.js runtime (MIT, with the licenses of
the libraries Node.js bundles), whose license text ships next to it as `LICENSE.node.txt`, and the local service's
dependencies, among them `sirv` (MIT) for serving the interface.

The definition diff view (`DefinitionDiff`) computes its line differences with `diff` (jsdiff) 9.0.0 (BSD-3-Clause, Copyright (c)
2009-2015 Kevin Decker; https://github.com/kpdecker/jsdiff), used as a library from npm, not copied.

The built application bundles these dependencies, so a distributed build has to carry their copyright and license
notices. Generating that file at build time is not done yet.
