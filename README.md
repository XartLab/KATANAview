# KATANA Console

KATANAview 的新前端：OpenAlice 的交易面板。React 19 + Vite 8 + TanStack（Router / Store / Table）+ Base UI。

图表已经接上自研引擎（`@katanaview/chart`）和第一个真实数据源：在「菜单 › 连接」打开**币安公开行情**
（现货 + U 本位永续，只读，不需要账号）后，品种搜索列出真实交易对，图表画真 K 线和指标（叠加在主图或各自一格副图，
参数在设置里调）。要逐笔或 L2 的订单流指标列在库里但还不能算。其余面板仍是操作骨架。
任何地方都不显示样本数据；没连接就是空态。交易账户要先接 Execution Gateway，现在没有。

```bash
pnpm install
pnpm dev        # http://localhost:5173
pnpm test
pnpm test:e2e     # 浏览器测试：画布尺寸、截图对比、交互（截图基线在 Linux 上生成，改了外观用 test:e2e:update 重生成）
pnpm build
```

## 结构

| 路径 | 职责 |
|---|---|
| `packages/chart` | `@katanaview/chart`（会单独开仓库；规范见 `packages/chart/docs/SPEC.md`）：无头图表引擎（时间轴、价格轴、13 种图型、坐标轴、现价线与倒计时、十字线、拖动缩放、多窗格副图；动效照 OpenMarket：拖动惯性、缩放与价格轴缓动、实时 K 线补间、数字滚动）+ 19 个内置指标（计算用 MIT 的 `@ixjb94/indicators`，MACD / DMI / VWAP / 一目 / Delta / CVD 自写）+ 照 TradingView 的 Datafeed 接口与向左翻页控制器。AGPL-3.0 + 署名附加条款 |
| `packages/market` | `@katanaview/market`：交易所目录、品种身份（代码@数据源）、搜索词、按资产分组的搜索、周期合成、币安公开行情数据源 |
| `src/market/` | 应用侧：已连接数据源与品种目录（`sources.ts`）、交易所 logo、币种图标 |
| `src/panels/catalog.ts` | 「+ → 新小部件」目录（纯数据）。第一段逐字照抄 ATAS X，其后是 OpenMarket 独有与 KATANA 自有入口；按工作区市场裁剪 |
| `src/ui/` | 组件库基元（Button · Input · Select · Checkbox · Toggle · Segmented · Slider · LED · LCD · Dialog · 菜单皮肤），外观照组件卡 |
| `src/panels/kit/` | 面板契约与通用能力：设置 schema、列、工具条（溢出进 ⋮）、模板九动作、设置对话框、标准空态 |
| `src/panels/chart/` | 图表面板：功能 ATAS，工具条并入 OpenMarket，右键 / 设置照 TradingView；指标库、对象树、绘图栏 |
| `src/panels/registry.ts` | 已实装骨架的面板登记；其余目录项统一走「未实装」卡 |
| `src/workspace/` | 工作区模型（顶层 Tab → 分割格子 → 格子内 Tab 组）、存档、Canvas、格子外壳 |
| `src/shell/` | 顶栏、菜单、`+` 菜单、外壳对话框（连接、品种、工作区管理） |
| `src/agent/bridge.ts` | `window.katana`：Agent 读写面板的接口，和 UI 走同一条 `panelAction` 通道 |
| `design/tokens.json` | 设计 token 源；`scripts/sync-tokens.mjs` 生成 `src/styles/tokens.css` |

## 加一个面板

1. 在 `src/panels/<name>/spec.tsx` 写 `PanelSpec`：`fields`（设置）、`columns`（表格列）、`tools`（工具条）、`Body`。
2. 在 `src/panels/registry.ts` 的 `BUILT` 里登记。
3. 设置对话框、列 / 工具条定制、模板、Agent 读写都自动有，不用再写。

## Agent 接口

```js
katana.describe()                         // 全部工作区、格子、面板（含完整设置与状态）
katana.catalog('cn')                      // 某市场可用的目录
katana.schema('chart')                    // 某类面板可改的字段、列、工具
katana.addPanel('chart')                  // 加到当前焦点格子
katana.exec(id, { type: 'set', key: 'timeframe', value: 'H1' })
katana.exec(id, { type: 'tool', id: 'screenshot', hidden: true })
katana.exec(id, { type: 'template', op: 'add', name: '期货订单流' })
katana.history()                          // Agent 改动日志
```
