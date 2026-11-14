# 字号、字体与间距

三张表：**字号表**（9 档）、**字体角色表**（7 个字体变量各管什么）、**间距刻度**（含左右对齐线）。
表的权威在 `design/tokens.json`（`type.scale`、`type.families`、`spacing`），经 `scripts/sync-tokens.mjs` 生成到 `packages/ui/src/tokens/tokens.css`；本页是读者版。
`pnpm lint:structure` 里的 `scripts/check-typography.mjs` 守这三张表：CSS 与组件里写数字字号、字面字体族、不在刻度上的 padding / margin / gap 都不过（规则见文末）。

两个主题共用同一张字号表。Graphite 只在 `src/styles/graphite.css` 里调整「哪里用哪一档、字重与留白放松多少」，不另立字号。

出处读取日期 2026-10-18。只参考行为与外观，不抄代码。

- OpenMarket：线上实测（Claude 从其样式表与计算样式读出）。
- Apple：Human Interface Guidelines · Typography <https://developer.apple.com/design/human-interface-guidelines/typography>（macOS 的内置字号表）与 Layout <https://developer.apple.com/design/human-interface-guidelines/layout>（视图边距）。
- 设计稿：[`design/katana-console/project/`](../../design/katana-console/project) 里的 `typography.md`、`pixel.md`、`layout.md`、`readability.md` 与组件卡（LCD 与点阵标签的尺寸、字体）。
- TradingView：只对照过表格与工具条的疏密，没有字号数值可引（待核对）。

## 字号表

一档 = 字重 / 字号 / 行高（+ 字距）。CSS 里 `font: var(--text-档) var(--font-角色)` 一次取全；只要字号用 `font-size: var(--text-档-size)`；
有字距的档另有 `--text-档-tracking`。需要不同字重或行高时，在 `font` 之后单独覆盖那一项（别改字号）。

| 档 | 字重 / 字号 / 行高 | 字距 | 用在哪 | 出处 |
| --- | --- | --- | --- | --- |
| `display` | 400 / 28 / 32 | −0.01em | 大数读数：报价、统计面板与分析组件的大数。每个面板最多一处 | OpenMarket 报价大数 28px；Brass Hands「一个主角」 |
| `title` | 600 / 15 / 20 | — | 对话框标题、面板空态与欢迎页的标题、搜索输入、卡片主数 | Apple macOS Title 3 = 15pt |
| `body` | 400 / 13 / 18 | — | 设置、表单、对话框、菜单、对话与说明段落、输入框 | Apple macOS Body = 13pt；行高取 18 给汉字留气 |
| `data` | 500 / 12 / 16 | — | 密集数据与控件：表格行与表头、图例、工具条与标签页的字、按钮、下拉、分段、列表行 | OpenMarket：几乎全部文字 Inter 11–12px / 行高 16 / 字重 500，靠灰度而不是字号分层 |
| `caption` | 400 / 11 / 16 | — | 说明：注脚、提示、单位、次要信息、小标签与徽标的文字（ink-300） | OpenMarket 11 / 16；Apple Subheadline 11pt；汉字最小 11px（readability） |
| `micro` | 600 / 10 / 12 | +0.06em | 极小标签：分组小标题、徽标、快捷键方块、计数。大写拉丁与短汉字，不放长句 | OpenMarket 极小标签 9px / 600 / +0.06em；汉字不低于 10px |
| `lcd` | 500 / 16 / 20 | +0.1em | LCD 读数的数字（`font-lcd`） | 组件卡 `lcd-md` |
| `num-sm` | 400 / 10 / 12 | — | 图表的小数字（`font-mono`）：坐标轴刻度、图上直接标的数值 | dataviz.md §3；组件卡轴字 9px，汉字混排不低于 10px 取 10 |
| `display-dense` | 700 / 36 / 32 | −0.01em | 密排大字（`font-display`）：一个面板里唯一的签名大数（分析组件的「可开数量」） | signature.md（设计稿 800，随应用打包的 Barlow Condensed 只有 600 / 700，取 700） |
| `tag` | 500 / 9 / 12 | +0.12em | 点阵标签（`font-dot`）：LCD 标题、型号、账户牌，≤ 8 个大写字母 | 组件卡 `tag`；pixel.md §3 |
| `tag-md` | 500 / 12 / 16 | +0.08em | 点阵标签大档：面板状态牌、账户短码、风险看板名称；汉字回退方舟像素 12，取整数倍 | 组件卡 `tag-cn`；pixel.md §2 |

选档的顺序：先看是不是 LCD 读数或点阵标签（`lcd` / `tag` / `tag-md`，各自的档）；再看是不是表单、菜单、对话框一类要读的文字（`body` / `title`）；
其余密集区一律 `data`，辅助信息 `caption`，极小标签 `micro`。

**两条取舍：**

1. 密集区取 OpenMarket 的 11–12px，表单与菜单取 Apple 的 13px。所以同一个窗口里表格行是 12、旁边的设置行是 13，这是有意的两种密度，不是不一致。
2. `data` 的字重是 500（OpenMarket 如此）。以前自选列表、数据表、日志、告警、对象列表等单元格是 400，现在跟 `data` 走 500：这是一次可见的变化，数字在深色底上略重；要退回，只改 `.kc-wl-pair` 等几处的 `font-weight`，不动字号表。

### 旧数值怎么归档

以前 CSS 里写过的字号（含 `11.5 / 12.5 / 10.5 / 9.5`）全部归到上面的档：

| 旧 | 归到 |
| --- | --- |
| 28 | `display` |
| 14.5 – 19 | `title` |
| 13 – 14 | `body` |
| 12.5 | 表单、菜单、对话框里 → `body`；其余 → `data` |
| 12 | `data`（点阵字体 → `tag-md`） |
| 11.5 | 字重 500 / 600 → `data`；其余 → `caption` |
| 11 | `caption` |
| 10.5 | 字重 ≥ 600 → `micro`；其余 → `caption` |
| ≤ 10 | `micro`（点阵字体 → `tag`） |

字重 700 在 `micro` / `title` / `tag` / `display` 上并入该档的字重；这几处的粗细因此略有变化。Graphite 以前自己的一套 `--t-*` 变量并进了这张表，不再有第二套。

画在画布上的文字（盘口、热力图、逐笔、K 线面板的格子）不读 CSS，经 `src/panels/kit/canvas-font.ts` 的 `canvasFont(element, 档, 角色)` 取同一张表的字号与字体角色；用户能在设置里调字号的面板（逐笔、买卖盘口、全部价格）只取字体角色，字号用用户填的。

## 字体角色表

七个字体变量，每个有一个角色和允许出现的文件（`where`）。组件与样式表里不写字面字体族，只写 `var(--font-角色)`；用在不属于它的地方，检查不过。

| 变量 | 角色 | 字体 | 允许出现 | 现状 |
| --- | --- | --- | --- | --- |
| `font-sans` | 界面文字：标题、正文、按钮与控件文字、表头、说明 | Inter（拉丁），汉字回退苹方 / 微软雅黑 / Noto Sans SC | `src/` 全部 | 随应用打包；数字靠 `tabular-nums` 对齐 |
| `font-mono` | 等宽：要按位对齐的数字列、代码、日志与对话里的命令 | JetBrains Mono，汉字回退 Maple Mono NF CN / 更纱 | `src/` 全部 | 随应用打包 |
| `font-display` | 压缩标题：品牌标记、密排大字与将来的大屏标题；不给正文 | Barlow Condensed，汉字回退得意黑 | `src/styles/shell.css`、`src/styles/analysis.css` | 顶栏的 K/ 标记，和分析组件的密排大字 |
| `font-lcd` | LCD 读数：回放时刻、延迟、百分比这类硬件读数的数字 | DM Mono | `src/ui/ui.css`、`src/styles/analysis.css`（分析组件的读数与悬停窗）、`src/styles/equity-curve.css`（权益曲线提示窗里的数） | 在用 |
| `font-wide` | 宽体：图与面板的大写标题、分段按钮（Precision Instrument UI，目前只有 SeriesExplorer 用，#1931） | Michroma（SIL OFL 1.1，© 2011 The Michroma Project Authors；2026-11-14 取自 Google Fonts，子集到拉丁后转 woff，许可全文 `packages/ui/src/fonts/michroma-ofl.txt`），汉字回退 Noto Sans SC | `packages/ui/src/theme/series.css` | 暂定义在 `packages/ui/src/theme/fonts.css`，待令牌线程搬进 `design/tokens.json` |
| `font-dot` | 点阵标签：型号、状态牌、账户短码这类固定位置的短词 | Doto，汉字回退方舟像素 12 | `src/ui/ui.css`、`src/styles/panel.css`、`src/styles/risk-board.css` | 在用；**字体文件还没随应用打包，现在回退到等宽字体** |
| `font-seg` | 七段数码管：纯数值硬件读数的可选样式；不放金额 | DSEG7 Classic | `src/ui/ui.css` | **预留**：没有组件在用，用户还没定回放控制条要不要换七段；字体未打包 |
| `font-led` | LED 点阵字：顶栏时钟这类「活的」读数 | Sixtyfour | `src/ui/ui.css`、`src/styles/shell.css` | **预留**：顶栏市场时钟还没做；字体未打包 |

#372 以前有 7 个变量没人用（`font-seg`、`font-dot-5`、`font-dot-micro`、`font-dot-16`、`font-dot-display`、`font-led`、`font-led-narrow`）。
按设计稿的组件卡判断：点阵标签的几档尺寸并进字号表（`tag` / `tag-md`），`font-dot` 现在有人用；`font-dot-5`、`font-dot-micro`、`font-dot-16`、`font-dot-display`、`font-led-narrow` 是同一字体的尺寸变体或没有对应组件，**删掉**；
`font-seg`（LCDReadout 的 `seg-xl`）与 `font-led`（StatusBar 的 `led-md`）设计稿里有组件、产品里近期会做，**保留并标预留**。预留的角色必须写明原因；一旦有地方引用，检查会要求去掉预留标记，反过来没人引用又没标预留的，检查要求删掉。

## 间距刻度

4px 基准：`0 · 2 · 4 · 6 · 8 · 12 · 16 · 20 · 24 · 32`。`padding` / `margin` / `gap` 只许取刻度里的值（负的刻度值可以）。

| token | 值 | 用在哪 |
| --- | ---: | --- |
| `space-hair` | 2 | 小档：同组工具条钮之间的缝、组内贴边 |
| `space-1` | 4 | LED 之间、刻度间距、文字与图标 |
| `space-dense` | 6 | 小档：密集区的单元格与控件内距（工具条钮、表格单元格、图例行） |
| `space-2` | 8 | 单元格内距、控件间距、列表行间距 |
| `space-3` | 12 | 面板内距、面板之间的缝 |
| `space-4` | 16 | 顶栏 / 底栏横向内距、弹出层内距 |
| `space-5` | 20 | 设置行之间、分组之上的留白 |
| `space-6` | 24 | 分区之间 |
| `space-8` | 32 | 大屏模式下的面板缝 |

2 与 6 不在 4 的倍数上，是**有意的小档**：OpenMarket 实测面板内距 6、图标钮内距 2–6，密集数据区放不下 4 / 8 的跳变。除这两档，其余都是 4 的倍数。
本次把全站 159 处不在刻度上的值取整到最近的刻度（13 → 12、10 → 8 或 12、14 → 16、5 → 4 或 6 等），按周围元素的上下文选方向，没有改组件结构。

### 左右对齐线

`inset-x` 是一条竖线：**顶栏、面板标题栏、工具条、标签页条与面板内容（列表行、表单、图例）的左右内边都取它**，所以标签页、工具条、面板内容的左边缘落在同一条线上。

| 主题 | `inset-x` | 理由 |
| --- | ---: | --- |
| Console | 8 | 密 |
| Paper | 8 | 同 Console |
| Graphite | 12 | Apple 的视图边距更松 |

以前 Graphite 自选列表两端留 16、顶栏 12、工具条 8，三条线各不相同；现在自选列表的第一列左内边、最后一列右内边取 `inset-x`，与标题栏、顶栏同线。
中间的列间距仍是 `col-gap` / `col-gap-num`（8 / 12，见 readability §3）。

## 检查

`node scripts/check-typography.mjs`（并入 `pnpm lint:structure`，单测 `scripts/check-typography.test.ts`）：

1. **字号**：CSS 里 `font-size` 或 `font` 简写带数字字号不过；组件里 `fontSize: 数字`、画布 `font` 字符串里写 `Npx` 不过。
2. **字体族**：CSS 与组件里的字面字体族不过（`@font-face` 声明字体文件处除外）。
3. **字体角色**：`var(--font-X)` 的 X 必须在 `type.families` 登记；只能出现在它的 `where` 里；没人引用的必须标 `reserved`。
4. **间距**：`padding` / `margin` / `gap` 的 px 值不在刻度上不过；组件里 style 对象同样查。
5. **档位引用**：`var(--text-X…)` 的 X 必须是字号表里的档，`-tracking` 只有带字距的档才有。

例外写在 `scripts/typography-allowlist.json`，每条要写规则、文件、匹配的文字和理由；对不上任何一处的条目算过期、检查失败。现在只有一条：
`src/styles/base.css` 里 `.kc-visually-hidden` 的 `margin: -1px`（视觉隐藏的标准写法，不是版面间距）。

画布里的 `.ts` 绘图代码（K 线、盘口的格子）不在检查范围：它们取字号走 `canvasFont`，没有静态的方式分辨「字号」与「像素坐标」。
