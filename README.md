<!-- markdownlint-disable no-inline-html first-line-h1 -->

<div align="center">

# KatanaConsole

  <p><strong>A trading workstation for the web: the frontend of KATANAview, an OpenAlice-derived project.</strong><br>
  Live market data · linked panels and saved workspaces · <a href="https://github.com/XartLab/KatanaViewChart">KatanaViewChart</a> charts · an agent interface on the same controller as the UI</p>

  <p>
    <a href="#quick-start">Quick start</a> ·
    <a href="#whats-in-the-box">What's in the box</a> ·
    <a href="packages/chart/docs/index.md">Chart docs</a> ·
    <a href="docs/decisions.md">Decisions</a> ·
    <a href="AGENTS.md">Agent guide</a> ·
    <a href="#license">License</a>
  </p>

</div>

<!-- markdownlint-enable no-inline-html -->

KatanaConsole puts market connections, charts, panel settings and saved workspaces into
one application. Panels share a common contract for settings, columns, toolbars,
templates and empty states, and every change to a panel goes through one controller,
whether it comes from the UI or from an agent. It is built with React, Vite, TanStack
Router / Store / Table and Base UI.

The application never substitutes sample data: without a connection, a panel says it is
not connected, not selected or not built yet.

> **Status:** charting works against a simulated market in development builds. Production
> market data will come from our own backend, which is not connected yet. Other panel types
> are placeholders. There are no trading accounts and no order execution; when they come,
> every order will go through a single Execution Gateway and the global trading lock.

## What's in the box

- **The application** (`src/`): the shell, workspaces with split layouts and panel tabs,
  linked instruments, settings, templates and persistence.
- **`@katanaview/chart`** (`packages/chart/`): the chart engine, also published on its
  own as [KatanaViewChart](https://github.com/XartLab/KatanaViewChart) with its history.
- **`@katanaview/market`** (`packages/market/`): instrument identities, exchange
  directories, symbol search, interval buckets and the simulated market used in development
  and tests.
- **`@katanaview/alerts`** (`packages/alerts/`): the pure core of price alerts (alert
  records, decoding, edit validation and trigger judging). No Node, no DOM, no browser
  storage, so the browser and the local service can load the same code.
- **`@katanaview/ledger`** (`packages/ledger/`): the pure core of the trade ledger
  (records, decimal arithmetic, action validation, derived positions and journal
  statistics). No DOM, no IndexedDB, no React.
- **`@katanaview/execution`** (`packages/execution/`): the pure core of the Execution
  Gateway (order entry, the global trade lock, risk limits, the replay venue). It depends
  only on the ledger package and uses no Node or DOM APIs.

Dependencies run one way: application → market → chart, and the market package only uses
the chart's types. The alerts, ledger and execution packages sit beside that chain
(execution → ledger). Inside the application the layers are, from the bottom up:

| Layer | What it holds |
| --- | --- |
| `styles/` | Design tokens, motion curves and the application stylesheets |
| `ui/` | Component-card controls, dialogs, status LEDs, asset and venue icons, one component per file |
| `connections/` | Data sources and the instrument directory |
| `panels/` | The panel catalog and registry, the shared panel kit (`kit/`) and each panel |
| `workspace/` | Workspace model, layout tree, store and the canvas that hosts panels |
| `agent/` | The `window.katana` bridge |
| `shell/` | Top bar, menus, dialogs, symbol search |

Each layer only depends on the ones below it, and panels talk to their host only through
the `PanelHost` interface and `ctx.dispatch`. These rules are checked on every test run.

## Quick start

You need Node.js 22.13 or later and pnpm 11.20.0 (pinned by the project). No network
access to a market is needed.

```bash
git clone https://github.com/XartLab/KatanaConsole.git
cd KatanaConsole
pnpm install --frozen-lockfile
pnpm dev:all
```

`pnpm dev:all` starts the UI and the local service (with its simulated market) together.
Open the address it prints, normally `http://localhost:5173`. Then:

1. Open **菜单 › 连接** and connect **模拟行情** (it is listed once the local service is up).
2. Open an instrument selector and pick one of the `SIM` instruments.
3. Choose a chart style, interval and indicators in the chart settings.

## Market data

All market data reaches the front end through the local service and the chart's single
`Datafeed` interface; the front end has no built-in data source. With no service
connected, panels show their empty states.

Development and tests use the local service's deterministic simulated market (started by
`pnpm dev:all`, or `pnpm dev:service` next to `pnpm dev`). It is clearly labelled as
simulated, ticks live, covers every interval from one second to one year with bars that
agree across intervals, and splits volume into buys and sells so Delta and CVD have
something to read. From the same price path it also produces tick trades, including the
occasional large one, and a full-depth order book with long-standing walls. It lives in
the service's dev entry only; neither the front-end bundle nor a production build
contains it. The panels that show trades and order books (DOM,
Tape, heatmap) are not built yet. A menu entry or setting being visible does not mean the
feature behind it is available; unbuilt panels say so.

## Agent interface

The browser-side `window.katana` interface reads application state and dispatches panel
actions through the same controller as the UI. Connect first; every call goes through the
handle you get back, and each Agent has its own permissions (a new one can only read):

```js
const k = window.katana.connect({ kind: 'script', name: 'my-bot' })
k.describe()
k.catalog('all')
k.schema('chart')
k.history()
```

`addPanel` and `exec` write. `exec` records its changes in the agent action log. Agent
output is a suggestion with provenance; it takes effect only after a person accepts it.

## Extending: adding a panel

1. Define a `PanelSpec`: settings fields, optional columns and toolbar tools, and a body.
2. Register its kind in the panel catalog and its implementation in the panel registry.
3. Send every change through `controller.panelAction`, and reuse the shared settings,
   template and toolbar behaviour.

Never connect a panel directly to a broker.

## AI coding assistants

[AGENTS.md](AGENTS.md) is the guide for AI coding assistants such as Claude Code and Codex:
what the product does and refuses to do, the naming and layering rules, and the gate a
change has to pass.

## Documentation

- [Decisions](docs/decisions.md): confirmed decisions and the direction of the project.
- [Chart documentation](packages/chart/docs/index.md): user guides, architecture (layers, boundaries,
  rendering, motion and interaction rules, decision records) and contributing guides for the chart engine.
- [Issues](https://github.com/XartLab/KatanaConsole/issues): bug reports and questions.

## Development

| Command | Purpose |
| --- | --- |
| `pnpm dev` | Synchronize design tokens and start the development server. |
| `pnpm lint:structure` | Check file naming (ls-lint) and the dependency direction between packages and layers (dependency-cruiser). |
| `pnpm lint:docs` | Check that every relative link and heading anchor in the Markdown docs resolves. |
| `pnpm test` | Run `lint:structure` and `lint:docs`, then the application, chart and market unit tests. |
| `pnpm typecheck` | Check application and chart types. |
| `pnpm typecheck:tsrs` | Run the same type check with tsrs (a Rust implementation); a non-blocking shadow check in CI. Builds exist only for Linux and Apple silicon macOS, not Windows or Intel Macs. |
| `pnpm test:e2e` | Run the Playwright browser tests: the chart's, and the panel screenshots. |
| `pnpm build` | Synchronize design tokens, check types and build the application. |

Component files are named after the component they export (`ChartBody.tsx`); every other
file and directory is kebab-case (`settings-model.ts`).

Install Chromium once before the first browser-test run:

```bash
pnpm --filter @katanaview/chart exec playwright install chromium
```

Screenshot baselines are generated and compared inside the official Playwright image
(`mcr.microsoft.com/playwright:v1.56.1-noble`), the same environment CI uses, because font rasterization differs between
machines. Elsewhere, run the non-visual checks with
`pnpm --filter @katanaview/chart e2e --ignore-snapshots --update-snapshots=none`.
After an intentional visual change, run the **Update screenshots** workflow, review every new
baseline on the `ci/update-screenshots` branch, and merge it with the change.

## License

KatanaConsole is licensed under **AGPL-3.0-only** (see [LICENSE](LICENSE)), with an additional attribution
requirement under Section 7(b) (see [NOTICE](NOTICE)):

- Keep the copyright and attribution notices, in the source files and in [NOTICE](NOTICE).
- The About or Legal Notices section of a product built on it must state:
  **"Based on KATANAview (an OpenAlice derivative project)."**
- No watermark on charts or other user interface is required.

If you run a modified version for users over a network, AGPL Section 13 also requires you to offer those users the
source of your version.

The chart and market packages carry the same license and their own copies of [LICENSE](packages/chart/LICENSE) and
[NOTICE](packages/chart/NOTICE) ([market](packages/market/LICENSE)). Every source file starts with an
`SPDX-License-Identifier: AGPL-3.0-only` line, and `pnpm lint:license` fails when one is missing. Fonts, icons and
third-party dependencies, and the licenses they come under, are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
This is not a distribution of the TradingView Charting Library or its licensed vendor bundle.
