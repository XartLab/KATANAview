# Footprint（足迹图）实现级规格

对标 ATAS **Footprint Chart**（内嵌于主图的价格簇可视化），覆盖模式切换、簇内容/显示模式、配色方案、失衡（Imbalance）、过滤器、Additional Footprint 双足迹。KATANAview P0/P1 只做 fixture 回放，bar 数据来自 `orderflow-data.ts` 的 `FootprintBar`/`FootprintLevel` 生成器。

---

## 参数表

### A. 足迹类型（Footprint Content，四大类 + 子变体，来源 `footprint-blog` + `footprint-settings`）

| 参数名(English key) | ATAS语义 | 取值范围 | ATAS默认 | v1建议 |
| --- | --- | --- | --- | --- |
| `footprintContent` | 足迹簇的数据内容类型 | `Volume` \| `Trades` \| `Volume and Trades` \| `Volume and Delta` \| `Delta` \| `Centered Delta` \| `Bid × Ask` \| `Centered Bid × Ask` \| `Bid/Ask` \| `None` | 未文档化（博客称 Bid×Ask "最具信息量"，隐含默认倾向） | 做核心四类：`Volume`/`Trades`/`Bid × Ask`/`Delta`（对齐博客枚举的四个主菜单）；其余变体（Centered/组合型）标注 推断实现，作为同一数据源的显示变体，非独立数据管线 |
| `footprintContent.volume.variants` | Volume 菜单下 6 种子变体（博客提及"六种变体"但未逐一命名） | 6 种（未逐一列出） | — | 推断：不逐一还原全部 6 种未命名子变体，v1 只做 1 个代表性子变体（原始成交量柱），其余标注 不做，理由：文档未给出变体清单，无法逐一验收 |
| `footprintContent.trades` | 基于成交笔数（tick footprint） | — | — | 做 |
| `footprintContent.bidXAsk` | 双列显示主动买/主动卖成交量 | 两列布局 | — | 做（核心列，博客称"最具信息量"） |
| `footprintContent.delta` | 主动买卖量之差 | 单值，可正可负 | — | 做 |

### B. 显示模式（Display Modes，来源 `footprint-settings`）

| 参数名 | ATAS语义 | 取值范围 | ATAS默认 | v1建议 |
| --- | --- | --- | --- | --- |
| `displayMode` | 簇内数值的排布方式 | `Full Row` \| `Bid/Ask Profile` \| `Volume Profile` \| `Trades Profile` \| `Delta Profile` \| `Bid/Ask Ladder` \| `Positive/Negative Delta Profile` | 未文档化 | 做 `Full Row`（默认基线，逐档横排数字）+ `Bid/Ask Ladder`（左右分栏，视觉上与 DOM 的 Bid/Ask Ladder 列呼应）；其余 Profile 类变体标注 预留 schema（作为同一 bar 数据的替代渲染函数，接口预留但 P0 不接线） |
| `drawBorders` | 是否绘制簇单元格边框 | on/off | 未文档化 | 做：boolean toggle |

### C. 配色方案（Color Scheme，来源 `footprint-settings`）

| 参数名 | ATAS语义 | 取值范围 | ATAS默认 | v1建议 |
| --- | --- | --- | --- | --- |
| `colorScheme` | 簇底色的计算逻辑 | `Delta` \| `Solid` \| `Volume Proportion` \| `Trades Proportion` \| `Bid/Ask Volume Proportion` \| `Heatmap by Volume` \| `Heatmap by Trades` \| `Heatmap by Delta` \| `None` | 未文档化 | 做 `Delta`（默认基线，红绿双色表达买卖压力）+ `Heatmap by Volume`（复用 `heatmap-depthmap.md` 的配色资产）；其余标注 预留 schema |
| `backgroundOfFootprint` | 足迹区域整体背景色 | 颜色选择器 | 未文档化 | 做 |
| `mainColor` | 主色（用于 Solid/无差异化场景） | 颜色选择器 | 未文档化 | 做 |
| `bidColor` / `askColor` | 买/卖方向专属色 | 颜色选择器 | 未文档化（推断对齐平台惯例：买绿卖红或反之，需用户样本确认） | 做，v1 先用 `--term-up`/`--term-down` token |
| `heatmapUpperCutoffPct` | Heatmap 配色下的最大值截断百分比 | 0-100 | 未文档化 | 做：数字输入，联动 D 节色阶渲染 |
| `heatmapContrast` | Heatmap 配色对比度 | 数值范围未文档化 | 未文档化 | 做：滑杆，推断范围 0-100 |

### D. Additional Footprint（第二足迹，来源 `footprint-settings`）

| 参数名 | ATAS语义 | 取值范围 | ATAS默认 | v1建议 |
| --- | --- | --- | --- | --- |
| `additionalFootprint.enabled` | 是否在同一图表上叠加显示第二个足迹（不同 Content/Mode/Color Scheme 组合） | on/off | off | 做：boolean toggle，开启后并排渲染两套簇（各自独立 content/mode/colorScheme 配置） |
| `additionalFootprint.content` / `.mode` / `.colorScheme` / `.styling` | 第二足迹的独立配置项，结构与主足迹一致 | 同 A/B/C 节 | — | 做：复用主足迹的配置组件，作为第二实例 |

### E. Bid/Ask Imbalance（失衡高亮，来源 `footprint-settings`）

| 参数名 | ATAS语义 | 取值范围 | ATAS默认 | v1建议 |
| --- | --- | --- | --- | --- |
| `imbalance.enabled` | 是否启用失衡高亮 | on/off | 未文档化（推断默认开启，因文档直接给出默认阈值暗示功能常开） | 做 |
| `imbalance.rate` | 失衡阈值：比较某价位 Bid 量与其上一价位 Ask 量的比值，超过此百分比视为失衡 | 百分比 | **150%**（文档明确给出） | 做，精确还原 150% 默认值，允许用户调整 |
| `imbalance.bidColor` / `.askColor` | 失衡高亮的买/卖方向配色 | 颜色选择器 | 未文档化 | 做 |
| `imbalance.volumeFilter` | 参与失衡计算的最小成交量过滤 | 数字 | 未文档化 | 做：数字输入 |
| `imbalance.minimumDifference` | 触发高亮所需的最小绝对差值（避免小额噪音触发） | 数字 | 未文档化 | 做：数字输入 |
| `imbalance.ignoreZeroValues` | 是否忽略某一侧为零的价位（避免除零/无穷比例误判） | on/off | 未文档化 | 做 |
| `imbalance.boldText` | 失衡数值是否加粗显示 | on/off | 未文档化 | 做 |

### F. 过滤器（Filters，来源 `footprint-settings`）

| 参数名 | ATAS语义 | 取值范围 | ATAS默认 | v1建议 |
| --- | --- | --- | --- | --- |
| `filters.types` | 可用过滤器类型 | `Bid` \| `Ask` \| `Volume` \| `Trades` \| `Relative Volume（占最大成交量百分比）` \| `Relative Trades（占最大笔数百分比）` | — | 做全部六类作为独立可开关的过滤规则 |
| `filters.threshold` | 每类过滤器的触发阈值 | 数字/百分比 | 未文档化 | 做：每类过滤器独立数字输入 |
| `filters.backgroundColor` / `.textColor` | 命中过滤条件的单元格配色 | 颜色选择器 | 未文档化 | 做 |

### G. Footprint 面板顶部工具条 / 图表通用（推断部分，来源 footprint-blog 交互描述 + 需与 dom-ladder 一致的产品规则）

| 参数名 | ATAS语义 | 取值范围 | ATAS默认 | v1建议 |
| --- | --- | --- | --- | --- |
| `barTimeframe` | 足迹 bar 的聚合周期（时间/成交量/tick 计数等 bar 类型，文档未在本次抓取范围内详述具体 bar 类型清单） | 未文档化 | 未文档化 | 推断：沿用 kd-feed 现有 bar 生成节奏，不新增 bar 类型选择器，理由：文档未提供，且当前 fixture 架构以固定周期驱动 |
| `pocHighlight` | 最大成交量价位（POC，Point of Control）高亮（博客提及"默认高亮最大簇"，未给出具体参数名） | on/off | 推断：默认开启（"By default, ATAS highlights the largest clusters within a candle"） | 做：单值高亮当前 bar 内最大 level，边框加粗或描边 |
| `fontsColorsStatsGradients` | 博客笼统提及"可自定义字体、颜色、统计、渐变"，未逐项拆解为独立参数 | — | — | 已在 B/C 节拆解为具体项，此行仅作交叉引用备注，不重复建模 |

---

## 交互枚举

1. **在已打开的图表上按 `Shift+K`** → 激活/切换足迹模式（文档原话："The footprint mode is activated on an open chart using the Shift+K key combination"）。
2. **鼠标拖拽时间轴（time scale）** → 同样可切换足迹模式（"or by dragging the mouse over the time scale"）。
3. **鼠标滚轮在图表上滚动** → 同样可用于激活/切换足迹类型（"You can also use the mouse wheel for activation"）。
4. **点击左侧足迹类型菜单（Shift+K 后弹出）** → 在 `Volume`/`Trades`/`Bid × Ask`/`Delta` 四大类间切换，每类下另有子变体二级菜单。
5. **按 `Ctrl+S`** → 打开图表设置管理器，落在 **Clusters Settings** tab（即本文 footprint-settings 的全部参数入口）。
6. **勾选 Additional Footprint 开关** → 图表上并排渲染第二套独立配置的足迹簇。
7. **调整 Imbalance Rate 数值** → 实时重新计算全部可见 bar 的失衡高亮（阈值默认 150%，即某价位 Bid 量 ≥ 上方价位 Ask 量的 1.5 倍时高亮）。
8. **鼠标悬停单个簇格** → 推断：显示 tooltip 展示该价位的完整买卖量/笔数/Delta 明细（文档未直接描述 tooltip 内容，但"complete information about purchases and sales at each price level"暗示存在详细信息展示层，标注 推断）。
9. **点击/框选某个 bar 的足迹区域** → 推断：可能触发选中态高亮或复制（文档未描述，标注 推断，v1 不实现选中态，仅做 hover tooltip）。
10. **切换 Filters 中某类过滤器开关** → 命中条件的单元格立即应用指定背景色/文字色，不改变底层数据，仅视觉高亮。
11. **拖拽调整字体大小/簇宽度**（博客提及可自定义字体但未描述具体交互控件类型）→ 推断为设置面板内的数字输入/滑杆，非直接图表拖拽。

---

## 状态模型

| 状态 | 触发条件 | 视觉要求 |
| --- | --- | --- |
| **empty** | 尚无 bar 数据（图表刚挂载） | 显示骨架屏柱状占位（灰色矩形序列），设置入口 disabled |
| **loading** | fixture footprint 生成器初始化中 | 显示 spinner，不渲染假数据 |
| **fixture playback（默认态）** | 正常运行，bar 由 `genFootprint`/`advanceFootprintBar` 驱动 | 顶部「FIXTURE PLAYBACK」徽章常驻；bar 随 kd-feed 主时钟推进，当前未收盘 bar 有"进行中"视觉标记（如边框虚线） |
| **live** | 预留态，S1 真实数据接入 | 徽章变绿「LIVE」，不实现 |
| **paper** | 预留态 | 不实现 |
| **disconnected** | kd-feed 心跳丢失 | 最后一根 bar 冻结，整体图表叠加半透明遮罩 |
| **locked trading** | Footprint 本身不含交易列，此状态对本面板不适用，但若面板内嵌"从图表交易"入口（Chart Trader 联动）则该入口必须遵循全局锁定规则 | 若存在交易入口图标，其状态与 `dom-ladder.md` 的 locked trading 一致 |
| **position open / orders open** | 若 Chart Trader 联动开启，当前 bar 上叠加显示仓位入场线/挂单线 | 入场价位线以特殊颜色横穿整个足迹图，标注价格与方向 |
| **replay** | 用户回看历史 bar | 顶部追加「REPLAY」子文案，历史 bar 只读不可"交易"，可继续滚动查看但工具条锁定 |

---

## 验收标准

1. `Shift+K` 按下后 ≤ 150ms 内足迹类型切换菜单出现在左侧（键盘事件到菜单 DOM 挂载的时间差，用 Performance mark 验证）。
2. 四种核心足迹类型（Volume/Trades/Bid×Ask/Delta）切换后，每种类型下同一根 bar 的总成交量数字必须一致（即切换类型不应改变底层数据，只改变呈现），用断言对比 `summarizeFootprintBar` 返回值在四种视图下相同。
3. Imbalance Rate 默认值精确等于 150%，用单元测试验证初始 state。
4. 修改 Imbalance Rate 数值后，全部可见 bar 的失衡高亮在 ≤ 200ms 内重新计算完成（从 input change 事件到 DOM class 更新的时间差）。
5. Additional Footprint 开启后，两套足迹并排渲染且互不干扰彼此的 Content/Mode/ColorScheme 配置（独立切换互不影响，各自切换 3 次验证隔离性）。
6. POC（最大成交量价位）高亮必须精确对应当前 bar 内 `levels` 数组中 volume 最大的那一档，允许并列最大值时全部高亮（边界情况测试：构造两档等量的 fixture bar，验证两档同时高亮）。
7. Filters 中任一类过滤器（Bid/Ask/Volume/Trades/Relative Volume/Relative Trades）命中判定必须与其阈值输入框数值联动，修改阈值后重新渲染高亮结果，不遗漏边界值（等于阈值本身是否命中需在代码中明确 ≥ 或 >，并在测试中覆盖等于阈值的用例）。
8. Draw Borders 开关切换后，簇单元格边框的 `border-width` 从 0 变为非 0（或反之），用 `preview_inspect` 断言 computed style。
9. 顶部「FIXTURE PLAYBACK」徽章在本面板同样 100% 时间可见，不可通过任何设置项隐藏（与 dom-ladder.md 验收标准 3 同规格复用）。
10. 30 分钟 soak：footprint 面板在 fixture playback 下持续运行 30 分钟，t=0/10/20/30 分钟截图 4 张，验证 bar 数量随时间单调增加且无渲染错乱（重叠/消失的 bar）。
11. 断连状态下，最后一根 bar 保持完整可读（非裁切），遮罩透明度同 dom-ladder.md 标准（0.4-0.7）。
12. 标记"不做"（Volume 6 子变体除代表性 1 种外的其余变体、Profile 系列显示模式除 Full Row/Bid-Ask Ladder 外的其余 5 种）不得在设置面板出现可点击入口，只可整体作为"更多模式（即将推出）"的单一禁用占位项，不逐项列出（避免误导用户以为逐项可用）。

---

## 文档出处

- `https://atas.net/blog/how-footprint-charts-work-footprint-modes-and-what-they-are-for/` — 提供四大足迹类型枚举（Volume/Trades/Bid×Ask/Delta）、激活方式（Shift+K/拖拽时间轴/滚轮）、Ctrl+S 打开 Clusters Settings、POC 默认高亮行为、Cluster Search/Cluster Statistic 指标引用、Market Replay 练习建议。
- `https://help.atas.net/en/support/solutions/articles/72000606631-footprint-settings` — 提供 Footprint Content 完整取值枚举、Display Modes 七种取值、Color Scheme 九种取值、Additional Footprint 结构、Bid/Ask Imbalance 全部参数（含 150% 默认阈值）、Filters 六种类型。

---

## 文档没有的(需用户手感样本)

- Volume 菜单下 6 种未命名子变体的具体形态（文档只说"六种变体"，无截图逐一说明）。
- Imbalance 高亮的具体色值（红绿的确切 HEX、是否有渐变过渡）。
- POC 高亮的具体视觉实现（描边宽度、是否有背景色差异、是否有动画）。
- Heatmap by Volume/Trades/Delta 三种配色模式之间色阶曲线的具体数学映射（线性/对数/分段）。
- 簇字体大小调整的最小/最大范围。
- 鼠标滚轮切换足迹类型时，滚动多少像素/多少"格"对应切换一次类型（灵敏度手感）。
