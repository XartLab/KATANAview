# KatanaConsole

An OpenAlice-derived trading analysis workspace with live market data, configurable layouts, and charting.

KatanaConsole is the web frontend for KATANAview. It brings market connections, financial charts, panel settings, and saved workspaces into one application. It is built with React, Vite, TanStack Router / Store / Table, and Base UI.

> **Development status:** Charting and read-only Binance market data are implemented. Other panel types are placeholders. Trading accounts and order execution are not implemented.

## Features

- **Live market data:** Binance spot and USDⓈ-M perpetual futures through public APIs, without an account or API key.
- **Financial charts:** 13 chart styles, price and time scales, historical pagination, real-time updates, and technical indicators in the main chart or separate panes.
- **Configurable workspaces:** Split layouts, panel tabs, linked instruments, settings, templates, and workspace persistence.
- **Shared panel controls:** Settings, columns, toolbars, and empty states use a common panel contract.
- **Agent access:** A browser-side `window.katana` interface reads application state and dispatches panel actions through the same controller as the UI.

The application does not substitute sample market data when a connection is unavailable. Unconnected, unselected, and unimplemented states are shown explicitly.

Indicator availability depends on the data source. Order-flow features that require tick trades or Level 2 data are not implemented by the current OHLCV connection. A visible menu entry or setting does not mean its underlying feature is available.

## Getting started

### Prerequisites

- A supported Node.js LTS release, version 22.13 or later.
- pnpm 11.20.0, as pinned by the project.
- Network access to Binance public endpoints to use live market data.

### Run locally

```bash
git clone https://github.com/XartLab/KatanaConsole.git
cd KatanaConsole
pnpm install --frozen-lockfile
pnpm dev
```

Open the local address printed by Vite, normally `http://localhost:5173`.

To display market data:

1. Open **菜单 › 连接** and enable **币安公开行情**.
2. Open an instrument selector and choose an available spot or perpetual-futures instrument.
3. Use the chart settings to select a chart style, interval, and indicators.

This connection provides market data only. It cannot place orders.

## Architecture

| Module | Responsibility |
| --- | --- |
| Console application | Application shell, market connections, workspace state, panel composition, and user interaction. |
| `@katanaview/chart` | Financial chart rendering, scales, indicators, primitives, and the datafeed contract. |
| `@katanaview/market` | Instrument identities, exchange directories, search, interval aggregation, and market-data adapters. |
| Panel kit | Shared settings schemas, columns, toolbars, templates, and empty states. |
| UI layer | Shared controls, application styling, and generated design tokens. |
| Agent bridge | Application-state inspection and controller-backed panel actions. |

### Related chart repository

[KatanaViewChart](https://github.com/XartLab/KatanaViewChart) is the standalone chart library, extracted with its commit history.

Console currently consumes its **local workspace copy** of `@katanaview/chart`, not a published npm release or a GitHub-installed dependency. Creating the standalone repository does not change that dependency.

The market package uses the chart library's `Bar` and `Datafeed` types to implement data-source adapters. The chart library does not depend on Console or the market package.

## Development

Run these commands from the repository root:

| Command | Purpose |
| --- | --- |
| `pnpm dev` | Start the development server and synchronize design tokens. |
| `pnpm lint:structure` | Check file naming (ls-lint) and dependency direction between packages and layers (dependency-cruiser). |
| `pnpm test` | Run `lint:structure`, then the application, chart, and market unit tests. |
| `pnpm typecheck` | Check application and chart types. |
| `pnpm test:e2e` | Run the chart package's Playwright browser tests. |
| `pnpm build` | Synchronize design tokens, check application types, and build the web application. |

Before the first browser-test run, install Chromium:

```bash
pnpm --filter @katanaview/chart exec playwright install chromium
```

Screenshot baselines are generated and compared on Linux. On Windows or macOS, run nonvisual checks without comparing or creating screenshots:

```bash
pnpm --filter @katanaview/chart e2e --ignore-snapshots --update-snapshots=none
```

This skips screenshot assertions; it is not visual verification. Run `pnpm test:e2e` on Linux to compare the committed baselines. Only run `pnpm test:e2e:update` for an intentional visual change, then review every changed baseline before committing.

### Adding a panel

1. Define a `PanelSpec` with settings fields, optional columns and toolbar tools, and a body implementation.
2. Register its kind in the panel catalog and its implementation in the panel registry.
3. Send panel changes through `controller.panelAction`; reuse the shared settings, template, and toolbar behavior.

Do not connect a panel directly to a broker. Future order-execution features must use the Execution Gateway and the global trading lock.

### Agent interface

Examples of browser-side read operations:

```js
window.katana?.describe()
window.katana?.catalog('all')
window.katana?.schema('chart')
window.katana?.history()
```

`addPanel` and `exec` provide write operations. Panel mutations use the same controller path as user actions, and `exec` records its changes in the agent action log. Agent-generated recommendations require human acceptance before they are acted on.

## Documentation and support

- [Project decisions](docs/decisions.md): confirmed decisions and the development direction.
- [Chart specification](packages/chart/docs/SPEC.md): rendering, interaction, interfaces, tests, and the chart roadmap.
- [Contributor guidance](AGENTS.md): project constraints and delivery requirements.
- [Issues](https://github.com/XartLab/KatanaConsole/issues): bug reports and project questions.

The feature roadmap is documented separately. Planned multi-series charts, drawing tools, GPU order-flow rendering, and replay must not be treated as completed capabilities.

## License

The chart and market packages are licensed under **AGPL-3.0-only**, with additional attribution requirements under Section 7(b):

- Chart: [LICENSE](packages/chart/LICENSE) and [NOTICE](packages/chart/NOTICE).
- Market: [LICENSE](packages/market/LICENSE) and [NOTICE](packages/market/NOTICE).

The Console application does not currently declare a separate license. The package licenses should not be interpreted as a license for every file in this repository.
