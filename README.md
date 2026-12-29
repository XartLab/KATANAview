<!-- markdownlint-disable no-inline-html first-line-h1 -->

<p align="center">English | <a href="README.zh-CN.md">简体中文</a></p>

<h1 align="center"><img src="docs/assets/readme/banner.jpg" alt="KATANAview: multi-panel trading analysis, in one workspace." width="100%"></h1>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0--only-17181b?labelColor=ecebe6" alt="License AGPL-3.0-only"></a>
  <img src="https://img.shields.io/badge/status-developer%20preview-ff5a1f?labelColor=ecebe6" alt="Status: developer preview">
  <img src="https://img.shields.io/badge/trading-PAPER%20%C2%B7%20LOCKED-ff5a1f?labelColor=ecebe6" alt="Trading: PAPER · LOCKED">
  <img src="https://img.shields.io/badge/node-%E2%89%A5%2022.13-17181b?labelColor=ecebe6" alt="Node 22.13 or later">
</p>

<p align="center"><a href="#why-katanaview">Why</a> · <a href="#highlights">Highlights</a> · <a href="#quickstart">Quick start</a> · <a href="#status">Status</a> · <a href="#docs">Docs</a></p>

<p align="center"><img src="docs/assets/readme/hero.gif" alt="Screen recording of the workspace: chart, depth of market, smart tape and heatmap on the built-in simulated market." width="100%"></p>

**Run it from source** (Node.js 22.13+ and pnpm 11.20.0, inside the repository folder):

```bash
pnpm install --frozen-lockfile
pnpm dev:all
```

<!--
DOWNLOAD SLOT. Not shown until the repository publishes releases.
To enable: replace RELEASES_URL with the releases page and remove the comment markers around this block.
<p align="center">
  <a href="RELEASES_URL"><img src="docs/assets/readme/btn-windows.png" alt="Download for Windows" width="300"></a>
  <a href="RELEASES_URL"><img src="docs/assets/readme/btn-linux.png" alt="Download for Linux" width="300"></a>
  <a href="RELEASES_URL"><img src="docs/assets/readme/btn-web.png" alt="Web build" width="300"></a>
</p>
-->

## Why KATANAview

- **One workspace, many panels.** Charts, depth, tape and heatmap sit side by side, linked by instrument and saved as workspaces.
- **Practice without risk.** Replay history and trade it on a virtual account; a global trade lock keeps orders off real ones.
- **No fake data.** A panel without a feed says so. It never draws a sample chart.

## What KATANAview is, and is not

KATANAview is professional market-analysis software. You connect your own broker and exchange accounts through their APIs, see your market data and accounts in one workspace, and analyse volume, order flow and liquidity to make your own decisions. Orders you place go through your own broker or exchange.

It is not a broker, an exchange or a trading venue: it does not match orders, trade on your behalf, or hold funds. It does not give investment advice or trading signals; any analysis it shows comes with its sources, and every decision is yours.

<h2><a id="highlights"></a><img src="docs/assets/readme/plate-01-highlights.png" alt="Highlights" width="100%"></h2>

<p align="center">
  <img src="docs/assets/readme/card-01-workspace.jpg" alt="Linked workspaces: chart, depth, tape and heatmap side by side, linked by instrument." width="430">
  <img src="docs/assets/readme/card-02-chart.jpg" alt="Charts with studies: volume profile, VWAP bands and the initial-balance range on the chart." width="430">
  <img src="docs/assets/readme/card-03-orderflow.jpg" alt="Order-flow panels: depth of market, smart tape and heatmap, live." width="430">
  <img src="docs/assets/readme/card-04-replay.jpg" alt="Replay trading: replay history and trade it on a virtual 100,000 USDT account." width="430">
  <img src="docs/assets/readme/card-05-analysis.jpg" alt="Analysis components: returns, volatility and drawdown at a glance." width="430">
</p>

<h2><a id="quickstart"></a><img src="docs/assets/readme/plate-02-quickstart.png" alt="Quick start" width="100%"></h2>

<p align="center"><img src="docs/assets/readme/strip-quickstart.jpg" alt="Illustration: a tiny figure climbing a long stairway." width="100%"></p>

1. Install Node.js 22.13 or later and pnpm 11.20.0.
2. Clone the repository (named KatanaConsole) and start the app:

   ```bash
   git clone https://github.com/XartLab/KatanaConsole.git
   cd KatanaConsole
   pnpm install --frozen-lockfile
   pnpm dev:all
   ```

3. Open `http://localhost:5173`, then Menu › Connections and connect the simulated market.

You should see the workspace with a chart on simulated data. The interface is currently in Chinese.

<h2><a id="status"></a><img src="docs/assets/readme/plate-03-status.png" alt="Status" width="100%"></h2>

<p align="center"><img src="docs/assets/readme/strip-status.jpg" alt="Illustration: a tiny figure in front of a colossal sealed vault door." width="100%"></p>

- **Works today** (on the simulated market): charts with studies and replay, depth of market, smart tape, heatmap, replay trading, analysis components, saved workspaces.
- **In progress:** our own market backend (the skeleton is in place) and analysis components with agent chat.
- **Not yet:** live accounts and order entry, account, position and order panels, A-share and quant panels.

## Docs

Written in Chinese: [index](docs/index.md) · [getting started](docs/user/getting-started.md) · [data sources](docs/user/binance-public-data.md) · [architecture](docs/architecture/overview.md) · [setup and commands](docs/contributing/setup.md) · [agent interface](docs/user/agent-interface.md) · [roadmap](docs/roadmap.md)

## Contributing

One pull request does one thing; open an issue first. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

AGPL-3.0-only with an additional attribution term: see [LICENSE](LICENSE) and [NOTICE](NOTICE).

<sub>Banner and illustrations are generated with GPT image generation; the character Kurumi is the KATANA mascot. Screenshots and the recording come from the running application on the simulated market.</sub>

<!-- markdownlint-enable no-inline-html -->
