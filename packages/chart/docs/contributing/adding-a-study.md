# 加一个指标

指标的定义写在 `src/studies/` 下各自的模块里，在 `registry.ts` 的 `STUDIES` 里登记，引擎负责重算、分窗格、自动缩放、价格轴标签与读数，不用改别处。

## 步骤

1. **先查**：TradingView 里这个指标的算法与默认参数，写进注释的出处。`@ixjb94/indicators` 有且算法跟 TradingView 一致就用它，
   没有或不一致才自己写。
2. **先写测试**：在模块旁的单测（或 `src/studies/registry.test.ts`）用一段已知结果的数据断言输出（可以对照 TradingView 上同一段行情的读数）。
3. **登记**：在 `src/studies/` 里新建一个短横线小写的模块（同族的放进已有的族模块，如 `moving-average-studies.ts`），导出一个 `StudyDef`（或一族 `readonly StudyDef[]`），
   共用的小工具（`int`、`line`、`out`、色板）从 `study-kit.ts` 引；再在 `registry.ts` 里加一行 import 和 `STUDIES` 里的一行（一项一行、按名字的字母序，import 按模块路径排，`registry-order.test.ts` 查）。`StudyDef` 的字段：
   - `id`：注册表里的名字，宿主用它（`{ type: 'my-study' }`）。
   - `title` / `short`：完整名与图例上的短名。
   - `overlay`：`true` 画在主图（跟价格同一个轴），`false` 自己一格副图。
   - `precision`：数值小数位，`null` 跟价格精度。
   - `unit`：副图读数与价格轴刻度后面接的单位（振幅写 `'%'`），叠加在主图的与导出数据不接。
   - `needs`：要从逐笔建的柱（主动买卖、价位明细）时写 `'trades'`，宿主据此改从逐笔建柱；数据没有时不画并报缺失。要不要逐笔随参数变时写成函数 `(inputs) => 'trades' | undefined`，宿主与计算一律经 `needsTrades(def, inputs)` 判断。
   - `range`：要按看得见的柱算时写 `'visible'`（可见范围成交量分布），可见范围变了引擎重算。
   - `clock`：结果跟着「现在」变时写 `'minute'`（量比的盘中折算），没有新数据也每分钟重算。
   - `notes`：会在读数旁写的说明（键与英文默认），宿主据此备翻译。
   - `inputs`：参数表（整数、小数、开关、价格源、选项），设置窗照它生成。
   - `compute(bars, inputs, env)`：`env.tick` 是图表的最小价位，`env.visible` 是看得见的序号范围（只给 `range: 'visible'` 的）；
     `env.colors` 是图表的涨跌色（涨跌着色一律用它，红涨绿跌才对），`env.intervalMs` / `env.dayBars` 是周期，`env.market` 是品种规则，`env.now` 是图表的「现在」。
     返回 `StudyOutput`：`plots`（线 / 阶梯 / 柱 / 圆点 / 蜡烛，值与 K 线一一对齐，不够一个周期的位置填 `null`）、
     `bands`（两条线之间填色）、`levels`（水平参考线，`fit: false` 的不撑副图的价格轴）、`levelBands`（水平区间）、`table`（画成表格）、`marks`（画在主图上的标注；`marks.badges` 是 K 线徽标，由内置可画层 bar-badges 排布，文字放不下自动退成点，见 [可画层](../user/primitives.md#内置的-k-线徽标)）、`hud`（贴在主图角上的读数卡，按根给，宿主用 DOM 画）。
4. **颜色**用 `study-kit.ts` 里的系列色板（`ORANGE`、`BLUE`……）。
5. **宿主**：KatanaConsole 的指标目录在 `src/panels/chart/indicators.ts`，给它加上中文名与分类才会出现在指标对话框里。
6. 更新 [接口参考](../user/api-reference.md#指标) 的指标清单，在 KatanaConsole 根目录用 `pnpm changelog:new` 记一条 CHANGELOG 片段（项目选 `chart`）。

## 规矩

- `compute` 是纯函数：只读 `bars`、`inputs` 与 `env`，不读时间（要「现在」读 `env.now`）、不读全局状态。
- 数据不够时返回 `null` 值或空输出，不要抛错；库报错时用 `safe(...)` 包住。
- 输出长度跟 `bars` 一样；需要往右画到未来的（如一目均衡表的云）用 `plot.offset`。
- 按周期清零的线（VWAP 每天、每周、每月重算）在周期之间要断开时用 `plot.breaks`：数组里放「从这一根起另起一段」的序号，序号跟 `values` 同一套
  （第 0 根就是 `values[0]`，不算 `offset`；引擎画的时候自己加上 `offset`，平移过的线断点跟着平移）。周期第一根的值照常给出、照常画，
  只是不跟前一根连；跟填 `null` 不同，`null` 会让那一根整个不画。只对线（`line`）和阶梯（`step`）起作用，带 `colors` 按段着色的线同样断开；
  `bands` 的填色不看 `breaks`（两条线之间照旧连着填），柱、圆点、蜡烛本来就不连线。第 0 根不用写进去（前面没有可连的）。
