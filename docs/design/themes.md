# 主题、玻璃与排版

KATANA 有两个主题：**Graphite**（默认，纯中性灰的深黑，Apple 的玻璃与排版）和 **Console**（暖黑，一行没动）。
默认主题 2026-11-11 用户定为 Graphite（#1775：「不要现在黄色」「石墨没问题」）；同日把 Graphite 的信号色换成油画颜料的颜色（「参考油画」）：提示是土黄 `#d6a548`、涨与成功是铬绿 `#5fae8c`、跌与错误是玫瑰茜红 `#f2607c`，强调色赭石 `#d97757` 不动；蓝不作强调色，买卖盘的蓝橙对与联动组 B 的蓝是功能色，这一轮没动。
用户 2026-10-17 定的：冷灰中性暗色，结合 Apple 新设计标准（#370）；后来补充：底色往 Codex 的纯黑靠，强调色用 Claude 的橙，**不要处处圆角，他喜欢的是 Apple 的排版，不是圆角**。
Paper（浅色）还没做。切换在「设置 › 外观」，跟账户走（个人偏好 `appearance`，所有工作区和标签页共用）。

## 怎么切，切的是什么

- 根节点 `data-theme="console|graphite"`；`data-transparency="reduced"` 表示玻璃退成实色（设置里的「减少透明度」或系统的 `prefers-reduced-transparency`，任一开着）。
- 根节点 `data-updown="intl|cn"`：涨跌颜色（#456，决策记录 0019；没选过时根节点是 `intl`，A 股看板给自己那一块写 `cn`），`cn` 下 `tokens.css` 互换 `pnl-up/pnl-down`、面积版与发散色阶的深浅档（KatanaUI `packages/tokens/scripts/sync-tokens.mjs` 的 `UPDOWN_SWAPS`）；表示涨跌、买卖的 CSS 读 `--pnl-*`，不读 `--signal-green/red`（错误色，不换），`src/styles/appearance.test.ts` 扫。
- 颜色、圆角、玻璃都是 `@katana-ui/tokens` 的 `tokens.json` 生成的 CSS 变量（`@katana-ui/tokens/tokens.css`）。**切换只换变量**：组件不重排、不重建。
- 画在画布上的图表读不到变量的变化：它订阅 `useThemeRevision()`，主题变了再读一遍变量、`applyOptions`，**引擎和画布元素还是原来那个**
  （`e2e/theme.spec.ts` 里 `theme-switch` 给画布元素打记号，切完记号还在）。画在 Worker 里的面板同理，下一帧重读。
- 组件里不写颜色字面量：颜色一律取 token；Graphite 下「哪个元素用哪个 token、排版怎么放松」在 `src/styles/graphite.css`（样式层），Console 的样式表没有为它改过一行行为。

出处（2026-10-17 读取，只参考行为与外观，不抄代码）：

- Apple「Adopting Liquid Glass」<https://developer.apple.com/documentation/technologyoverviews/adopting-liquid-glass>：
  玻璃只给控件与导航的功能层，内容层不用；工具条按用途分组、同组共用背景；开了「减少透明度」玻璃要退化。
- Apple 的排版（Human Interface Guidelines · Typography、Layout <https://developer.apple.com/design/human-interface-guidelines/typography>）：字号层级清楚，靠字重与灰度分层而不是边框；留白有节奏；分组靠留白与细分隔线。
- TradingView 的主题开关：网页版在左上角按钮的下拉菜单里 <https://in.tradingview.com/support/solutions/43000478062>，手机版在设置里 <https://in.tradingview.com/support/solutions/43000506669>。
  我们照它放在左上角的「菜单」里（跟「声音」同一层）；多一个「减少透明度」，所以开一个小对话框。OpenMarket 的界面里没有主题入口（实测）。
- OpenMarket 实测：浮层是半透明的（`rgba(37,38,44,0.85)`）、分隔线是白 8%；强调色实测是 `rgb(217,119,87)` = `#d97757`。
- Codex（chatgpt.com/codex 深色，用户浏览器里实测，主会话转述）：页面底 `#000000`，面层 `#212121` / `#303030`，主文字 `#ffffff`，次文字 `#cdcdcd`，弱文字 `#5d5d5d`，分隔线白 5% 与 15%；**纯中性灰（R=G=B），不带蓝**。

## 色板

层次：地面（窗口背景、面板之间的缝）取 `bg-000`（纯黑），面板的内容层（图、表、盘口）是 `bg-100`，面板头与顶栏是 `bg-300` 之上的玻璃，浮层 `bg-400`。
底色起点是 `#000 #0a0a0a #121212 #171717 #232323`，实际取值都**不比它亮**（用户要「更深」）；R=G=B。

**层次用 OKLCH 明度判断，不用 WCAG 对比度。** 底色接近纯黑时，WCAG 对比度被分子分母里的常数 0.05 压住（#000 对 #070707 只有 1.04，却是肉眼分得清的两层），1.12 的门槛在黑端不合理。
改用 OKLab 明度 L，要求相邻层 ΔL ≥ 0.03（`src/styles/appearance.test.ts` 逐层断言，也断言 R=G=B 与不超过起点组的亮度）：

| 层 | Graphite | OKLCH L | 相邻 ΔL | Console L |
| --- | --- | ---: | ---: | ---: |
| bg-000 | #000000 | 0.000 | — | 0.149 |
| bg-100 | #070707 | 0.129 | 0.129 | 0.187 |
| bg-200 | #0d0d0d | 0.159 | 0.031 | 0.197 |
| bg-300 | #141414 | 0.191 | 0.032 | 0.223 |
| bg-400 | #202020 | 0.244 | 0.052 | 0.258 |

（Console 的相邻 ΔL 是 0.038 / 0.010 / 0.026 / 0.035，bg-100→200 一档只有 0.010，「层次不清」就在这里。）

- ink 在面板主体（`bg-300` `#141414`）上：ink-100 `#ffffff` 18.4:1（≥ 12）、ink-200 `#cdcdcd` 11.6:1（≥ 8）、ink-300 `#a0a0a0` 7.0:1（≥ 5）、ink-400 `#6e6e6e` 3.6:1（< 4.5，装饰层，不当文字用）。
- 信号色（2026-11-11 换成油画颜料的颜色，#1775）在 `bg-300` 上：土黄 `#d6a548` 8.19:1、铬绿 `#5fae8c` 6.95:1、玫瑰茜红 `#f2607c` 5.91:1。红没有用更暗的茜红（`#d2585f`）：它离强调橙太近，在抬起的表单底色 `#272727` 上对比度也只有 3.77；`#f2607c` 在那上面是 4.79。用同一把尺子（CIE76，Machado 2009 的 deutan 矩阵）比：新红对橙 30.6（原来 36.4）、红绿在 deutan 下 13.0（原来 19.2），都比原来近，没有再用下一句里的算法重算，待核对。原来的值是绿 `#3fd6a0`、红 `#ff4d70`（偏玫红）：原先 `#ff5f72` 与新强调橙 `#d97757` 在正常视力下 ΔE 只有 9.2，红往玫红挪到 11.0；红绿在红绿色觉（deutan）下 ΔE 9.7。
- 强调橙：Graphite 的 `signal-orange` 改成 `#d97757`（Claude 的橙；`#d97757` 对 `#141414` 5.9:1，作文字也够）；`signal-orange-dim` 重新派生（橙 32% 叠在 bg-300 上 = `#533429`）；`glow-orange` 的发光色同步。Console 的橙（`#ff6a1f`）不动。
- 数据色（series / seq / bid-ask / pnl-area / dom-ocean）**两个主题用同一组值**：它们按深色面校验过，换色只会让同一个品种在两个主题里不是同一个颜色。

只列两个主题里值不同的 token（没列的两边相同：series-1…7、seq-100…600、bid / ask 及深浅、div-*-safe、pnl-*-area、dom-ocean-*）。「对 bg-300」是 WCAG 对比度（只对文字与图形色算）：

| token | Console | Graphite | Console 对 bg-300 | Graphite 对 bg-300 |
| --- | --- | --- | ---: | ---: |
| bg-000 | #0b0b09 | #000000 | — | — |
| bg-100 | #141311 | #070707 | — | — |
| bg-200 | #171511 | #0d0d0d | — | — |
| bg-300 | #1d1b18 | #141414 | — | — |
| bg-400 | #26231e | #202020 | — | — |
| line-100 | #2b2823 | #262626 | — | — |
| line-200 | #3a362f | #333333 | — | — |
| ink-100 | #ede6d6 | #ffffff | 13.82 | 18.42 |
| ink-200 | #b8b0a0 | #cdcdcd | 7.98 | 11.59 |
| ink-300 | #8f887a | #a0a0a0 | 4.89 | 7.04 |
| ink-400 | #4a453c | #6e6e6e | 1.81 | 3.61 |
| signal-orange（link-a、focus-ring、poc 引用它） | #ff6a1f | #d97757 | 6.00 | 5.90 |
| signal-orange-dim | #5c2e12 | #533429 | — | — |
| signal-amber | #ffc03a | #d6a548 | 10.52 | 8.19 |
| signal-green（pnl-up、div-pos、link-c） | #5bd36b | #5fae8c | 8.98 | 6.95 |
| signal-red（pnl-down、div-neg） | #ff5a5a | #f2607c | 5.61 | 5.91 |
| signal-blue（link-b、trade-between） | #4fa3ff | #5aa9ff | 6.56 | 7.50 |
| div-neg-200 / div-neg-100 | #b84646 / #5a2b2b | #a5464c / #4d2629 | — | — |
| div-pos-200 / div-pos-100 | #3b8a48 / #2a4a30 | #418269 / #1f3a30 | — | — |
| va | #2a2521 | #1a1a1a | — | — |
| chart-grid | #221f1b | #181818 | — | — |
| lcd-bg · lcd-fg | #0b0b09 · #ede6d6 | #000000 · #ffffff | 1.15 · 13.82 | 1.14 · 18.42 |

link-d、order-own、trade-outside 引用 signal-amber；series-other 引用 ink-400，chart-axis 引用 ink-300（#473），chart-crosshair 引用 ink-200，chart-bench 引用 ink-300，都跟着变。

### 数据可视化校验

用 dataviz 的 `validate_palette.js`，Graphite 的图表面 `bg-100`（`#070707`），暗色模式。

| 色板 | 结果 |
| --- | --- |
| series-1…7（categorical） | 全部通过：明度带、彩度、CVD 相邻 ΔE 9.8（deutan）、正常视力最差 21.7、对比 ≥ 3:1 |
| bid / ask、div-neg-safe / div-pos-safe（蓝 / 橙） | 全部通过：CVD 最差 25.7，正常视力 32.4 |
| signal-green / signal-red（pnl-up / down） | CVD deutan ΔE 9.7，正常视力 ≥ 30，对比 ≥ 3:1 通过；明度带不过（信号色按状态灯亮度定，不是分类色，Console 同样不过） |
| signal-orange（新） 对 signal-red | 正常视力 ΔE 11.0，未到 15：赤陶橙与红本来就近。强调橙只用在交互强调（选中、焦点、LED），不跟涨跌色同处编码，且红已往玫红挪；若要更远，需要用户改强调色 |
| pnl-up-area / pnl-down-area | 明度 0.68 略高于带上沿 0.67、CVD 7.2 警告（两个主题同值，面积色一直带符号 / 方向做次级编码） |
| seq-100…600（ordinal） | 单调、相邻 ΔL ≥ 0.06、单色相通过；**浅端对比 1.32 < 2 不通过**（Console 上 1.21；seq-100 是「没有量」的最暗一级，不靠它读数） |
| div-neg-200 / div-pos-200（热力色阶的饱和端） | CVD deutan ΔE 2.6 不过（Console 1.2）；换成 div-*-safe（蓝 / 橙）时全部通过 |
| div-neg-100 / div-pos-100（低饱和暗底） | 明度、彩度、CVD 不过（Console 同样不过）：它们只给格子染底，靠符号与数字读，不靠颜色 |

偏离起始建议色的理由：

1. 底色：用户给的 Codex 实测起点（纯中性灰、更黑）取代最初的偏蓝冷灰；层次判据从 WCAG 1.12 换成 OKLCH ΔL ≥ 0.03（理由见上）。
2. 绿 / 红：红绿色觉下要 ΔE ≥ 6，且红要离强调橙远一点，所以绿偏青、红偏玫红（2026-11-11 起是铬绿 `#5fae8c`、玫瑰茜红 `#f2607c`，原来是 `#3fd6a0`、`#ff4d70`）。
3. ink：按 12 / 8 / 5 : 1 在 `bg-300` 上重算（取 Codex 的 `#ffffff`、`#cdcdcd`），ink-400 留在 4.5 以下。
4. 数据色不换：理由见上。

玻璃上的文字：玻璃是 `rgba(32,32,32,0.72)` 叠在底下的内容上，最坏情形取决于底下是什么。底下是纯黑 / 图表底：ink-100 / 200 / 300 = 17.9 / 11.3 / 6.9 与 17.6 / 11.1 / 6.7；
底下是满饱和的橙色：10.6 / 6.7 / 4.1；底下是亮绿 K 线：8.7 / 5.5 / 3.3（ink-300 在这种极端下不到 4.5，所以浮层里的正文用 ink-200、说明用 ink-300 只放在没有 K 线的地方）。

## 玻璃（只在 Graphite）

照 Apple：玻璃只给浮在内容上的功能层与导航，**内容层（图表画布、表格、盘口、报告卡片）一律实色**。

| 层 | 哪些元素 | 做法 |
| --- | --- | --- |
| 浮层 | 菜单、下拉、右键菜单、弹出层、对话框、品种搜索、告警弹出、设置窗（`.k-pop` `.k-sel-pop` `.k-dlg` `.kc-ss` `.kc-toast` `.k-glass`） | 半透明底 + 模糊 + 1px 外边 + 顶部 1px 内高光 + 影子 |
| 条 | 顶栏、面板头（`.kc-topbar` `.kc-panel-header`） | 同上，但不要大影子 |

玻璃的参数是 token（`@katana-ui/tokens` 的 `tokens.json`，生成到 `tokens.css`）：

| token | Graphite | 减少透明度 | Console |
| --- | --- | --- | --- |
| `glass-bg` | `rgba(32,32,32,0.72)`（= bg-400 的中性灰） | `bg-400`（实色） | `bg-400` |
| `glass-blur`（backdrop-filter） | `blur(24px) saturate(1.7)` | `none` | `none` |
| `glass-highlight`（顶部 1px 内高光） | `rgba(255,255,255,0.16)` | `rgba(255,255,255,0.06)` | 透明 |
| `glass-edge`（外边） | `rgba(255,255,255,0.10)` | `line-100` | `line-100` |
| `glass-shadow` | `0 18px 48px rgba(0,0,0,0.5), 0 2px 10px rgba(0,0,0,0.35)` | 同左 | 同左 |
| `group-bg`（工具条一组的底） | `rgba(255,255,255,0.05)` | 同左 | 透明 |

**减少透明度**：设置里的开关（「设置 › 外观」）或系统的 `prefers-reduced-transparency`，任一开着，玻璃变成 `bg-400` 实色、没有模糊（`data-transparency="reduced"`）。Console 本来就没有玻璃，这个开关对它无效。

## 圆角（只在浮层与控件）

用户 2026-10-17：不要每个页面都是圆角，他喜欢的是 Apple 的排版，不是圆角。圆角仍是主题 token，但两套主题取值接近：

| token | Console | Graphite | 用在哪 |
| --- | --- | --- | --- |
| `radius-panel` | 0 | 0 | 面板、窗格、标签页条、工具条：**方角** |
| `radius-overlay` | 10 | 8 | 菜单、下拉列表、弹出层、对话框、搜索窗、提示条 |
| `radius-control` | 7 | 6 | 按钮、输入框、数字框、下拉触发、分段、工具条上的钮 |
| `radius-inner` | 5 | 4 | 菜单项、分段的选中块、下拉选项、小按钮 |

**文字按钮不做胶囊**（用户 2026-12-20：「很关键」）：能点的、带文字的东西——按钮、选择芯片、分段切换、标签筛选、顶栏状态钮、来源角标——一律 `radius-control`，里面再嵌一层的（分段的选中块）用 `radius-inner`；不用 `999px`、`var(--radius-pill)`，也不把圆角写成不小于高度一半的数。不可点的静态文字标签（预设里的指标名、状态提示、「内置」「已安装」角标）同样用小圆角，一个对话框里芯片是方的、标签是圆的会看着不齐。全圆只留给不带文字的和纯数字的：只有图标的圆钮、指示点、进度条与色带、数字角标，这些在样式规则里写一行 `/* 全圆例外：原因 */`。`scripts/check-shape.mjs`（`pnpm lint:structure` 里）扫 `src` 下的样式和组件，没写例外的全圆规则直接报错。

不再有「面板 16」那一档，也不讲同心推导。面板的角括号（焦点）、缝线、标签页条的样子跟 Console 一样。

## 排版（Apple，只在 Graphite，样式层）

只改 `src/styles/graphite.css`，不改组件结构。密集数据区（盘口、成交带、表格、列表里的 compact 模式）**不放松**——交易终端要密度。

- **字号**：用字号表的档（标题 `title` 15 / 600、正文 `body` 13 / 400、说明 `caption` 11 / 400，密集区 `data` 12 / 500，表在 [字号、字体与间距](typography.md)），Graphite 不再有自己的一套数；层级靠字重与灰度（ink-100 / ink-200 / ink-300）区分，不靠边框。分组标题用标题式写法（`text-transform: none`，不拉字距），不用全大写。
- **间距刻度**见 [字号、字体与间距](typography.md)（`--space-*`，4 的倍数，外加 2 与 6 两个小档）；同类元素间距一致；左右对齐线 `--inset-x` 在 Graphite 取 12。
- **行**：设置行 52 高、说明另起一行（灰、11）；菜单行 32、左右 12；对话框头 56、脚留 16 / 24；自选列表行 44、两端留 `--inset-x`（12）、列头 30；「外观」窗每行 20 的上下留白。
- **分组靠留白与细分隔线**（`line-100` 70%），少用边框盒子；同一组的控件共用一块底（工具条分组：`.kc-tool-cluster`）。
- **对齐**：标签左齐、数值右齐；列头与数值同侧；表格的列与列基线对齐（行高固定，文字垂直居中）。

体现在：外观对话框、菜单、设置窗、自选列表。

## 工具条的分组

Apple 的做法：工具条按用途分组，**同一组共用一块背景**，不混图标与文字。样式层给了 `.kc-tool-cluster`（Graphite 下 `group-bg` 底、控件档圆角、组内钮用内层档）。
main 上工具条还没有按用途分的组（#358 在做）：#358 合并后给每组加这个类名即可，这个 PR 不碰工具条的结构。

## 加一个新主题或改参数

1. 在 KatanaUI 的 `packages/tokens/src/tokens.json` 的 `color.themes` 里加主题，给每个主题化的 token 一个值（包里的 `sync-tokens.mjs` 缺值会报错，不静默），发新版本，再把本仓库依赖的提交号升过来。
2. 改 token 值，不改组件；要新增「哪个元素用玻璃」或「哪里放松排版」，在 `src/styles/graphite.css` 加选择器。
3. 跑 `pnpm exec playwright test e2e/theme.spec.ts`：切换、玻璃、减少透明度、圆角与排版、Console 不变。
