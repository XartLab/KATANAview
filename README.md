# KATANA Console

KATANAview 的新前端：OpenAlice 的交易面板。React 19 + Vite 8 + TanStack（Router / Store / Table）+ Base UI。

当前阶段只做**面板与操作骨架**：菜单、工作区、格子、工具条、设置、模板、右键菜单、空态都能点，
但不接任何行情、账户或引擎，也不显示任何样本数据。

```bash
pnpm install
pnpm dev        # http://localhost:5173
pnpm test
pnpm build
```

## 结构

| 路径 | 职责 |
|---|---|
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
