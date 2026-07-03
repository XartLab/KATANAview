# Smart Tape（Time & Sales / 逐笔成交带）实现级规格

对标 ATAS **Smart Tape**（又称 Time and Sales / Order Tape），显示逐笔成交流，核心差异化能力是"聚合打印"（把被拆分的大单重新聚合还原为真实市价单）。KATANAview P0/P1 数据来自 kd-feed 的 `tape` lane。

---

## 参数表

### A. 界面元素（14 项，来源 `smart-tape-main`）

| 参数名(English key) | ATAS语义 | 取值范围 | ATAS默认 | v1建议 |
| --- | --- | --- | --- | --- |
| `instrumentSwitch` | 切换标的按钮 | symbol 列表 | 当前标的 | 做：同 dom-ladder 的 chip 切换器 |
| `freeze` | 冻结/暂停 tape 数据流（不再滚动新行） | on/off | off | 做：boolean toggle，冻结后新数据仍在后台累积但不渲染，解冻后一次性补渲染或跳过（v1：跳过，理由：避免长时间冻结后瞬间涌入大量行造成卡顿） |
| `instrumentGrouping` | 标的分组（联动） | group id | 未分组 | 不做：理由同 dom-ladder，P0 单面板无跨面板总线需求 |
| `smartTapeSettings` | 打开设置面板 | — | — | 做 |
| `windowOnTop` | 窗口置顶 | on/off | off | 不做：Web 单页应用无 OS 窗口层级 |
| `time` | 成交执行时间 | HH:MM:SS(.mmm) | 显示 | 做：核心列 |
| `price` | 成交执行价格 | tick 对齐价格 | 显示 | 做：核心列 |
| `tickDirection` | +/- 符号，表示相对上一笔的 UpTick/DownTick | `+` \| `-` | 显示 | 做：核心列，联动配色 |
| `tradeVolume` | 成交量 | 正数 | 显示 | 做：核心列 |
| `bids` | 该笔成交发生时的最优买价 | 价格 | 显示 | 做 |
| `asks` | 该笔成交发生时的最优卖价 | 价格 | 显示 | 做 |
| `sizes` | 成交后 Bid/Ask 的剩余挂单量 | 数量 | 显示 | 做 |
| `avgVol` | 平均成交量 | 数值 | 显示 | 做：推断计算窗口=可见行范围内滚动平均，文档未给出具体窗口大小，标注 推断 |
| `buySellStrengthIndicator` | 买卖力量指示器（视觉化当前主买/主卖压力对比） | 未文档化具体形式 | 显示 | 做：推断为水平力量条（0-100% 买方占比），具体渲染形式标注 推断 |

### B. 视觉设置 Tab（来源 `smart-tape-main`）

| 参数名 | ATAS语义 | 取值范围 | ATAS默认 | v1建议 |
| --- | --- | --- | --- | --- |
| `visual.background` | 背景色 | 颜色选择器 | 未文档化 | 做 |
| `visual.alternativeBackgroundColor` | 隔行交替背景色（斑马纹） | 颜色选择器 | 未文档化 | 做 |
| `visual.headerColor` / `.headerText` | 表头背景/文字色 | 颜色选择器 | 未文档化 | 做 |
| `visual.indicator` | 未展开描述的"指示器"配色项 | 颜色选择器 | 未文档化 | 推断：可能对应 tickDirection 或 buySellStrengthIndicator 的配色引用，v1 归并到对应列的配色项，不单独建模 |
| `visual.aboveAskBelowBidColor` | "Above Ask and Below Bid" — 高亮价差外成交（滑点/异常成交） | 颜色选择器 | 未文档化 | 做：这是重要的市场异常信号，必须实现 |
| `visual.buyColor` / `.sellColor` | 主买/主卖方向配色 | 颜色选择器 | 未文档化 | 做，v1 用 `--term-up`/`--term-down` |
| `visual.betweenColor` | 价差内成交（既非主买也非主卖）配色 | 颜色选择器 | 未文档化 | 做 |
| `visual.fontSize` | 字体大小 | 数字 | 未文档化 | 做 |
| `visual.minimizeVolumeValues` | 成交量数值缩写格式（如 12k） | on/off | 未文档化 | 做 |
| `visual.digitsAfterDecimalInVolume` | 成交量小数位数 | 整数 | 未文档化 | 做 |
| `visual.priceDigits` | 价格小数位数 | 整数 | 未文档化 | 做 |
| `visual.showMilliseconds` | 时间戳是否显示毫秒 | on/off | 未文档化 | 做：对高频 tape 阅读很关键 |
| `visual.rowHeight` | 行高 | 数字(px) | 未文档化 | 做 |
| `visual.showPreviousLevel1Data` | 是否在成交发生前显示上一笔 Level 1（Best Bid/Ask）数据 | on/off | 未文档化 | 做 |
| `visual.tapeSpeedFilter` | 关联 Speed of Tape 指标的过滤联动（见下方独立小节） | — | — | 做：作为独立指标而非 tape 内嵌参数，见 D 节 |
| `visual.strengthFilter` | 力量过滤器，以秒为单位计量 | 秒数 | 未文档化 | 做：数字输入(秒) |
| `visual.currentBestBidAskVisibility` / `.color` | 当前最优买卖价的显示与配色 | on/off + 颜色 | 未文档化 | 做 |

### C. 过滤器 Tab（来源 `smart-tape-main`）

| 参数名 | ATAS语义 | 取值范围 | ATAS默认 | v1建议 |
| --- | --- | --- | --- | --- |
| `filters.tapeMode.showCumulativeTicks` | 是否显示"累计打印"模式（核心差异化能力：把被拆分的大单重新聚合） | on/off | 未文档化（推断默认开启，博客强调这是"main advantage"） | 做：这是本模块最重要的能力，必须精确实现聚合逻辑（同一毫秒/同一价位/同一方向的连续小额打印合并为一笔） |
| `filters.cumulativeTradesFilter.maxVolume` | 累计打印过滤器：最大成交量上限 | 数字，0=无限制（推断对齐 Big Trades 模块的"0=no limit"惯例） | 未文档化 | 做 |
| `filters.cumulativeTradesFilter.minVolume` | 累计打印过滤器：最小成交量下限 | 数字 | 未文档化 | 做 |
| `filters.separatedPrintsFilter` | 分离打印过滤器：在指定成交量范围内高亮单笔打印；**仅当聚合关闭时生效**（文档明确约束） | 数字范围 | 未文档化 | 做：需在 UI 层面强制约束——`showCumulativeTicks` 开启时此过滤器整体置灰不可用，并 tooltip 说明约束关系 |
| `filters.level1Filters.minBestBidAskVolume` | Level 1 过滤：最优买卖量的最小阈值 | 数字 | 未文档化 | 做 |

### D. Speed of Tape（独立关联指标，来源 `speed-of-tape`）

| 参数名 | ATAS语义 | 取值范围 | ATAS默认 | v1建议 |
| --- | --- | --- | --- | --- |
| `speedOfTape` | 衡量单位时间内的成交速度/频率，辅助判断市场活跃度突变 | 未获取到具体参数细节（页面主体内容为"Sorry! nothing found"占位，实际参数未能完整抓取） | 未文档化 | 预留 schema：作为 Smart Tape 面板顶部的一个独立小型频率指示条（如每秒成交笔数的滚动柱状图），具体计算窗口/阈值标注 推断，因文档抓取不完整 |

---

## 交互枚举

1. **点击 Instrument switch 按钮** → 打开标的切换器。
2. **点击 Freeze 按钮** → 冻结当前显示的行，不再滚动新成交（新数据仍在后台缓冲）。
3. **右键点击 tape 任意区域** → Context Menu：`Freeze` / `Working Layers` / `Settings` / `Clone Window` / `Reset`。
4. **打开设置** → 三个 tab：视觉设置（B 节）/ 过滤器（C 节）/ 见 `templates-presets.md` 的模板管理。
5. **切换 `Show Cumulative Ticks`** → 立即改变逐笔行的聚合方式：开启时同一大单的拆分打印合并显示为一行（体现真实市价单规模）；关闭时显示交易所推送的原始分散打印。
6. **调整 Cumulative Trades Filter 的 Min/Max Volume** → 只有落在此区间内的（聚合后）成交才显示/高亮，超出范围的行可能被过滤掉或降低视觉权重（文档未明确"过滤掉"还是"降权"，标注 推断，v1 采用降权：过滤未命中行透明度降至 40%，不做整行移除，避免用户误以为数据丢失）。
7. **调整 Separated Prints Filter**（聚合关闭时才可交互）→ 高亮指定成交量范围内的单笔打印。
8. **调整 Level 1 Filters 的最小挂单量阈值** → 低于阈值的 Best Bid/Ask 数据不参与"Show Previous Level 1 Data"展示。
9. **鼠标悬停某一行** → 推断：显示该笔成交的完整上下文（是否为聚合结果、聚合了几笔原始打印）（文档未直接描述 tooltip，标注 推断）。
10. **滚动 tape** → 向上滚动查看历史成交（v1：fixture 提供有限历史窗口，超出窗口显示"更早数据不可用于 FIXTURE PLAYBACK"提示，而非无限滚动）。

---

## 状态模型

| 状态 | 触发条件 | 视觉要求 |
| --- | --- | --- |
| **empty** | 标的未选择/tape 无数据 | 显示空表头 + "选择标的以开始 Tape" 占位文案 |
| **loading** | fixture tape lane 初始化中 | spinner，不渲染假行 |
| **fixture playback（默认态）** | 正常运行，新行从顶部或底部持续注入（需与 dom-ladder 保持一致的"新数据插入方向"约定——ATAS 官方惯例通常最新在顶部，标注 推断，需用户样本确认） | 顶部「FIXTURE PLAYBACK」徽章常驻；新行注入时有短暂高亮闪烁（进入动画） |
| **frozen** | 用户点击 Freeze | 顶部/工具条显示"已冻结"图标态，新数据在后台计数但不进入可视区域，冻结期间新增笔数可小计数角标提示（如"+42 待更新"） |
| **live** | 预留态 | 不实现 |
| **disconnected** | kd-feed 心跳丢失 | 最后可见行冻结，整体半透明遮罩 |
| **locked trading** | Smart Tape 本身不含交易列（纯只读展示模块），此状态不适用；若面板集成"从 tape 点击价格快速下单"的联动入口（部分平台有此设计，本次文档未确认 ATAS Smart Tape 是否支持），则该入口必须遵循全局锁定规则 | 若不存在此联动，则本状态标注 不适用 |
| **replay** | 回看历史 tape 片段 | 顶部「REPLAY」子文案，Freeze 按钮在 replay 态自动锁定为"已冻结"语义（回放本身即是一种冻结的历史切片） |

---

## 验收标准

1. `Show Cumulative Ticks` 开启后，构造一个 fixture 场景：连续 5 笔同价位同方向的小额打印（时间间隔 ≤ 50ms）必须聚合为 1 行显示，聚合后总量等于 5 笔原始量之和（单元测试断言聚合函数的输出）。
2. `Show Cumulative Ticks` 关闭后，上述 5 笔打印必须分别展示为 5 行，不合并（回归测试验证开关的双向切换正确性）。
3. Separated Prints Filter 在 `Show Cumulative Ticks` 开启时必须整体呈现 disabled 视觉态（灰色不可交互），且 tooltip 明确写出官方约束"该过滤器仅在聚合关闭时生效"，用 `preview_inspect` 断言其 `pointer-events` 或 `disabled` 属性。
4. `Above Ask and Below Bid` 高亮必须对价差外成交（即成交价 > 当前 Ask 或 < 当前 Bid）100% 命中，构造 3 个边界 fixture 用例（价格恰好等于 Ask/恰好高于 Ask/恰好低于 Bid）验证含等号判定的边界行为并在代码注释中写明选择理由。
5. `showMilliseconds` 开启时，Time 列必须显示到毫秒精度（格式 `HH:MM:SS.mmm`），关闭时精确截断到秒（不做四舍五入，直接截断），用字符串正则断言渲染输出格式。
6. Freeze 状态下新增成交必须继续在后台缓冲计数，工具条角标数字必须与实际缓冲队列长度一致（构造 10 秒 fixture 注入期间验证角标从 0 递增到与后台队列长度相等的数值）。
7. 新行注入动画（进入高亮闪烁）必须在 ≤ 400ms 内完成并回落到常规配色，用 CSS transition duration 断言或截图序列对比（t=0ms/200ms/400ms 三帧）。
8. Avg. Vol 列的滚动平均值必须与可见行窗口内的真实平均值一致（±1% 容差），构造已知固定 fixture 数据集验证计算公式。
9. 顶部「FIXTURE PLAYBACK」徽章 100% 时间可见，不可关闭（同 dom-ladder.md 验收标准 3 的复用规格）。
10. 30 分钟 soak：tape 面板持续接收 fixture 数据 30 分钟，t=0/10/20/30 分钟截图 4 张，验证行数增长且滚动不卡顿（截图中无重复行/错位行）。
11. 断连状态下，最后一批可见行必须完整保留（非截断），遮罩透明度 0.4-0.7（同 dom-ladder.md 标准）。
12. Level 1 Filters 阈值调整后，`Show Previous Level 1 Data` 展示的行必须实时按新阈值重新过滤，从 input change 到 DOM 更新 ≤ 200ms。

---

## 文档出处

- `https://help.atas.net/en/support/solutions/articles/72000602608-description-setting-templates-smart-tape-` — 提供 14 项界面元素完整枚举、视觉设置 Tab 全部参数（含 Above Ask/Below Bid 配色、字体、行高、Show Previous Level 1 Data）、过滤器 Tab（Cumulative Trades Filter、Separated Prints Filter 及其"仅在聚合关闭时生效"的约束、Level 1 Filters）。
- `https://atas.net/blog/smart-tape/` — 提供 Smart Tape 的产品定位说明（"聚合拆分打印还原真实市价单"是核心差异化卖点）、打开方式（主窗口按钮 / 图表右键"Create linked window"）、灵活过滤系统的定性描述。
- `https://help.atas.net/en/support/solutions/articles/72000602472-speed-of-tape` — 页面抓取不完整（Freshdesk 门户导航壳为主，实际参数内容未能获取到有效正文），仅确认该指标存在且与 Tape 速度相关，具体参数留白见文档缺口章节。

---

## 文档没有的(需用户手感样本)

- Speed of Tape 指标的具体计算窗口、阈值、颜色分级（本次抓取未获得该页面正文，是最大的文档缺口）。
- 新成交行插入方向（顶部插入 vs 底部插入）——文档未明确说明，需要用户提供真实录屏确认。
- 聚合窗口的精确时间阈值（多长时间内的连续打印会被认定为同一笔大单的拆分，博客未给出毫秒数）。
- Buy/Sell Strength Indicator 的具体渲染形式（力量条/仪表盘/纯数字）文档未描述，只有列名。
- 新行注入的动画曲线（缓动函数、颜色闪烁的具体色值与持续时间）。
- Freeze 后台缓冲角标的具体位置与视觉形式。
