# 第三方许可与版权声明

KatanaConsole 本身采用 AGPL-3.0-only 许可证（见 [LICENSE](LICENSE) 和 [NOTICE](NOTICE)）；组件库 `@katana-ui/react` 与 `@katana-ui/tokens` 在独立仓库 XartLab/KatanaUI（MIT），本仓库按 git 提交号依赖它们，它收录的第三方材料见文末「组件框架」一节。本文汇总随本仓库或构建应用分发的第三方材料及其适用许可证。本文于 2026-10-17 根据仓库文件和 `pnpm licenses list --prod`（仅生产依赖）整理；依赖变更时应重新生成依赖部分。

下列许可证均为宽松许可证，可与 AGPL-3.0-only 组合使用；唯一例外是 `src/ui/koi-pond/vendor/`（见“收录的第三方代码”），其上游没有许可证文件。Apache-2.0、MIT、ISC、BSD 和 OFL 许可证均列于自由软件基金会的自由许可证清单。本文编制时未重新查阅 gnu.org 上的清单，故上述兼容性说明仅代表维护者的理解，不构成法律意见。

## 仓库内字体

[`design/fonts/`](design/fonts) 中的字体文件采用 SIL Open Font License 1.1 许可证；按许可证要求，完整许可证文本与各字体文件放在一起。版权声明未指定保留字体名称。


| 字体 | 文件 | 版权信息 | 许可证文本 |
| --- | --- | --- | --- |
| Barlow Condensed (SemiBold, Bold) | `barlow-semibold-full.woff2`, `barlow-bold-full.woff2` | Copyright 2017 The Barlow Project Authors (https://github.com/jpt/barlow) | [`barlow-OFL.txt`](design/fonts/barlow-OFL.txt) |
| DM Mono (Regular) | `dm-regular-full.woff2` | Copyright 2020 The DM Mono Project Authors (https://www.github.com/googlefonts/dm-mono) | [`dm-OFL.txt`](design/fonts/dm-OFL.txt) |
| Maple Mono NF CN (Medium, Latin subset) | `maple-medium-latin.woff2` | Copyright 2022 The Maple Mono Project Authors (https://github.com/subframe7536/maple-font) | [`maple-OFL.txt`](design/fonts/maple-OFL.txt) |

字体文件已转换为 WOFF2 格式并制作子集。Maple Mono 子集含 1,427 个字形，且没有任何字形位于 Unicode 私用区，因此不包含 Nerd Fonts 补丁添加的图标字形及其单独许可证。

`@katana-ui/tokens` 的 `tokens.json` 还列出了当前仓库未收录的字体（Ark Pixel、Doto，以及 Maple Mono 和 DM Mono 的其他字重）。新增字体文件时，应将对应的 OFL 许可证文本一并放置。

另有两个字体系列通过 npm 引入并打包进应用，采用 OFL 1.1 许可证，许可证文本随包提供：`@fontsource-variable/inter` 5.3.0（Copyright 2016 The Inter Project Authors，https://github.com/rsms/inter）和 `@fontsource/jetbrains-mono` 5.3.0（Copyright 2020 The JetBrains Mono Project Authors，https://github.com/JetBrains/JetBrainsMono）。

## 借用的做法与库

- BIT 证券连接采用 [Longbridge OpenAPI Node.js SDK](https://github.com/longbridge/openapi) 5.2.2（MIT OR Apache-2.0）。
- 推送渠道的邮件（SMTP，#3089）由本机服务用 [Nodemailer](https://github.com/nodemailer/nodemailer) 11.1.0 发送（MIT-0，Copyright (c) 2011-2023 Andris Reinman；MIT-0 不要求保留声明，这里照列）。服务的测试用同一作者的 `smtp-server` 3.23.1（MIT-0）起本机假收件端、`mailparser` 3.15.9（MIT）拆收到的信，两个都只是开发依赖，不随应用分发。

- 看板的网格（[`src/panels/analysis/BoardBody.tsx`](src/panels/analysis/BoardBody.tsx)）用 `react-grid-layout` 2.3.0（MIT，Copyright (c) 2016 Samuel Reed）做拖动与改大小。
- 接法照 zadescoxp/order-flow-screener 的 `components/GridWorkspace.tsx` 与 `lib/layout/gridPanels.ts`（https://github.com/zadescoxp/order-flow-screener ，Apache-2.0，2026-11-12 读）：
  量容器宽高、行高按一屏的行数分匀、只在编辑时开拖动与改大小、往上靠拢、一屏 24 行、最小行高 16px。代码是照着重写的，没有整段照搬；文件头写了出处。
  版权行本次没有打开它的 LICENSE 核对署名，待核对。

- 期权计算包（[`packages/options`](packages/options)）的模型选法照 OpenAlgo 的 `services/option_greeks_service.py`（https://github.com/marketcalls/openalgo ，AGPL-3.0，提交 `31a37b7`，2026-11-27 读）：
  Black-76，各到期日用合成期货作远期；做市商 Gamma 敞口沿用它 `services/gex_service.py`「看涨减看跌」的符号约定。公式按教科书式用 TypeScript 重写，没有收录它的代码；文件头写了出处。
  版权行本次没有打开它的 LICENSE 核对署名，待核对。

## 图标与图像

- **应用图标**来自 `lucide-react` 1.52.0（ISC，Copyright 2026 Lucide Icons and Contributors）。部分 Lucide 图标衍生自 Feather，采用 MIT 许可证，Copyright 2013-present Cole Bemis；两项声明均见该包的 `LICENSE`。
- **币种、代币和交易所标志**来自 `@web3icons/common` 与 `@web3icons/react`（MIT）。这些标志展示其所有者（Binance、Coinbase、OKX、Bybit 等）的商标；仅用于在界面中标识场所或资产，软件包的 MIT 许可证不授予任何商标权。软件包不含标志的场所使用字母方块。
- **券商与数据软件标志**（`src/shell/connections/brand/`，2026-12-30 取自各家官网）：QMT 取自 thinktrader.net，通达信取自 tdx.com.cn，Alpaca 取自 alpaca.markets（底色按连接窗调过），BIT 取自 securities.bit.com（裁过边）。标志属各自所有者的商标，没有取得授权许可，仅用于在连接窗里标识是哪一家，不表示合作或背书。
- **通知渠道标志**：飞书（Lark）、Slack 的标取自 `homarr-labs/dashboard-icons` 的 `svg/lark.svg`、`svg/slack.svg`（仓库 Apache-2.0）；钉钉的鸟、企业微信的标取自 Ant Design Icons（`@iconify-json/ant-design` 1.2.9 里的 `dingtalk-circle-filled`、`wechat-work-filled`，MIT）；Discord、Telegram 图形取自 `simple-icons` 16.41.0（CC0-1.0）。标志属各自所有者的商标，仅用于在界面中标识通知渠道，各项许可都不授予商标权（`src/ui/ChannelMark.tsx`）。
- **`public/favicon.svg`** 为本项目绘制的 K/ 标志。
- 本仓库没有其他图像、音频或视频文件。

## 收录的第三方代码

- 设计用的[账户组件白板](design/account-board/index.html)使用 [XartLab/design-pipeline 的画布与批注](https://github.com/XartLab/design-pipeline/tree/d33252382a63f89a8ec61914e4a435d2d5d9cc9a/skill/vendor/ibelick-skills/upstream/skills/extract-taste/canvas)。`canvas.js` 与 `annotate.js` 仅在原文件前补充 MIT 许可证标识，Copyright (c) 2026 Julien Thibeaut，[MIT](design/account-board/LICENSE)。只供本地设计预览。
- 白板的交易流程原例（`design/account-board/gallery/`，调整包导入并导出示例配置）、账户面板的组件组合、演示数据和中文标签来自 [KatanaUI 0.8.0 的账户示例](https://github.com/XartLab/KatanaUI/tree/0a7c496320d7f3825c9ec6474a6b4d33807aa7ec/packages/react/gallery)，包括 `patterns/position-monitoring.tsx`、`patterns/order-to-confirmation.tsx` 与 `usage/` 下的账户、仓位、委托、行情、回放和回撤等示例。Copyright (c) 2026 Curry，[MIT](design/account-board/LICENSE-katanaui)。

本仓库收录的第三方材料包括 [`.claude/skills/`](.claude/skills/README.md) 中的一组 Claude Code 技能（以 Markdown 编写的代理指令，不随构建应用分发）：

| 技能 | 来源 | 版权信息 | 许可证文本 |
| --- | --- | --- | --- |
| `grilling`, `codebase-design`, `diagnosing-bugs`, `to-spec`, `to-tickets` | https://github.com/mattpocock/skills | Copyright (c) 2026 Matt Pocock | MIT, [`LICENSE-mattpocock-skills.txt`](.claude/skills/LICENSE-mattpocock-skills.txt) |
| `verification-before-completion`, `receiving-code-review` | https://github.com/obra/superpowers | Copyright (c) 2025 Jesse Vincent | MIT, [`LICENSE-superpowers.txt`](.claude/skills/LICENSE-superpowers.txt) |
| `wording`, `controls` | https://github.com/thecuvii/skills | Copyright (c) 2026 cuvii | MIT, [`LICENSE-cuvii-skills.txt`](.claude/skills/LICENSE-cuvii-skills.txt) |
| `arena`, `attack-the-premise`, `benchmark-checklist`, `blast-radius`, `build-the-lever`, `encode-lessons-in-structure`, `explain-the-number`, `fix-root-causes`, `how`, `interrogate`, `laziness-protocol`, `prove-it-works`, `redesign-from-first-principles`, `separate-before-serializing-shared-state`, `show-me-your-work`, `unslop`, `why` | https://github.com/cursor/plugins (`pstack/`, commit `ab69380`), adapted by [XartLab/Agentskills](https://github.com/XartLab/Agentskills) | Copyright (c) 2026 Lauren Tan | MIT, `LICENSE` in each skill directory (upstream path in its `SOURCE.json`) |

- **`factory/`、`.claude/agents/`、`.claude/skills/factory/`** 包含来自 [XartLab/Agentskills](https://github.com/XartLab/Agentskills) 的软件工厂 `issue-factory`（`external/zazencodes/skills/issue-factory`），其改编自 [zazencodes/zazencodes-season-3](https://github.com/zazencodes/zazencodes-season-3/tree/11def63dff45dc13e2e161118d76cde0f316ed4f/src/software-factory-claude-code-v2)（commit `11def63`）。该代码采用 GNU GPL v3.0，完整文本见 [`factory/LICENSE`](factory/LICENSE)。它是代理开发工具（Python 脚本、Markdown 提示词、本地仪表板页面），不属于构建应用。带有文件头的源文件标注 `SPDX-License-Identifier: GPL-3.0-only`。GPL-3.0 可与 AGPL-3.0-only 组合使用（两项许可证第 13 节）。
- **`packages/chart/src/studies/pine/vendor/`** 收录 [lightweight-charts-indicators](https://github.com/deepentropy/lightweight-charts-indicators) v0.30.0（commit `33efa6f`）中的 TradingView 内置指标与蜡烛形态，采用 MIT 许可证，Copyright (c) 2025 Odyssée。各文件保留 `SPDX-License-Identifier: MIT` 头部及上游路径；该目录中的 [`LICENSE`](packages/chart/src/studies/pine/vendor/LICENSE) 为许可证全文，[README](packages/chart/src/studies/pine/vendor/README.md) 记录改动。
- **`packages/chart/src/studies/pine/vendor/community/`** 收录同一仓库、同一 commit 的 10 个社区指标（TradingView 公开 Pine 脚本的移植），各按原脚本的 Mozilla Public License 2.0：Pivot Trendlines with Breaks（© HoanGhetti），Support Resistance - Dynamic、Breakout Finder、Pivot Points High Low Multi Time Frame、Double Zig Zag with HHLL（© LonesomeTheBlue），Market Structure（© Leviathan / LeviathanCapital，摆动点生成参考 @BacktestRookies），Order Block Finder（© wugamlo），RSI Swing Indicator（© BalintDavid），Trendline Breakouts With Targets、Breakout Boxes（© ChartPrime）。原脚本署名与许可声明留在各文件头，全文见该目录的 [`LICENSE`](packages/chart/src/studies/pine/vendor/community/LICENSE)。MPL-2.0 第 3.3 条允许与 AGPL-3.0 合并分发。
- **`packages/pine-wasm/`** 收录 [degenview/degenview](https://github.com/degenview/degenview)（commit `7e9e0de`，2026-11-19）的 Pine Script v6 引擎（`src/pine/`，不含它的社区脚本语料）、自带的 20 个 Pine 指标脚本、时段统计、编辑器的符号解析，与它们用到的几个数据模型文件，源码原样在 `packages/pine-wasm/upstream/src/`，编成的 `wasm/pine.wasm` 一并提交。许可证 `GPL-3.0-only`，全文见 [`packages/pine-wasm/LICENSE`](packages/pine-wasm/LICENSE)；这个包整个按 GPL-3.0-only 分发（GPL-3.0 第 13 条允许与本仓库的 AGPL-3.0 部分合并使用）。本地改动只有一处（`pine/debug/expression.rs` 的一个常量，32 位 wasm 上溢出），列在 [`packages/pine-wasm/README.md`](packages/pine-wasm/README.md)。
- **`src/ui/koi-pond/vendor/`** 收录锦鲤池字符画（鱼群模拟、渲染器与引擎），来源是维护者分支 `feat/gate-moods`、commit `3d8c838` 的 [2233admin/portfolio](https://github.com/2233admin/portfolio) 仓库 `src/app/components/koi-pond/`；该仓库基于 Dao Ho 的 [Dao-Ho/Design-Portfolio](https://github.com/Dao-Ho/Design-Portfolio)（daoho.dev 上的锦鲤池；基准 commit `7fe372a`）。**上游仓库没有许可证文件。** 维护者于 2026-10-27 决定在注明出处的条件下使用；据维护者称作者已同意，但没有书面记录。这不构成许可证授权。文件标注 `SPDX-License-Identifier: LicenseRef-KoiPond-Attribution` 和上游路径；同目录 [`authorization.md`](src/ui/koi-pond/vendor/authorization.md) 记录事实与决定。必须保留作者署名和链接。作者新增许可证或书面授权前，这是本文唯一不受宽松许可证约束的项目；作者提出要求时应移除该目录。改动记录见其 [README](src/ui/koi-pond/vendor/README.md)。
- **研究白板**（[`src/panels/whiteboard/`](src/panels/whiteboard)）使用 [Excalidraw](https://github.com/excalidraw/excalidraw)（`@excalidraw/excalidraw` 0.18.1，MIT，Copyright (c) 2020 Excalidraw）与 [`@excalidraw/mermaid-to-excalidraw`](https://github.com/excalidraw/mermaid-to-excalidraw) 2.2.2（MIT，Copyright (c) 2023 Excalidraw），均为 npm 依赖，不改源码；LICENSE 全文 2026-11-15 读自两个仓库 master 分支。接法照其官方 React 用法（文档 2026-11-15 读），文件头写明。`public/excalidraw/fonts/` 是随 `@excalidraw/excalidraw` 0.18.1 发布的字体文件（除 Xiaolai）的原样复制：Excalifont（SIL OFL 1.1）、Virgil、Cascadia Code（OFL 1.1）、Assistant（OFL 1.1）、Nunito（OFL 1.1）、Lilita One（OFL 1.1）、ComicShanns、Liberation Sans（OFL 1.1）；各字体的许可证与版权行待核对（包内没带字体许可证文件，没逐个读上游），Excalidraw 仓库自身对这些字体的说明见其 `packages/excalidraw/fonts/`。
- **收益表现的时间加权收益**（[`packages/ledger/src/portfolio/performance.ts`](packages/ledger/src/portfolio/performance.ts)，#1191）的算法照 [Wealthfolio](https://github.com/afadil/wealthfolio)（commit `7e99c7e`，AGPL-3.0）`crates/portfolio-engine/src/measure.rs` 的 `time_weighted_returns`：相邻两个估值点一段、各段收益连乘，链开始以前的非正数净值跳过，开始以后碰到算不了的一段整个区间不给数。由 Rust 改写成 TypeScript，没有复制源码；每段的公式按本项目 #640「实现决定」第 4 条（出入金落在子区间末尾），年化、缺口的口径按 #1191，与上游不同之处写在文件头。2026-11-16 读取。AGPL-3.0 与本仓库的 AGPL-3.0-only 兼容。
- **深度曲线**（[`src/panels/depth-chart/`](src/panels/depth-chart)）的算法与版式照 [zadescoxp/order-flow-screener](https://github.com/zadescoxp/order-flow-screener)（commit `3b895b7`，Apache-2.0）`components/DepthOfMarket.tsx` 与 `lib/chartUtils.ts`：累计挂单量、以中间价为中心的对称窗口、±10 / ±25 bp 档位读数、刻度步长。画布、样式与文案按本项目的做法重写，没有复制其源码；文件头写明出处，2026-11-12 读取。版权行待核对：上游 LICENSE 末尾的版权行没有填写，也未核对上游有无 NOTICE 文件。Apache-2.0 可与 AGPL-3.0-only 组合使用。
- **绘图工具核心**位于 [`packages/chart/src/drawings/`](packages/chart/src/drawings)，复制自 [lightweight-charts-drawing](https://github.com/deepentropy/lightweight-charts-drawing) 0.6.2（commit `0291d9c`，MIT，Copyright (c) 2026 deepentropy），包含绘图模型、TradingView 工厂样式、命中测试、放置与拖动规则、场景及其 Canvas 渲染器。`packages/chart/src/primitives/drawings.ts` 和 `drawing-coords.ts` 改编自其运行时。相关文件头部标注来源和 `SPDX-License-Identifier: AGPL-3.0-only AND MIT`；完整 MIT 许可证文本见 [`packages/chart/NOTICE`](packages/chart/NOTICE)。
- **绘图工具栏、编辑栏、样式弹层与颜色面板**位于 [`src/panels/chart/`](src/panels/chart)，改编自 [OpenTrader](https://github.com/deepentropy/opentrader)（commit `28b5ede`，2026-10-22，MIT，Copyright (c) 2026 OpenTrader contributors）。OpenTrader 是 lightweight-charts-drawing 的宿主应用；相关代码来自其 `src/window/drawings/`。`toolbar-groups.ts` 和 `palette.ts` 为复制后调整导入；工具分组、小节及 `drawings.ts` 顺序取自上游 `src/data/drawing-toolbar.ts`（名称已翻译，图标已替换）。以下文件从 SolidJS 改写为本项目的 React 组件与存储：`SelectedToolbar.tsx`、`DrawingStylePopovers.tsx`、`ColorPanel.tsx`、`LineEndSelect.tsx`、`templates.ts`，以及内联文字编辑器、表格单元格编辑器与图片对话框（`DrawingTextEdit.tsx`、`DrawingTableEdit.tsx`、`DrawingImageDialog.tsx`、`drawing-images.ts`、`drawing-text.ts`）。绘图设置对话框同理：`drawing-settings/kind-config.ts` 复制自上游 `src/window/drawings/settings/`（导入已调整），`DrawingSettingsDialog.tsx` 与 `drawing-settings/` 下其余文件由 SolidJS 改写为 React。绘图上下文菜单、剪贴板、图标与表情选择器、收藏栏来自同一处：`font-icons-catalog.ts` 与 `emoji-catalog.ts` 为原样复制（补了文件头）；`DrawingContextMenu.tsx`、`FontIconPicker.tsx`、`FavoritesToolbar.tsx`、`clipboard.ts` 与 `favorite-tools.ts` 被改写（在本仓库 `src/panels/chart/` 中分别名为 `drawing-context-menu.tsx`、`FontIconPicker.tsx`、`FavoritesToolbar.tsx`、`drawing-clipboard.ts`，收藏栏位置在 `src/panels/kit/drawing/drawing-tools.ts`）。各文件头部写明上游路径与 `SPDX-License-Identifier: AGPL-3.0-only AND MIT`。未使用 OpenTrader CSS。完整 MIT 许可证文本如下：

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

- **扩展包装载层**（[`packages/service/src/packs/`](packages/service/src/packs)，[决策记录 0052](docs/architecture/adr/0052-extension-packs-format-and-loader.md)）：
  `install-spec.ts` 搬自 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的 `packages/boot/plugin-manager/src/install-spec.ts`（commit `39163dd30f703a79079e2d2446545cff3c453738`，2026-11-15 读，MIT，Copyright (c) 2026 DeepSeek），只留安装写法的解析并改成中文报错；
  安装、卸载、profile、补丁文件、`--dump` 的做法照该仓库的 plugin-manager 与 app-boot，代码为自写。
  前端 [`src/connections/service/pack-install-input.ts`](src/connections/service/pack-install-input.ts) 搬自同仓库的 `packages/client/ui-plugin-manager/src/client/sanitize-install-input.ts`（同一 commit，2026-11-15 读，MIT），英文注释译成中文并加本地路径识别；「设置 › 扩展」页的列表到详情、装前确认权限的交互照该仓库的插件管理界面，代码为自写、外观用我们自己的组件。
  生命周期用 npm 包 `cordis` 4.0.0-rc.12（[cordiverse/cordis](https://github.com/cordiverse/cordis)，MIT，Copyright (c) 2021-present Shigma）及其依赖 `cosmokit`（MIT）与 `@standard-schema/spec`（MIT），经 npm 引入、未收录源码。
  两处 MIT 许可证文本同下：

  ```text
  MIT License

  Copyright (c) 2026 DeepSeek (DeepSeek Harness); Copyright (c) 2021-present Shigma (Cordis)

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

- **A 股涨停池**：[`packages/service/src/exchanges/ashare/pools.ts`](packages/service/src/exchanges/ashare/pools.ts) 参考 [stock-sdk](https://github.com/chengzuopeng/stock-sdk) 2.4.6 的 Eastmoney 接口路径、排序参数和行字段映射（上游文件 `src/providers/eastmoney/topicData.ts`；ISC，Copyright (c) 2025 chengzuopeng）。本文件头部（`SPDX-License-Identifier: AGPL-3.0-only AND ISC`）包含完整 ISC 声明。项目未依赖 stock-sdk：其请求层会将上游错误转换为空表，不符合本项目的数据契约。
- **A 股龙虎榜**：[`packages/service/src/exchanges/ashare/dragon-tiger.ts`](packages/service/src/exchanges/ashare/dragon-tiger.ts) 参考 [stock-sdk](https://github.com/chengzuopeng/stock-sdk) 2.4.6 的 Eastmoney datacenter-web 报表名称、列、筛选与排序参数、分页和行字段映射（上游文件 `src/providers/eastmoney/dragonTiger.ts`、`datacenter.ts`；ISC，Copyright (c) 2025 chengzuopeng；2026-10-26 查阅）。文件头部含完整 ISC 声明。项目未依赖 stock-sdk：它会把缺少 `result` 的响应当作空表，不符合本项目数据契约。龙虎榜拆分为全部、机构、游资席位视图，以及机构席位单独标记的做法参考 [tick-stock-panel](https://github.com/shy3130/tick-stock-panel) 的 `backend/app/services/dragon_tiger.py`（MIT，Copyright (c) 2026 tick-stock-panel contributors；2026-10-26 查阅）；未采用其代码或列名，因为它读取的是另一数据源。
- **A 股异动**：[`packages/service/src/exchanges/ashare/changes.ts`](packages/service/src/exchanges/ashare/changes.ts) 参考 [stock-sdk](https://github.com/chengzuopeng/stock-sdk) 2.4.6 的 Eastmoney 异动类型代码、请求参数、分页和行字段映射（上游 `src/providers/eastmoney/topicData.ts` 的 `getStockChanges`；ISC，Copyright (c) 2025 chengzuopeng；2026-10-26 查阅）。文件头部含完整 ISC 声明。项目未依赖 stock-sdk，原因同上。
- **关键价位**：[`packages/chart/src/studies/key-levels.ts`](packages/chart/src/studies/key-levels.ts) 将 [tick-stock-panel](https://github.com/shy3130/tick-stock-panel) 的 `backend/app/indicators/levels.py`（成交密集区、枢轴点、前高前低、布林带、三条 Keltner、ATR 波动带、缺口、斐波那契、整数关口，以及相近价位合并）移植为 TypeScript；价位组开关、同价合并与标签稀疏的做法参考其 `frontend/src/components/stock-analysis/analysis-chart-model.ts`，点位提醒的交互参考 `PriceAlertDialog.tsx`（MIT，Copyright (c) 2026 tick-stock-panel contributors；2026-12-01 查阅，提交 a8d1ae5）。文件头部（`SPDX-License-Identifier: AGPL-3.0-only AND MIT`）包含完整 MIT 声明；金样例是用它的 Python 在同一组日 K 上跑出的期望值。与上游不同：日 K 没有换手率时成交密集区不衰减，ATR、布林由日 K 现算，取整的位数可调，价位多带稳定 id。
- **A 股数据源能力路由**：[`packages/service/src/exchanges/ashare/routing.ts`](packages/service/src/exchanges/ashare/routing.ts)、[`router.ts`](packages/service/src/exchanges/ashare/router.ts) 参考 [tick-stock-panel](https://github.com/shy3130/tick-stock-panel) 的 `backend/app/data_providers/capabilities.py`（能力注册表、候选 / 未就绪 / 生效源 / usable 的矩阵、`capability_gate` 的「日K ← 源名」标签；MIT，Copyright (c) 2026 tick-stock-panel contributors；2026-11-06 查阅）。只参考结构与行为，代码是 TypeScript 自己写的，没有采用其代码；与它不同，选定的源取不到时不回退默认源。
- **由日线推算涨停统计**：[`packages/service/src/exchanges/ashare/day-bars-calc.ts`](packages/service/src/exchanges/ashare/day-bars-calc.ts) 的 `limitStates`、`limitStatsAt` 参考 [tick-stock-panel](https://github.com/shy3130/tick-stock-panel) 的做法：不依赖上游涨停池的历史，由本机存的全市场日线按涨跌停规则判涨停、炸板与连板（上游文件 `backend/app/price_limits.py`、`backend/app/indicators/pipeline.py` 的 `limit_up_price`、`consecutive_limit_ups`，以及 `backend/app/services/market_overview_builder.py` 的封板率算法；MIT，Copyright (c) 2026 tick-stock-panel contributors；2026-11-30 查阅，提交 d3322e5）。只参考做法与口径（收盘 ≥ 涨停价减半分钱的容差），涨跌幅规则与取整用本项目的 `rulesFor` / `limitPrices`，代码是 TypeScript 自己写的，没有采用其代码。
- **A 股盘后增强表与盘后管道**：[`packages/market/src/cn-close-enrich.ts`](packages/market/src/cn-close-enrich.ts) 的指标列与公式（均线、EMA、MACD、布林、KDJ、ATR、量比、动量、波动率、RSI）照 [tick-stock-panel](https://github.com/shy3130/tick-stock-panel) 的 `backend/app/indicators/pipeline.py` `compute_indicators` 的口径；本机服务 `packages/service/src/close-pipeline/` 的阶段、单飞与运行记录参考其 `backend/app/jobs/daily_pipeline.py`（`run_now`、`start_scheduler`、`_run_tracked`）与 `backend/app/services/pipeline_jobs.py`（MIT，Copyright (c) 2026 tick-stock-panel contributors；2026-12-22 查阅，提交 `2fcd397`）。只参考做法与口径，代码是 TypeScript 自己写的，没有采用其代码；金样例 `cn-close-enrich.golden.json` 是用它的 `compute_indicators` 原函数在固定日线上跑出的期望值。与上游不同：复权用交易所昨收逐日换算（不用除权因子），量比只按盘后口径算，管道按 A 股交易日历与数据就绪触发。
- **导入与备份**：[`src/workspace/backup/`](src/workspace/backup) 参考 [tick-stock-panel](https://github.com/shy3130/tick-stock-panel) 的 `backend/app/services/config_backup.py`（按类别打包、清单带格式与版本、敏感类别默认不导出、读包的条目与解压上限）与 `backend/app/services/import_center.py`（先识别、再预览、确认后写入），交互流程看了 `frontend/src/pages/settings/Backup.tsx`、`ImportCenter.tsx`（MIT，Copyright (c) 2026 tick-stock-panel contributors；2026-12-07 查阅，提交 `ef7a9c9`）。只参考做法与口径，代码是 TypeScript 按本项目的分层自己写的，没有采用其代码；读包上限（清单 64 KiB、解压总量 64 MiB）取自 `config_backup.py` 的 `MAX_MANIFEST_BYTES`、`MAX_TOTAL_BYTES`。备份包的 ZIP 读写用 `fflate` 0.8.4（MIT，Copyright (c) 2026 Arjun Barrett），本机服务早已依赖同一版本。
- **数据源配置批量导出导入**：[`src/connections/sources/custom-source-transfer.ts`](src/connections/sources/custom-source-transfer.ts) 与 [`src/shell/connections/SourcesImport.tsx`](src/shell/connections/SourcesImport.tsx) 参考 [tick-stock-panel](https://github.com/shy3130/tick-stock-panel) 的 `backend/app/services/ext_config_transfer.py`（凭据字段名判定、去掉 URL 里的凭据参数与用户名密码、没有鉴权时改成按查询参数带、导入只新建、读包上限 4 MiB / 1 MiB）与 `frontend/src/components/ext-data/ExtConfigTransfer.tsx`（预览、改标识）（MIT，Copyright (c) 2026 tick-stock-panel contributors；2026-12-23 查阅，提交 `2fcd397`）。只参考做法与口径，代码是 TypeScript 按本项目的分层自己写的，没有采用其代码。
- **封板盘口**：[`packages/data-engine/src/ashare/seal.rs`](packages/data-engine/src/ashare/seal.rs) 照 [tick-stock-panel](https://github.com/shy3130/tick-stock-panel) 的 `backend/app/services/depth_service.py`（`_seal_locked`）与 `backend/app/api/screener.py` 的 `sealed_status` 的口径用 Rust 重写（MIT，Copyright (c) 2026 tick-stock-panel contributors；2026-12-07 查阅，提交 `ef7a9c9`）。只照口径，代码按本项目的结构写；比它严的几处见 `docs/user/ashare-metrics.md`。
- **情绪分数**：[`packages/market/src/emotion-score.ts`](packages/market/src/emotion-score.ts) 将 [tick-stock-panel](https://github.com/shy3130/tick-stock-panel) 的 `backend/app/services/emotion_score.py` 移植为 TypeScript，移植内容包括维度、术语、范围、权重、等级阈值和舍入方式（MIT，Copyright (c) 2026 tick-stock-panel contributors；2026-10-23 查阅）。文件头部（`SPDX-License-Identifier: AGPL-3.0-only AND MIT`）包含完整 MIT 声明。
- **市场环境与情绪周期**：[`packages/market/src/cn-regime.ts`](packages/market/src/cn-regime.ts) 将 [tick-stock-panel](https://github.com/shy3130/tick-stock-panel) 的 `backend/app/services/regime_builder.py`（5 档综合分、4 个子维度、权重与档位阈值）与 `backend/app/services/market_phase.py`（6 阶段情绪周期的阈值、EMA 平滑、2 日确认与弱档否决）移植为 TypeScript（MIT，Copyright (c) 2026 tick-stock-panel contributors；2026-12-04 查阅，提交 3f6e9a6）。文件头部（`SPDX-License-Identifier: AGPL-3.0-only AND MIT`）包含完整 MIT 声明；`cn-regime.vectors.json` 是用其原 Python 代码生成的金样例。
- **情绪分数的指标**：[`packages/market/src/cn-pools-derived.ts`](packages/market/src/cn-pools-derived.ts) 的 `cnMarketMetrics` 将 [tick-stock-panel](https://github.com/shy3130/tick-stock-panel) 的 `backend/app/services/market_overview_builder.py`（`build_overview` 里由全市场行情算上涨占比、平均与中位涨跌、强涨强跌占比、平均量比、放量占比、指数平均涨跌、主线涨幅与覆盖率的部分）移植为 TypeScript（MIT，Copyright (c) 2026 tick-stock-panel contributors；2026-11-11 查阅 commit `487eab5`）。数据口径有三处不同（量比、主线、指数），写在该文件的注释里。文件头部（`SPDX-License-Identifier: AGPL-3.0-only AND MIT`）包含完整 MIT 声明。
- **情绪周期阶段与梯队指标**：[`packages/market/src/cn-regime.ts`](packages/market/src/cn-regime.ts) 将 [tick-stock-panel](https://github.com/shy3130/tick-stock-panel) 的 `docs/market-phase.md` 与 `backend/app/services/market_phase.py`（六阶段判定规则、阈值、EMA 平滑、两日确认、弱档否决、梯队五项指标与历史分位）移植为 TypeScript（MIT，Copyright (c) 2026 tick-stock-panel contributors；2026-11-27 查阅 commit `2b1dfee`）。与它不同的几处（梯队完整度不足 3 板记空、只在本机有存档的日子里算、弱档用我们的五档情绪）写在该文件的注释里。文件头部（`SPDX-License-Identifier: AGPL-3.0-only AND MIT`）包含完整 MIT 声明。赚钱效应、强弱对比、短线情绪（`cn-earnings.ts`、`cn-mood.ts`）的口径来自通达信金融终端在线说明书 6-15 / 7-2 / 7-3（2026-11-27 读），只取口径，没有采用任何代码。
- **情绪周期阶段、市场主线**：[`packages/data-engine/src/ashare/phase.rs`](packages/data-engine/src/ashare/phase.rs)、[`mainline.rs`](packages/data-engine/src/ashare/mainline.rs) 照 [tick-stock-panel](https://github.com/shy3130/tick-stock-panel) 的 `backend/app/services/market_phase.py`、`market_mainline.py` 的功能与口径用 Rust 重写：阶段的驱动量、阈值、判定优先级、EMA 平滑、两日确认与大盘弱档否决；主线的权重、最少涨停数、前 30、行业两级、成分数 4–600 的过滤与剔除 ST（MIT，Copyright (c) 2026 tick-stock-panel contributors；2026-12-18 查阅，提交 `bdf6d4e`）。文件头部（`SPDX-License-Identifier: AGPL-3.0-only AND MIT`）含 MIT 声明。只照算法与字段，代码按本项目的结构写；它的数据读写、缓存与调度没有搬。
- **异动边缘的观察分档**：[`packages/market/src/cn-abnormal.ts`](packages/market/src/cn-abnormal.ts) 的接近度分档（0.5 观察、0.7 边缘、1 已触发）照 [tick-stock-panel](https://github.com/shy3130/tick-stock-panel) 的 `backend/app/services/abnormal_moves.py`（MIT，Copyright (c) 2026 tick-stock-panel contributors；2026-12-18 查阅）；偏离公式、阈值与基准取自交易所规则原文，代码自己写。
- **持仓提醒**：[`packages/alerts/src/lots.ts`](packages/alerts/src/lots.ts) 按 [tick-stock-panel](https://github.com/shy3130/tick-stock-panel) 的 `backend/app/strategy/lots.py`（`lot_to_rules`、`validate_lot`：止盈 `close >= 成本×(1+止盈%)`、止损 `close <= 成本×(1−止损%)`、到期按到期日提前 N 天）与 `backend/app/api/lots.py`（批次与派生规则同锁写入、删批次级联删规则）的口径用 TypeScript 重写（MIT，Copyright (c) 2026 tick-stock-panel contributors；2026-12-24 查阅，提交 `e86be45`）；对话框的字段看了 `frontend/src/custom/lots/Page.tsx`。金样例的参照脚本 [`packages/alerts/scripts/lots_reference.py`](packages/alerts/scripts/lots_reference.py) 里按原样抄了 `lot_to_rules`、`validate_lot` 与 `monitor_rules.py` 的 `date_rule_in_window`（文件头部 `SPDX-License-Identifier: AGPL-3.0-only AND MIT` 含完整 MIT 声明）。与上游不同：价格按最小变动价位取整、到期按 A 股交易日、止盈止损拆成两条、只提醒一次、批次取自交易台账，原因列在金样例里。
- **A 股板块强度与龙头分**：[`packages/market/src/cn-board-strength.ts`](packages/market/src/cn-board-strength.ts) 按 [tick-stock-panel](https://github.com/shy3130/tick-stock-panel) 的 `frontend/src/custom/concept-analysis/Page.tsx`（`leaderScore`、`calcConceptStat`、`statSort` 与领涨 / 领跌两榜的取法；行业页 `industry-analysis/Page.tsx` 同口径）重写为本项目的纯函数，龙头分 6 因子、板块强度与风险分的区间与权重照它的出厂口径（MIT，Copyright (c) 2026 tick-stock-panel contributors；2026-12-15 查阅，提交 `039b859`）。文件头部（`SPDX-License-Identifier: AGPL-3.0-only AND MIT`）包含完整 MIT 声明；金样例是把它的函数原样放进 Node 跑出的期望值。与上游不同：缺的输入不当 0，该因子不进分、权重在有值的因子间重新归一，并写出缺项与覆盖率；两榜按均涨幅正负分开，一边没有就空着。
- **沪深 ETF 交易所名单**：[`packages/market/src/etf-rules-cn.ts`](packages/market/src/etf-rules-cn.ts)（由 [`packages/market/scripts/etf_rules_cn_from_tsp.py`](packages/market/scripts/etf_rules_cn_from_tsp.py) 生成）照录 [tick-stock-panel](https://github.com/shy3130/tick-stock-panel) 整理的 `packages/tivelo-market-cn/src/tivelo_market_cn/etf_presets/exchange.json`（当天能卖的 T+0 ETF、涨跌幅 20% 的 ETF 与生效日，快照日 2026-12-18；MIT，Copyright (c) 2026 tick-stock-panel contributors；2026-12-24 查阅，提交 `e86be45`）。名单本身是交易所公布的事实，来源网址原样写在生成文件头；按名单套规则的代码（`rules.ts` 的 `etfPatch`）是自己写的。文件头部（`SPDX-License-Identifier: AGPL-3.0-only AND MIT`）写明出处与许可证。
- **强平分桶与连环强平判定**：[`packages/market/src/liquidation-buckets.ts`](packages/market/src/liquidation-buckets.ts) 照 [zadescoxp/order-flow-screener](https://github.com/zadescoxp/order-flow-screener)（Apache License 2.0，提交 `3b895b7`，2026-11-12 读）`lib/engine/derivatives.ts` 的 `bucketLiquidations`、`summarizeLiquidations`、`isLiquidationCascade` 改写为 TypeScript，输入换成本项目的强平类型，阈值改成可配置参数。版权行待核对（上游 LICENSE 末尾的版权行没填）。上游没有 NOTICE 文件，本项目不依赖该仓库。

- **OKX 强平**：[`packages/service/src/exchanges/okx/liquidations.ts`](packages/service/src/exchanges/okx/liquidations.ts) 的订阅形状、方向判定、张数乘合约面值、按品种过滤，照 [zadescoxp/order-flow-screener](https://github.com/zadescoxp/order-flow-screener)（Apache License 2.0，提交 `3b895b7`，版权行待核对：其 LICENSE 末尾的版权行没填；2026-11-12 读 `lib/adapters/exchanges.ts` 的 `OKXFuturesAdapter`）的做法用 TypeScript 重新写出，字段口径以 OKX 官方文档为准。文件头部说明出处。本项目不依赖该仓库。
- **进程外运行器**（[`packages/service/src/runners/`](packages/service/src/runners)，#2059）：`process.ts` 的起进程、握手、分页列 tool、关闭幂等并等进程真退出的做法，`env.ts` 的子进程环境隔离（它们用密钥类名字的正则做黑名单，这里改成白名单），以及 `process.ts` 里 tool 列表的页数上限，照 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（MIT，Copyright (c) 2026 DeepSeek，提交 `39163dd3`，2026-11-15 读 `packages/mcp/mcp-client/src/{generation,probe,transport}.ts` 与 `packages/subprocess/subprocess/src/index.ts`）改写，不接它的 Cordis 与重连；各文件头写出处。`transport.ts` 的 stdio 传输照官方 SDK 的 `StdioClientTransport`（`client/stdio.js`）改写（detached 起进程、按进程组收拾整棵树），进程组与进程树的函数搬自 DeepSeek Harness 的 `packages/subprocess/subprocess-local/src/spawn.ts`（`killGroup`、`taskkillProcessTree`）。MCP 协议目前使用官方分拆包 `@modelcontextprotocol/client` 2.6.0、`core` 2.6.0、`server` 2.6.0 和 `node` 2.1.3（[SDK 许可](https://github.com/modelcontextprotocol/typescript-sdk/blob/main/LICENSE)：Apache-2.0，未重新授权的贡献保留 MIT，Copyright (c) 2024-2025 Model Context Protocol a Series of LF Projects, LLC.）；传输改写自 `@modelcontextprotocol/sdk` 1.32.2（MIT，Copyright (c) 2024 Anthropic, PBC）。结果缓存用 `lru-cache` 11.5.3（ISC，Copyright (c) 2010-2023 Isaac Z. Schlueter and Contributors，npm 发布于 2026-09-18）。

  ```text
  MIT License

  Copyright (c) 2026 DeepSeek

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
- **Nasdaq 经济日历**：[`packages/service/src/exchanges/nasdaq/calendar.ts`](packages/service/src/exchanges/nasdaq/calendar.ts) 从 [OpenBB](https://github.com/OpenBB-finance/OpenBB) 移植为 TypeScript（Apache License 2.0，Copyright (c) 2021-2026 OpenBB Inc.；2026-10-26 查阅 `develop` 分支，commit `7df7d0c`）。上游 `openbb_platform/providers/nasdaq/openbb_nasdaq/models/economic_calendar.py` 提供每日一次请求、行字段、`&nbsp;` 处理及缺失时间的行处理；`openbb_platform/providers/nasdaq/openbb_nasdaq/utils/helpers.py` 提供请求头和 `rCode` 检查。文件头部标明上游路径与改动（`SPDX-License-Identifier: AGPL-3.0-only AND Apache-2.0`）；许可证文本位于同目录的 [`LICENSE-openbb.txt`](packages/service/src/exchanges/nasdaq/LICENSE-openbb.txt)。OpenBB 没有 NOTICE 文件，本项目不依赖 OpenBB。

- **提示音录音**（[`src/panels/kit/alerts/sounds/`](src/panels/kit/alerts/sounds)，随应用分发）：由 [VCSL](https://github.com/sgossner/VCSL)（Versilian Community Sample Library，commit `7f9e4b50cf48d03092cbcb8091c77bc67cd81409`，CC0-1.0）的真乐器录音加工而成（爵士夜一套用颤音琴 Vibes 与三角钢琴 Grand Piano 的录音）：剪辑、移调、混音（部分加了混响与失真处理），并压缩成 MP3。

- **QMT 桥**：[`bridges/qmt/katanaqmt/`](bridges/qmt/katanaqmt) 以 [2233admin/qmtcli](https://github.com/2233admin/qmtcli)（MIT，Copyright (c) 2026 2233admin；2026-11-07 查阅 `main`，commit `ad500c6`）为底：`xt_adapter.py` 沿用它 `gateway.py` 里 xtquant SDK 路径的发现、`XtQuantTrader` 的启动与订阅顺序、`order_stock` / `cancel_order_stock` 的调用写法（撤销前的版本），`auth.py` 与 `core.py` 的「默认锁住、令牌逐笔授权、审计」是针对它 2026-10-19 的未授权测试单（改只读的提交说明）新写的。委托回调的做法参考 [vnpy/vnpy_xt](https://github.com/vnpy/vnpy_xt)（MIT，2026-11-07 读，没有复制代码）。文件头标 `AGPL-3.0-only AND MIT`；许可证文本在 [`bridges/qmt/LICENSE-qmtcli.txt`](bridges/qmt/LICENSE-qmtcli.txt)。xtquant 是迅投的专有包，不随本仓库分发，由用户从 QMT 客户端或 PyPI 装。

- **扩展部件沙箱**：[`packages/widget-sdk/src/page.ts`](packages/widget-sdk/src/page.ts) 的「沙箱页：nonce CSP、默认样式放 `@layer`、只放行自己算的脚本来源」改写自 [microsoft/vscode](https://github.com/microsoft/vscode)（MIT，Copyright (c) Microsoft Corporation；读取日期 2026-11-15，commit `3ea3ca1`（待核对：独立审阅者读不到这个提交）；对应文件 `src/vs/workbench/contrib/webview/browser/pre/index.html`）的 webview 实现，只取思路与 CSP 的写法，代码重写。[`packages/widget-sdk/`](packages/widget-sdk) 的 iframe 通道用 [penpal](https://github.com/Aaronius/penpal) 8.0.1（MIT，Copyright (c) 2016 Aaron Hardy，运行时依赖）。生命周期（握手、心跳、销毁）的划分参考了 DeepSeek Harness 的部件实现（MIT，只参考设计，不含其代码）。

本仓库没有其他收录的第三方源代码。仓库不包含 TradingView Charting Library 或其授权供应商包。TradingView、ATAS 和 OpenMarket 仅作为行为与布局参考；仓库规则要求阅读并测量这些产品，不复制其代码或素材。符合 AGPL-3.0 兼容许可证的开源项目代码可以移植；新增时须在本节列明来源与许可证。

浏览器测试写法检查 [`scripts/check-browser-practice.mjs`](scripts/check-browser-practice.mjs) 的规则与检测代码照搬自 [XartLab/design-pipeline](https://github.com/XartLab/design-pipeline) 的 `skill/tools/browser-practice/lint.cjs`（MIT，提交 `688ff010`，2026-11-14 读），改写成 ESM；上游的规则思路取自 [currents-dev/playwright-best-practices-skill](https://github.com/currents-dev/playwright-best-practices-skill)（MIT，Copyright © 2026 Currents Software Inc.），design-pipeline 注明检测代码为其原创、未搬运上游文字。

- **面板巡检扩展检查**（[`e2e/sweep/`](e2e/sweep)，#3739）：[`e2e/sweep/keyboard-walk.ts`](e2e/sweep/keyboard-walk.ts)、[`e2e/sweep/a11y-tree.ts`](e2e/sweep/a11y-tree.ts) 、[`e2e/sweep/skeleton-layout-shift.ts`](e2e/sweep/skeleton-layout-shift.ts) 、[`e2e/sweep/interrupt-check.ts`](e2e/sweep/interrupt-check.ts) 与 [`e2e/sweep/style-cost.ts`](e2e/sweep/style-cost.ts) 改编自 [XartLab/design-pipeline](https://github.com/XartLab/design-pipeline)（MIT，Copyright (c) 2026，提交 `d5efbc2265e0feefa29c7a5385b5459f429a6fcd`，2026-12-31 读取）的 `skill/scripts/interaction/keyboard-walk.cjs`、`skill/scripts/interaction/a11y-tree.cjs`、`skill/scripts/interaction/audit-page.cjs`（`audit.skeleton-match`）、`skill/scripts/interaction/layout-shift.cjs`、`skill/scripts/interrupt-core.cjs`、`skill/scripts/capture-interrupt.cjs`、`skill/scripts/motion-perf-core.cjs`（`styleCost`）与 `skill/scripts/capture-motion.cjs`（`styles`），由 Puppeteer 改写为 Playwright TypeScript，并增加作用域缺失或 0 控件时报 `not-measured` 的规则。文件头标 `SPDX-License-Identifier: AGPL-3.0-only AND MIT`。完整 MIT 许可证文本如下：

  ```text
  MIT License

  Copyright (c) 2026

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

## 参照的规范（不含其代码）

- **数据接口标准 v1**（[决策记录 0044](docs/architecture/adr/0044-data-interface-standard-v1.md)，[`packages/market/src/wire/standard/`](packages/market/src/wire/standard)）参照 Databento 的 DBN 规范（[databento/dbn](https://github.com/databento/dbn)，Apache-2.0，Copyright Databento，提交 `a776930`，2026-11-06 读）：记录的字段名与含义、`rtype`、`flags`、`action`、`side`、统计类型、交易状态的枚举数值，以及定点刻度与「未定义」哨兵值（`FIXED_PRICE_SCALE`、`UNDEF_PRICE`、`UNDEF_TIMESTAMP`）。这些是接口规范里的事实，本仓库用 TypeScript 与 zod 重新写出，**没有复制 DBN 的代码**；偏离的地方记在决策记录 0044 的「偏离 DBN」一节。Apache-2.0 可与 AGPL-3.0 组合使用（编制时未重新查阅 gnu.org 的清单，是维护者的理解，不构成法律意见）。 扩展 schema `x-book-delta` 的字段与语义参照 NautilusTrader 的 `OrderBookDelta`（[nautechsystems/nautilus_trader](https://github.com/nautechsystems/nautilus_trader)，LGPL-3.0；只参照字段与语义，没有复制代码，这次没有重读其源码与文档，字段对照待核对）。
- 同一条记录里的接口设计另参照 NautilusTrader（`InstrumentId`、`DataClient`、`ParquetDataCatalog`）、LEAN（`IHistoryProvider`、`IDataQueueHandler`、map files、factor files）和 vectorbt PRO（`RemoteData`）的公开文档与说明，只读，**没有复制代码**；它们的许可证没有逐个核对，待核对。

- **本地数据仓库**（[决策记录 0045](docs/architecture/adr/0045-local-warehouse.md)，[`packages/service/src/warehouse/`](packages/service/src/warehouse)）的文件格式是 DBN v3（[databento/dbn](https://github.com/databento/dbn)，Apache-2.0，Copyright Databento，提交 `a776930`，2026-11-06 读自 `rust/dbn/src` 的元数据头、记录布局与 zstd 多帧解码）：元数据头的字节布局、ohlcv 记录的 56 字节布局、Schema 枚举值照规范用 TypeScript 重新写出，**没有复制 DBN 的代码**；在规范之上加的索引帧（zstd 可跳过帧）是我们自己的扩展，官方 `dbn` 0.73.0 命令行与 `databento-dbn` 0.73.0 的 Python 解码器读得了。

## npm 依赖

应用及各软件包的生产依赖清单来自 `pnpm licenses list --prod`（2026-10-22）：



| 许可证 | 数量 | MIT 以外的包 |
| --- | ---: | --- |
| MIT | 168 | |
| BSD-3-Clause | 8 | `diff`, `lit`, `lit-element`, `lit-html`, `@lit/context`, `@lit/reactive-element`, `@lit-labs/ssr-dom-shim`, `secure-json-parse` |
| ISC | 6 | `d3-hierarchy`, `d3-path`, `d3-shape`, `idb`, `lucide-react`, `zod-to-json-schema` |
| Apache-2.0 | 11 | `@a2ui/react`, `@a2ui/web_core`, `@a2ui/markdown-it`, `react-aria-components`, `react-aria`, `react-stately`, `@internationalized/date`, `@internationalized/number`, `@internationalized/string`, `@react-types/shared`, `@swc/helpers` |
| OFL-1.1 | 2 | `@fontsource-variable/inter`, `@fontsource/jetbrains-mono` |
| 0BSD | 1 | `tslib` |
| BSD-2-Clause | 1 | `entities` |
| MPL-2.0 OR Apache-2.0 | 1 | `dompurify` (dual-licensed; either license may be chosen) |
| Python-2.0 | 1 | `argparse` |
| Unlicense | 1 | `isbot` |

本机服务包（`packages/service`）的自带对话后端（#1915）依赖 `@tanstack/ai`、`@tanstack/ai-anthropic`、`@tanstack/ai-ollama`（均为 MIT，TanStack；2026-11-14 读自 npm，版本 1.0.1 / 1.0.0 / 1.0.1，发布日在 2026-10-22 至 10-29），只在服务进程里用，不进前端。模型凭据库（#1915）另依赖 `@tanstack/ai-openai`（MIT，TanStack；2026-11-14 读自 npm，版本 1.0.1，发布于 2026-10-29），用于 OpenAI 兼容接口（Chat Completions 与 Responses，可带自定义 baseURL）。

模型凭据库的供应商预设与凭据结构、凭据界面的结构移植自 [OpenAlice](https://github.com/TraderAlice/OpenAlice)（AGPL-3.0，提交 `89f6eed`，2026-11-14 读取）：`src/ai-providers/preset-catalog.ts`、`src/core/config.ts` 的凭据结构、`src/core/credential-inference.ts`、`ui/src/pages/AIProviderPage.tsx` 与 `ui/src/components/credentials/CredentialModal.tsx`。落在 `packages/service/src/chat/presets.ts`、`credentials.ts` 与 `src/shell/settings/BuiltinCredentials.tsx`，文件头写明出处。

收件箱（#1915 第四刀）的存储与接口形状移植自 [OpenAlice](https://github.com/TraderAlice/OpenAlice)（AGPL-3.0，提交 `89f6eed`，2026-11-14 读取）：`src/core/inbox-store.ts`（定稿的 Markdown 条目、已读状态单独存、按 before 翻页、未读数）与 `src/webui/routes/inbox.ts`（接口）；收件箱面板的信息架构（列表、未读点、出处跳回会话）参照它的 `ui/src/pages/InboxPage.tsx` 与 `components/InboxSidebar.tsx`，界面是我们自己写的。落在 `packages/service/src/inbox/store.ts`、`route.ts` 与 `src/panels/inbox/`，文件头写明出处。

无人值守任务（#1915 第五刀）的日程解析与触发记录移植、扫描器与运行日志重写自 [OpenAlice](https://github.com/TraderAlice/OpenAlice)（AGPL-3.0，提交 `89f6eed`，2026-11-14 读取）：`src/core/schedule-expr.ts`、`src/core/duration.ts`、`src/workspaces/schedule/marker-store.ts`（直接移植）；`scanner.ts` 与 `ui/src/pages/AutomationRunsSection.tsx`（照其骨架重写）。落在 `packages/service/src/tasks/` 与 `src/panels/run-center/`，文件头写明出处。

图表包依赖 `three`（MIT，Copyright 2010-2026 three.js authors）、`@ixjb94/indicators`（MIT，Copyright 2022 IX JB）和 `oakscriptjs`（MIT，Copyright (c) 2025-2026 Odyssée；为收录指标的运行时），均列于 [`packages/chart/NOTICE`](packages/chart/NOTICE)。聊天面板使用 `@assistant-ui/react`（MIT，Copyright 2026 AgentbaseAI Inc.）绘制，该依赖带入了大部分额外 MIT 软件包（Radix UI、zustand 等）。日期与时间输入使用 `react-aria-components` 和 `@internationalized/date`（Apache-2.0，Copyright Adobe），并带入 `react-aria`、`react-stately`、`@react-types/shared`、其他 `@internationalized` 软件包及 `@swc/helpers`。

分析组件使用 `vega` 6.4.0、`vega-lite` 6.5.0 和 `vega-interpreter` 2.3.2（BSD-3-Clause，Copyright (c) 2015-2026 University of Washington Interactive Data Lab 与 Vega 贡献者）绘图并转换数据；这些依赖带入其他 `vega-*` 软件包（BSD-3-Clause）和 `d3-*` 软件包（ISC，`d3-ease` 为 BSD-3-Clause）。只有打开分析面板时才会加载这些依赖。表达式由 `vega-interpreter` 求值，不使用 `eval`。

分析组件里的大数据量散点使用 `@chartgpu/chartgpu` 0.4.0（MIT，Copyright (c) 2026 ChartGPU，零运行时依赖）通过 WebGPU 绘制；只在浏览器支持 WebGPU、且打开了认得的散点图时才加载，不支持时回落到 Vega。

Web 版程序以 Node.js 单文件可执行程序形式分发：其中包含 Node.js 运行时（MIT，以及 Node.js 所打包库的许可证），相应许可证文本随程序放在 `LICENSE.node.txt`；程序也包含本机服务的依赖，例如用于提供界面的 `sirv`（MIT）。

本机服务用 [opencc-js](https://github.com/nk2028/opencc-js) 1.4.2（MIT，Copyright (c) 2020-2021 The nk2028 Project，OpenCC 词典数据按 Apache-2.0 授权）生成港交所证券原名的简体检索别名。原始名称保留。许可及数据归属见 npm 包中的 LICENSE、THIRD_PARTY_LICENSES.md 和 LICENSES 目录。

本机服务建 A 股等中文简称的品种目录时，用 `pinyin-pro` 3.29.5（MIT，Copyright (c) 2022-present zh-lx，npm 发布于 2026-10-10，零运行时依赖）生成简称的拼音全拼与首字母，随目录下发给界面搜索（#2235）；服务打成单文件时一并打进去。

本机服务的 Parquet 导出使用 `hyparquet-writer` 0.18.0（MIT，纯 JS，依赖 `hyparquet` 1.32.0，MIT；两包的 LICENSE 文件没有写版权人，待核对），测试里用 `hyparquet` 读回导出的文件；服务打成单文件时一并打进去。

定义差异视图（`DefinitionDiff`）使用 npm 库 `diff`（jsdiff）9.0.0（BSD-3-Clause，Copyright (c) 2009-2015 Kevin Decker；https://github.com/kpdecker/jsdiff）计算行差异，并非复制其代码。

连接窗里按配置接的数据源批量导出导入（#3015）用 `yaml` 2.9.1（ISC，Copyright Eemeli Aro；2026-12-23 读自 npm，本机服务早已依赖同一版本）读写 YAML 配置，导出前去掉凭据时保留原文的注释与写法；只在点开导出或导入时按需载入，不进首屏。

构建应用会打包这些依赖，因此分发构建产物时必须附带相应版权与许可证声明。目前尚未在构建时生成该声明文件。

## Rust 依赖（本机历史数据层 `packages/data-engine`）

本机历史数据层（[决策记录 0061](docs/architecture/adr/0061-local-lake-parquet-ducklake-polars.md)）是 Rust 写的，编成 Node 原生模块随应用分发。清单来自
`cargo tree --features node -e normal,build`（2026-11-30，Linux x64，共 327 个包，版本锁在 `packages/data-engine/Cargo.lock`）；依赖变更时重新生成。

直接依赖：

| 包 | 版本 | 许可证 | 用来做什么 |
| --- | --- | --- | --- |
| [`polars`](https://github.com/pola-rs/polars)、`polars-parquet`、`polars-arrow` | 0.55.2 | MIT | 帧、惰性查询、Parquet 读写 |
| [`ducklake-storage`、`ducklake-catalog`](https://github.com/tobilg/datafusion-ducklake-provider) | 0.2.0 | MIT | DuckLake 目录库（SQLite）的读写 |
| [`napi`、`napi-derive`、`napi-build`](https://github.com/napi-rs/napi-rs) | 3.16.3 / 3.7.2 / 2.7.0 | MIT | Node 原生模块绑定 |
| [`tokio`](https://github.com/tokio-rs/tokio) | 1.52 | MIT | 目录库接口要的异步运行时 |
| [`uuid`](https://github.com/uuid-rs/uuid)、[`thiserror`](https://github.com/dtolnay/thiserror) | 1.23 / 2 | Apache-2.0 OR MIT | 文件名、错误类型 |

`ducklake-storage` 带进来的 `rusqlite`（MIT）自带 SQLite 的源码（公有领域），Apache Arrow 与 Parquet 的 Rust 实现（`arrow`、`parquet`，Apache-2.0）也由它带进来。

全部 327 个包按许可证分：

| 许可证 | 数量 |
| --- | ---: |
| Apache-2.0 OR MIT（含另可选 Zlib、ISC、BSD-2-Clause、0BSD、LLVM-exception 的） | 175 |
| MIT | 81 |
| Apache-2.0（含 WITH LLVM-exception 1 个） | 21 |
| Unicode-3.0（ICU4X 的各个包；含 1 个与 MIT OR Apache-2.0 并用的） | 19 |
| MIT OR Unlicense | 6 |
| BSD-3-Clause（含与 MIT、BSD-2-Clause 并用或可选的 3 个） | 9 |
| Zlib | 4 |
| ISC | 3 |
| MIT AND Apache-2.0（含 Apache-2.0 AND MIT、Apache-2.0 AND ISC） | 5 |
| CC0-1.0 可选（另可选 Apache-2.0 或 MIT-0） | 2 |
| BSL-1.0（`xxhash-rust`；另 1 个可选 Apache-2.0） | 2 |

没有 GPL、LGPL、MPL 等著佐权许可证的包。

测试里用 [`@uwdata/flechette`](https://github.com/uwdata/flechette) 2.8.1（BSD-3-Clause，只是开发依赖，不随应用分发）解 Arrow IPC，核对 `scanArrow` 的输出。

做法参照 [shy3130/tick-stock-panel](https://github.com/shy3130/tick-stock-panel)（MIT，提交 `4b2d154`，2026-11-30 读）的 `backend/app/tickflow/repository.py` 与 `backend/app/services/kline_sync.py`：
- **A 股盘中分钟特征与回放**：[`packages/market/src/cn-minute-features.ts`](packages/market/src/cn-minute-features.ts)、[`cn-minute-replay.ts`](packages/market/src/cn-minute-replay.ts) 照 [tick-stock-panel](https://github.com/shy3130/tick-stock-panel) 的 `backend/app/strategy/intraday_features.py`（`build_feature_frame`：分时均价、相对昨收 / 开盘涨跌幅、1 / 3 / 5 分钟放量比、距日内与开盘 30 分钟高低点）与 `docs/features.md`、`intraday_signals.py`、`backend/app/api/signals.py` 写下的口径（条件上升沿、当天第一根不触发、回放区间 ≤ 60 天、标的 ≤ 200）用 TypeScript 重写（MIT，Copyright (c) 2026 tick-stock-panel contributors；2026-12-24 查阅，提交 `e86be45`）。文件头部（`SPDX-License-Identifier: AGPL-3.0-only AND MIT`）包含完整 MIT 声明；金样例 `cn-minute-features.vectors.json` 由 `packages/market/scripts/cn_minute_features_reference.py` 直接调用其 `build_feature_frame` 跑出。条件判定在 TSP 依赖的 `tivelo-backtest` 包里，该包是 PolyForm Noncommercial 1.0.0 与 MIT 双许可，未读取、未调用、未采用其代码。与上游不同：开盘集合竞价并进 09:31，开盘 30 分钟按钟点，另加距涨停 / 跌停。
按日分区的 Parquet、先写暂存再整批提交、原子替换。只照做法，没有复制代码。日期与天数互转用 Howard Hinnant 的 `days_from_civil` / `civil_from_days`（公有领域）。

## 组件框架 `@katana-ui/react` 与 `@katana-ui/tokens`

组件库与 token 在独立仓库 [XartLab/KatanaUI](https://github.com/XartLab/KatanaUI)（MIT，KatanaUI#2），本仓库按 git 提交号依赖它们，不再带源码。它收录的第三方材料（shadcn/ui、Radix、SmoothUI 等）的出处、许可证与全文见 KatanaUI 里 `packages/react/NOTICE`；分发本应用的构建产物时，一并附带那份声明。

例外：格子页签条的排法移植自该仓库 `packages/react/src/blocks/` 的 `workspace-tabs/workspace-tabs-model.ts`（`visibleTabs`）与 `panel-tabs/panel-tabs.tsx`（`PanelTabs` 的 `fit`），2026-11-27 读；落在本仓库 [`src/workspace/pane/pane-tabs.ts`](src/workspace/pane/pane-tabs.ts) 的 `fitPaneTabs`、`headFitsOneRow`。不能直接用组件的接口缺口写在该文件注释里。许可证全文：

```text
MIT License

Copyright (c) 2026 Curry

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
associated documentation files (the "Software"), to deal in the Software without restriction, including
without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the
following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial
portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT
LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO
EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE
USE OR OTHER DEALINGS IN THE SOFTWARE.
```
- **本地通达信文件格式**：[`packages/service/src/exchanges/tdx-local/format.ts`](packages/service/src/exchanges/tdx-local/format.ts) 参考 [mootdx](https://github.com/mootdx/mootdx)（commit e99ae34）与它依赖的 [tdxpy](https://pypi.org/project/tdxpy/) 0.2.7 读通达信 vipdoc 行情文件的部分：日线 `.day` 与分钟线 `.lc1`、`.lc5` 的 32 字节记录布局、日期与分钟数的编码、日线的价格系数表（上游文件 tdxpy 的 `reader/daily_bar_reader.py`、`reader/lc_min_bar_reader.py`、`reader/base_reader.py`，mootdx 的 `contrib/compat.py`、`reader.py`；均为 MIT，Copyright (c) 2017 mootdx、Copyright (c) 2022 tdxpy；2026-11-06 读自源码）。文件头部（`SPDX-License-Identifier: AGPL-3.0-only AND MIT`）包含完整 MIT 声明。项目未依赖这两个库（Python 与 pandas），代码是 TypeScript 重写的。成交量单位、分钟线时间的含义、北交所的读法上游没有写清，文件头里标了「待核对」。
- **交易所限速表的结构**：[`packages/service/src/exchanges/rate-rules.ts`](packages/service/src/exchanges/rate-rules.ts) 的「额度池 + 每个接口花多少」照 [hummingbot](https://github.com/hummingbot/hummingbot) 的 `RateLimit`、`LinkedLimitWeightPair` 写（Apache-2.0，`hummingbot/core/api_throttler/data_types.py`@3351ada，2026-12-30 读，没有复制源码）。OKX、币安的数字以官方文档为准，和 [CCXT](https://github.com/ccxt/ccxt)（MIT，@af102c1）的表对过。
