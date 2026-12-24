<!-- markdownlint-disable no-inline-html first-line-h1 -->

<p align="center"><a href="README.md">English</a> | 简体中文</p>

<h1 align="center"><img src="docs/assets/readme/banner.jpg" alt="KATANAview：多面板交易分析，一个工作区搞定。" width="100%"></h1>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0--only-17181b?labelColor=ecebe6" alt="许可证 AGPL-3.0-only"></a>
  <img src="https://img.shields.io/badge/status-developer%20preview-ff5a1f?labelColor=ecebe6" alt="状态：开发者预览">
  <img src="https://img.shields.io/badge/trading-PAPER%20%C2%B7%20LOCKED-ff5a1f?labelColor=ecebe6" alt="交易：模拟 · 已锁定">
  <img src="https://img.shields.io/badge/node-%E2%89%A5%2022.13-17181b?labelColor=ecebe6" alt="Node 22.13 及以上">
</p>

<p align="center"><a href="#why-katanaview">为什么</a> · <a href="#highlights">亮点</a> · <a href="#quickstart">快速开始</a> · <a href="#status">状态</a> · <a href="#docs">文档</a></p>

<p align="center"><img src="docs/assets/readme/hero.gif" alt="工作区录屏：图表、市场深度、智能磁带和热力图，数据来自内置模拟行情。" width="100%"></p>

**从源码运行**（Node.js 22.13+ 与 pnpm 11.20.0，在仓库目录里执行）：

```bash
pnpm install --frozen-lockfile
pnpm dev:all
```

<!--
下载按钮占位。仓库发布 Release 之前不显示。
启用方法：把 RELEASES_URL 换成 Releases 页面地址，并去掉本块外面的注释标记。
<p align="center">
  <a href="RELEASES_URL"><img src="docs/assets/readme/btn-windows.png" alt="下载 Windows 版" width="300"></a>
  <a href="RELEASES_URL"><img src="docs/assets/readme/btn-linux.png" alt="下载 Linux 版" width="300"></a>
  <a href="RELEASES_URL"><img src="docs/assets/readme/btn-web.png" alt="网页版" width="300"></a>
</p>
-->

## 为什么选 KATANAview

- **一个工作区，多个面板。** 图表、深度、磁带和热力图并排摆放，按品种联动，并能存成工作区。
- **无风险练习。** 回放历史行情，在虚拟账户上交易；全局交易锁让订单碰不到真实账户。
- **不造假数据。** 面板没有数据源就直说，不会画一张示例图。

## KATANAview 是什么，不是什么

KATANAview 是专业的市场分析软件。你经 API 连上自己的券商、交易所账户，在一个工作区里看行情与账户，分析成交量、订单流与流动性，自己做决定。你下的单经你自己的券商或交易所执行。

它不是券商、交易所或交易场所：不撮合订单，不代你交易，不持有资金。它不给投资建议，也不发交易信号；它给出的分析都带出处，每个决定都由你做。

<h2><a id="highlights"></a><img src="docs/assets/readme/plate-01-highlights.png" alt="亮点" width="100%"></h2>

<p align="center">
  <img src="docs/assets/readme/card-01-workspace.jpg" alt="联动工作区：图表、深度、磁带和热力图并排，按品种联动。" width="430">
    
  <img src="docs/assets/readme/card-02-chart.jpg" alt="带指标的图表：成交量分布、VWAP 带和初始平衡区间。" width="430">
  
  <img src="docs/assets/readme/card-03-orderflow.jpg" alt="订单流面板：市场深度、智能磁带和热力图，实时更新。" width="430">
  
  <img src="docs/assets/readme/card-04-replay.jpg" alt="回放交易：回放历史，在 100,000 USDT 的虚拟账户上交易。" width="430">
  
  <img src="docs/assets/readme/card-05-analysis.jpg" alt="分析组件：收益、波动与回撤一眼看清。" width="430">
</p>

<h2><a id="quickstart"></a><img src="docs/assets/readme/plate-02-quickstart.png" alt="快速开始" width="100%"></h2>

<p align="center"><img src="docs/assets/readme/strip-quickstart.jpg" alt="插画：一个小小的身影在长阶梯上向上走。" width="100%"></p>

1. 安装 Node.js 22.13 或更高版本，以及 pnpm 11.20.0。
2. 克隆仓库（仓库名是 KatanaConsole）并启动：

   ```bash
   git clone https://github.com/XartLab/KatanaConsole.git
   cd KatanaConsole
   pnpm install --frozen-lockfile
   pnpm dev:all
   ```

3. 打开 `http://localhost:5173`，再进 菜单 › 连接，接上模拟行情。

你会看到带图表的工作区，数据是模拟的。界面目前是中文。

<h2><a id="status"></a><img src="docs/assets/readme/plate-03-status.png" alt="状态" width="100%"></h2>

<p align="center"><img src="docs/assets/readme/strip-status.jpg" alt="插画：一个小小的身影站在巨大的封闭金库门前。" width="100%"></p>

- **今天能用**（在模拟行情上）：带指标和回放的图表、市场深度、智能磁带、热力图、回放交易、分析组件、保存工作区。
- **在做**：我们自己的行情后端（骨架已搭好），以及接 Agent 对话的分析组件。
- **还没有**：实盘账户与下单，账户、仓位、订单面板，A 股与量化面板。

## 文档

[索引](docs/index.md) · [上手](docs/user/getting-started.md) · [数据源](docs/user/binance-public-data.md) · [架构](docs/architecture/overview.md) · [环境与命令](docs/contributing/setup.md) · [Agent 接口](docs/user/agent-interface.md) · [路线](docs/roadmap.md)

## 贡献

一个 PR 只做一件事；先开 issue。见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 许可证

AGPL-3.0-only，另有一条署名附加条款：见 [LICENSE](LICENSE) 与 [NOTICE](NOTICE)。

<!-- markdownlint-enable no-inline-html -->
