# 主题、玻璃与同心圆角

KATANA 有两个主题：**Console**（默认，暖黑，方角，一行没动）和 **Graphite**（冷灰中性暗色，结合 Apple Liquid Glass 的原则）。
用户 2026-10-17 定的：冷灰中性暗色，结合 Apple 新设计标准（#370）。Paper（浅色）还没做。
切换在「菜单 › 外观」，跟账户走（个人偏好 `appearance`，所有工作区和标签页共用）。

## 怎么切，切的是什么

- 根节点 `data-theme="console|graphite"`；`data-transparency="reduced"` 表示玻璃退成实色（设置里的「减少透明度」或系统的 `prefers-reduced-transparency`，任一开着）。
- 颜色、圆角、玻璃都是 `design/tokens.json` 生成的 CSS 变量（`src/styles/tokens.css`）。**切换只换变量**：组件不重排、不重建。
- 画在画布上的图表读不到变量的变化：它订阅 `useThemeRevision()`，主题变了再读一遍变量、`applyOptions`，**引擎和画布元素还是原来那个**
  （`e2e/theme.spec.ts` 里 `theme-switch` 给画布元素打记号，切完记号还在）。画在 Worker 里的面板同理，下一帧重读。
- 组件里不写颜色字面量：颜色一律取 token；Graphite 下「哪个元素用哪个 token」在 `src/styles/graphite.css`（样式层），Console 的样式表一行没动。

出处（2026-10-17 读取，只参考行为与外观，不抄代码）：

- Apple「Adopting Liquid Glass」<https://developer.apple.com/documentation/technologyoverviews/adopting-liquid-glass>：
  玻璃只给控件与导航的功能层，内容层不用；圆角与容器同心；工具条按用途分组、同组共用一块背景；开了「减少透明度」玻璃要退化。
- TradingView 的主题开关：网页版在左上角按钮的下拉菜单里 <https://in.tradingview.com/support/solutions/43000478062>，手机版在设置里 <https://in.tradingview.com/support/solutions/43000506669>。
  我们照它放在左上角的「菜单」里（跟「声音」同一层）；多一个「减少透明度」，所以开一个小对话框。OpenMarket 的界面里没有主题入口（实测）。
- OpenMarket 实测：浮层是半透明的（`rgba(37,38,44,0.85)`）、分隔线是白 8%。

## 色板

层次：地面（窗口背景、面板之间的缝）取 `bg-000`，面板的内容层（图、表、盘口）是 `bg-100`，面板头与顶栏是 `bg-300` 之上的玻璃，浮层 `bg-400`。

- 相邻层亮度对比 ≥ 1.12（Console 约 1.02–1.10，「层次不清」就在这里）。起始建议值 `#08090b…#25272d` 只有 1.04–1.06，所以整条往两头拉开：
  `bg-000 → 100 → 200 → 300 → 400` 是 1.126 · 1.137 · 1.139 · 1.138。
- 文字层在面板主体（`bg-300`）上：ink-100 12.2:1、ink-200 8.6:1、ink-300 5.6:1，ink-400 3.3:1（装饰层，不到 4.5，不当文字用）。
- 信号色在 `bg-300` 上都 ≥ 4.7:1；绿改成偏青的 `#3fd6a0`、红 `#ff5f72`：原来的 `#42d492 / #ff6a76` 在红绿色觉（deutan）下 ΔE 只有 5.8，
  不到数据可视化校验的 6 的下限，往青绿 / 偏玫红挪了以后 8.3（见下）。
- 数据色（series / seq / bid-ask / pnl-area / dom-ocean）**两个主题用同一组值**：它们是按「深色面」校验过的，Graphite 的地面只比 Console 冷一点，不需要另一套；换色只会让同一品种在两个主题里不是同一个颜色。

只列两个主题里值不同的 token（没列的两边相同：signal-orange、series-1…7、seq-100…600、bid / ask 及其深浅、div-*-safe、pnl-*-area、dom-ocean-*、poc、focus-ring）。
「对 bg-300」是对各自主题 `bg-300` 的 WCAG 对比度（只对文字与图形色算）。

| token | Console | Graphite | Console 对 bg-300 | Graphite 对 bg-300 |
| --- | --- | --- | ---: | ---: |
| bg-000 | #0b0b09 | #040507 | — | — |
| bg-100 | #141311 | #14161a | — | — |
| bg-200 | #171511 | #202226 | — | — |
| bg-300 | #1d1b18 | #2a2c30 | — | — |
| bg-400 | #26231e | #333539 | — | — |
| line-100 | #2b2823 | #3d4046 | — | — |
| line-200 | #3a362f | #52555c | — | — |
| ink-100 | #ede6d6 | #eeeff2 | 13.82 | 12.16 |
| ink-200 | #b8b0a0 | #c8cbd3 | 7.98 | 8.62 |
| ink-300 | #8f887a | #a0a4ae | 4.89 | 5.61 |
| ink-400 | #4a453c | #767a84 | 1.81 | 3.26 |
| signal-orange-dim | #5c2e12 | #5b3320 | — | — |
| signal-amber | #ffc03a | #ffc23d | 10.52 | 8.68 |
| signal-green | #5bd36b | #3fd6a0 | 8.98 | 7.55 |
| signal-red | #ff5a5a | #ff5f72 | 5.61 | 4.75 |
| signal-blue | #4fa3ff | #5aa9ff | 6.56 | 5.70 |
| div-neg-200 / div-neg-100 | #3b8a48 / #2a4a30 | #2e8b68 / #1f4639 | — | — |
| div-pos-200 / div-pos-100 | #b84646 / #5a2b2b | #b8465a / #572a35 | — | — |
| va | #2a2521 | #34373c | — | — |
| chart-grid | #221f1b | #1f2227 | — | — |
| lcd-bg · lcd-fg | #0b0b09 · #ede6d6 | #040507 · #eeeff2 | 1.15 · 13.82 | 1.46 · 12.16 |

link-b/c/d、pnl-up/down、div-neg/pos、trade-between/outside、order-own 是上面信号色的引用，跟着变；chart-axis、series-other 引用 ink-400，chart-crosshair 引用 ink-200，chart-bench 引用 ink-300。

### 数据可视化校验

用 dataviz 的 `validate_palette.js`，Graphite 的图表面 `bg-100`（`#14161a`），暗色模式。

| 色板 | 结果 |
| --- | --- |
| series-1…7（categorical） | 全部通过：明度带、彩度、CVD 相邻 ΔE 9.8（deutan）、正常视力最差 21.7、对比 ≥ 3:1 |
| bid / ask、div-neg-safe / div-pos-safe（蓝 / 橙） | 全部通过：CVD 最差 25.7，正常视力 32.4 |
| signal-green / signal-red（pnl-up / down） | 明度带不过（信号色按状态灯的亮度定，不是分类色）；CVD deutan ΔE 8.3 通过；正常视力 34.0；对比 ≥ 3:1。Console 的同一对 deutan 7.3 |
| pnl-up-area / pnl-down-area | 明度带不过（0.68，略高于带上沿 0.67，两个主题同值）；CVD 7.2 警告（需要次级编码：符号、方向，面积色一直带着） |
| seq-100…600（ordinal） | 单调、相邻 ΔL ≥ 0.06、单色相通过；**浅端对比 1.18 < 2 不通过**（seq-100 是最暗的一级，两个主题同值，Console 上是 1.21）。热力图的最暗一级本来就是「没有量」，不靠它读数 |
| div-neg-200 / div-pos-200（热力色阶的饱和端） | CVD deutan ΔE 2.6 不过（Console 1.2）；换成 div-neg-safe / div-pos-safe 的色盲安全版（蓝 / 橙）时全部通过 |
| div-neg-100 / div-pos-100（低饱和暗底） | 明度、彩度、CVD 不过（Console 同样不过）：它们是「淡淡的染色」，只给格子底色，靠符号与数字读，不靠颜色 |

偏离起始建议色的理由：

1. 背景和线（`bg-*`、`line-*`）：起始值相邻对比 1.04–1.06 达不到 ≥ 1.12，整体拉开。
2. 绿 / 红：见上，为了红绿色觉下 ΔE ≥ 6（过校验线）；同时保持「是绿 / 是红」一眼认得。
3. `ink-*`：按 12 / 8 / 5 : 1 的档位在 `bg-300` 上重算，ink-400 留在 4.5 以下。
4. 数据色不换：理由见上。

玻璃上的文字：玻璃是 `rgba(44,46,51,0.74)` 叠在底下的内容上，最坏情形取决于底下是什么。底下是地面 / 内容层（`bg-000`/`bg-100`）：ink-100 / 200 / 300 = 13.6 / 9.7 / 6.3 与 12.8 / 9.1 / 5.9；
底下是满饱和的橙色 K 线：8.1 / 5.7 / 3.7（ink-300 在这种极端下不到 4.5，所以浮层里的正文用 ink-200、不用 ink-300）。

## 玻璃（只在 Graphite）

照 Apple：玻璃只给浮在内容上的功能层与导航，**内容层（图表画布、表格、盘口、报告卡片）一律实色**。

| 层 | 哪些元素 | 做法 |
| --- | --- | --- |
| 浮层 | 菜单、下拉、右键菜单、弹出层、对话框、品种搜索、告警弹出、设置坞（`.k-pop` `.k-sel-pop` `.k-dlg` `.kc-ss` `.kc-toast` `.k-glass`） | 半透明底 + 模糊 + 1px 外边 + 顶部 1px 内高光 + 影子 |
| 条 | 顶栏、面板头（`.kc-topbar` `.kc-panel-header`） | 同上，但不要大影子 |

玻璃的参数是 token（`design/tokens.json`，生成到 `tokens.css`）：

| token | Graphite | 减少透明度 | Console |
| --- | --- | --- | --- |
| `glass-bg` | `rgba(44,46,51,0.74)` | `bg-400`（实色） | `bg-400` |
| `glass-blur`（backdrop-filter） | `blur(24px) saturate(1.7)` | `none` | `none` |
| `glass-highlight`（顶部 1px 内高光） | `rgba(255,255,255,0.16)` | `rgba(255,255,255,0.06)` | 透明 |
| `glass-edge`（外边） | `rgba(255,255,255,0.10)` | `line-100` | `line-100` |
| `glass-shadow` | `0 18px 48px rgba(0,0,0,0.5), 0 2px 10px rgba(0,0,0,0.35)` | 同左 | 同左 |
| `group-bg`（工具条一组的胶囊底） | `rgba(255,255,255,0.05)` | 同左 | 透明 |

**减少透明度**：设置里的开关（「菜单 › 外观」）或系统的 `prefers-reduced-transparency`，任一开着，玻璃变成 `bg-400` 实色、没有模糊（`data-transparency="reduced"`）。
Console 本来就没有玻璃，这个开关对它无效。

## 同心圆角

圆角是主题里的 token，分四档，**内层 = 外层 − 内边距**，这样嵌套的圆角看起来是同一个圆心：

| token | Console | Graphite | 用在哪 | 推导 |
| --- | --- | --- | --- | --- |
| `radius-panel` | 0 | 16 | 面板外框、对话框、搜索窗 | 最外层，自定 |
| `radius-overlay` | 10 | 14 | 菜单、下拉列表、告警弹出 | 浮在内容上，比面板小一点，自定 |
| `radius-control` | 7 | 10 | 按钮、输入框、数字框、下拉触发、分段、标签页、工具条钮 | 面板 16 − 工具条内缩 6 |
| `radius-inner` | 5 | 8 | 菜单项、分段的选中块、下拉选项、提示条、小按钮 | 浮层 14 − 菜单内边距 6；控件 10 − 分段内边距 2 |

Console 的方角（面板 0）与现有的 10 / 7 / 5 不动。面板的内容（画布、表格）被外框裁成圆角（`overflow: hidden`），不在内容上另画。
角括号是方角的签名，圆角外框上改成一圈橙色细线表示焦点。

## 工具条的分组胶囊

Apple 的做法：工具条按用途分组，**同一组共用一块背景**，不混图标与文字。样式层给了 `.kc-tool-cluster`（Graphite 下 `group-bg` 底、控件档圆角、组内钮用内层档）。
main 上工具条还没有按用途分的组（#358 在做）：#358 合并后给每组加这个类名即可，这个 PR 不碰工具条的结构。

## 加一个新主题或改参数

1. 在 `design/tokens.json` 的 `color.themes` 里加主题，给每个主题化的 token 一个值（`scripts/sync-tokens.mjs` 缺值会报错，不静默）。
2. 改 token 值，不改组件；要新增「哪个元素用玻璃」，在 `src/styles/graphite.css` 加选择器。
3. 跑 `pnpm exec playwright test e2e/theme.spec.ts --ignore-snapshots`：切换、玻璃、减少透明度、圆角、Console 不变。
