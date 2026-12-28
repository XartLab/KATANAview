# 0059 — 版式语法：看板区域、分量与意图

**状态：** 已采纳 · **来源：** 用户 2026-11-21：数据可视化「我们都做成现成的了，关键是结构还有表现形式、排版」；同意按「结构、表现形式、排版」三层做，「先把项目开好工单再做」。
「结构」是 [0058](./0058-views-hang-on-data-shapes.md)（数据集的形状），这一篇是后两层：表现形式（意图）与排版（区域、分量）。
扩展 [0030](./0030-data-panels-are-analysis-tools.md)、0058；不推翻 decisions.md 2026-11-12 的「react-grid-layout 自由摆放」：区域管分量与格头，不管坐标。
区域与意图的细则是主会话照 issue #2224 与 KatanaUI#115 定的，用户没逐条确认。

## 背景

- 组件有了、数据形状也有了（0058），缺的是组织组件的词。工具定义里管排版的只有 `Column`、`Row`，能调的只有 `gap`；
  看板格子的分量只有 `role: 'strip' | 'main'`，其余格一样重。2026-11-11 用户说「十格一样重，不知道先看哪」「设计感太少」，根子在这。
- 工具不说自己想表达什么（排名？变化？占比？），选哪个组件全凭写工具的人；Agent 提工具时也只能猜。
- 参照（只借结构，不照搬样子）：
  - 报纸版式与 Bloomberg Launchpad 的阅读顺序：报头 → 头条 → 次级 → 边栏；TradingView 个股页同一个顺序（身份与价格 → 关键数据条 → 主图 → 分节）。
  - FT Visual Vocabulary（Financial Times 图表组）：按要表达的关系分九类（偏离、相关、排名、分布、随时间变化、量级、占比、空间、流向）。
    2026-11-21 经第三方转述核对类名，原始 PDF 没读到，细则待核对。
  - KatanaUI#115 的排版原语与分量（`Stack`、`Cluster`、`Sidebar`、`Switcher`、`Grid`、`Reel`；`hero` / `standard` / `compact`，`EmphasisProvider` 与 `useEmphasis`）。

## 决定

1. **看板格子写区域，不写 `role`。** `BoardTile.region`：`masthead` 报头、`lead` 头条、`secondary` 次级、`rail` 边栏。不写就是 `secondary`。

   | 区域 | 放哪 | 格头 | 规则 |
   | --- | --- | --- | --- |
   | `masthead` | 顶上一条 | 不带（编辑布局时才出，好移除、换位） | 只能在第 0 行（`y = 0`） |
   | `lead` | 报头下面的头条带 | 正文字重 | 一张看板只有一个头条带：所有 `lead` 格的 `y` 和 `h` 相同（并排的两格算一个带） |
   | `secondary` | 其余 | 小一号的灰字 | 无 |
   | `rail` | 最右一列 | 同次级 | 贴右边（`x + w = 40`） |

   不合规则的格子，读存档时降成 `secondary`，`checkBoard` 报出原因（编辑布局时提示）。旧存档里的 `role` 不迁移、直接丢（产品底线「不保留兼容层」），22 份内置看板在同一个 PR 里全部改写。

2. **区域定默认分量。** `masthead` → `hero`，`lead` → `standard`，`secondary` → `standard`，`rail` → `compact`。
   看板的每一格用 KatanaUI 的 `EmphasisProvider` 包住工具；工具里的组件认分量的自己读，不认的照 `standard` 画（KatanaUI#115 的约定）。
   分量只改字号档、显示多少、要不要表头，不改颜色与密度。
   大字档（display）只给报头：看板里分量不是 `hero` 时，工具里写了 `size: 'lg'` 的读数压到 title 档，所以同一个工具放进次级或头条格不会冒出大字；单开的分析面板没有区域，照工具里写的画。

3. **工具定义加意图** `intent`（可选）：`deviation`、`correlation`、`ranking`、`distribution`、`change`、`magnitude`、`partToWhole`、`spatial`、`flow`，九类照 FT。
   `src/analysis/shapes.ts` 的 `INTENT_VIEWS` 给每类列出能画的组件，按推荐顺序：

   | 意图 | 组件 |
   | --- | --- |
   | `ranking` 排名 | BarList、Table |
   | `change` 随时间变化 | Series、Sparkline、Plot |
   | `partToWhole` 占比 | Treemap、SegmentBar |
   | `distribution` 分布 | Histogram、Plot |
   | `deviation` 偏离 | Waterfall、BarList、Plot |
   | `correlation` 相关 | Plot |
   | `magnitude` 量级 | BarList、Readout、Gauge |
   | `flow` 流向 | Attribution、Waterfall |
   | `spatial` 空间 | 没有（目录里没有地图；要做地图是新的形状或交互，先改 0058 的判据） |

   `checkDefinition` 校验取值；Agent 的工具说明列出九类与对应组件。意图是提示不是约束：定义里用了表外的组件不报错（同一份数据常有更合适的画法），只是 Agent 与组件库按意图挑组件时有了依据。
   内置工具里能明确说出意图的补上，说不清的不写。
4. **目录加两个排版组件** `Grid`、`Sidebar`（包 KatanaUI 的同名原语，属性照它），在 `VIEW_SHAPES` 里登记成 `layout`。`Column`、`Row` 不改名（Agent 与内置工具都在用）。
5. **样板：「综合看盘」按区域重排**（头条带两格各 16 列占左边 32 列，边栏 8 列通高，次级四格每格 8 列；报头已有的数一屏只出现一次，不再单放市场宽度的读数格与指数表）；其余内置看板只做机械替换（`strip` → `masthead`，`main` → `lead`，`lead` 不在同一个带里的降成 `secondary`）。

### 不做

- 不让区域管坐标：位置仍由 react-grid-layout 的网格定（2026-11-12），区域只是格子身上的一个标签，规则只检查标签与位置对不对得上。
- 不预先铺满：`Switcher`、`Cluster`、`Reel`、`Stack` 不进目录，有工具要用时再加（0030 第 4 条、0058 第 3 条）。
- 不为「空间」类意图做地图。

## 后果与取舍

- 看板格子的分量从两档（strip / main）变成四个区域，存档里的字段换名；旧存档的 `role` 直接丢，旧看板的格子都成了次级，要重新选「模板」才有新的版式。
- 意图只是工具定义上一个可选的字，不选就和现在一样；它的用处是让 Agent 与「换个画法」按意图列候选，所以九类对应的组件在 `INTENT_VIEWS` 里与目录一起被测试钉住（组件名必须在目录里）。
- 区域的分量默认值（边栏 `compact`）依赖 KatanaUI 各组件怎么读分量；组件里的具体取舍（如表在 `compact` 下只留几行）在 KatanaUI 里定，这里不重复。

## 落地

1. 本篇同一个 PR：`region` 与 `checkBoard`、`intent` 与 `INTENT_VIEWS`、`Grid` / `Sidebar`、22 份内置看板改写、「综合看盘」重排、测试与浏览器里对金样例。
2. 之后：分析组件的「换个画法」按 `viewsFor` 与 `INTENT_VIEWS` 列候选（0058 落地第 2 条）；KatanaUI#110 的 `MarketPulse` 合了之后，把「综合看盘」的报头换成它。
3. 「盘前盘中盘后」（#3124，用户 2026-12-24 认可的样例）是这套规则下的一份特例，区域与分量照旧，只有格子的外观不同（`theme-focus.css` 的 `.is-desk`）：
   - 一格一框，格子之间留 4px；报头仍不带格头。
   - 格头不写编号；左边画工具的图标，右边写一句结论（`tile-answer.ts`），放不下整句不写，不切半句、不挤页签。
   - 换页、日期、三个指数在面板工具条上，不再各占一行。
   - 涨跌幅整格上底色，不画正负条；一列只认 `changePercent` 或声明了 `centerBar` 的百分比。
   - 别的内置看板不变。

## 不变量

**看板的格子写区域，区域定分量；工具写它要表达的意图，意图定能画它的组件；坐标仍归网格。**
