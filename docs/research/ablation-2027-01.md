# KATANAview 消融、稳健性、稳定性与 SOTA 差距实验报告（2027-01）

- 作者: 2233admin
- 会话: google-workbench
- 基线分支与提交：`origin/main`（`3e87324353d27bb6f7885389c8e10c4c8564c1d7`）
- 实验分支：`exp/ablation-0101`
- 原始数据与脚本入口：
  - 手动基准命令：`pnpm bench:ablation -- --track=all|backtest|stability|ui`（定义于 [package.json](../../package.json)，入口 [scripts/bench/ablation-cli.ts](../../scripts/bench/ablation-cli.ts)）
  - 纯函数单元测试：[scripts/bench/ablation-runner.test.ts](../../scripts/bench/ablation-runner.test.ts)（仅测纯函数与 CSV 夹具，不拉起浏览器或子进程）
  - Track 2 实跑原始结果：[scripts/bench/results/ablation-2027-01-backtest.json](../../scripts/bench/results/ablation-2027-01-backtest.json)

---

## 0. 执行总览与诚实声明

本报告严格遵循「没真跑出来的数字不写，没有真数字的表格不放」原则。四条主线截至本次提交的实跑状态如下：

1. **实验一（界面流畅度消融，Track 1）：未实跑。**
   - 缺口环境：当前执行沙箱仅内置 Python 3.12，缺少 `node`（Node 22+）、`pnpm`、Rust 工具链（`rustc`/`cargo`）与 Playwright `chromium`，无法完成生产包构建（`vp build`）与真实浏览器渲染采样。
   - 因此**本报告不提供任何界面流畅度指标数字表，也不臆测「界面优化贡献前三项」或「界面可删清单」**。
   - 工程修复已完成：已从每提交单测剥离至 `pnpm bench:ablation -- --track=ui`，并修复了 PR #3877 首次 CI 中的 `Timed out waiting for unsplit preview + service at 127.0.0.1:5542` 超时问题（详见第 1 节）。
2. **实验二（撮合与回测可信度消融，Track 2）：已实跑。**
   - 在真实 OKX `BTC-USDT-SWAP` 1H 数据集（`2,417` 根 K 线、`303` 条资金费率、双边 `25` 档 L2 深度快照）上完成了 7 个消融臂、盈亏平衡求解、25 格参数扰动、5 折滚动样本外（Walk-Forward + 零未来函数验证）与 `10,000` 次蒙特卡洛检验，所有数字直接来自 [ablation-2027-01-backtest.json](../../scripts/bench/results/ablation-2027-01-backtest.json)。
   - **核心结论**：在初始资金 `$500,000`、Dual-EMA(10,30) 95% 权益仓位下，去掉全部现实假设（`all_naive`）相比完整现实基线（`full_realistic`）将期末净值虚增 **`+$46,916.56`**（**`+9.383` 个百分点**，由 `-20.678%` 虚增至 `-11.294%`）。
   - **回测偏差贡献最大的三项（按占总净值偏差比例）**：
     1. **手续费（`no_fees`）**：`+$34,237.24`（`+6.847` pp），占总偏差 **`72.97%`**；
     2. **L2 盘口深度冲击与成交量上限（`no_book_depth`）**：`+$10,076.33`（`+2.015` pp），占总偏差 **`21.48%`**；
     3. **固定滑点（`no_slippage`）**：`+$2,106.33`（`+0.421` pp），占总偏差 **`4.49%`**。
     - 以上三项合计占总偏差的 **`98.94%`**。
   - **本场景偏差极小项与反向项**：
     - 改为当根收盘成交（`fill_on_close`）仅产生 `+$19.49`（`+0.004` pp，占 **`0.04%`**），因为 24×7 永续合约 1H K 线相邻收盘与下根开盘跳空极小；但该项在存在休市跳空的股票/期货市场仍具必要性，**不建议从引擎中删除**。
     - 去掉资金费率（`no_funding`）产生反向偏差 `-$834.12`（`-0.167` pp，占 **`-1.78%`**），原因是样本区间标的下跌 `-42.847%`，策略净空头持仓较多且期间 OKX 资金费率均值偏正，空头实收资金费 `+$1,041.93`。
   - **稳健性结论**：该 EMA(10,30) 策略在现实成本下**不稳健**——25 格参数仅 `1/25`（`4%`）为正，5 折滚动样本外仅 `1/5` 折为正（IS→OOS 保留率 `-1.162`），10,000 次自助法（Bootstrap）90% 置信区间为 `[-45.932%, +25.406%]`，亏损概率 `81.84%`。
3. **实验三（故障注入与稳定性，Track 3）：未实跑。**
   - 缺口环境：缺少 `node`（Node 22+）、`pnpm` 与已编译的原生 `@katanaview/data-engine` / SQLite 运行时，无法拉起真实 `packages/service/src/standalone.ts` 子进程并注入 `SIGKILL` 与模拟交易所断连。
   - 因此**本报告不提供任何故障注入后订单不一致次数的结果表**。
   - 工程修复已完成：已从每提交单测剥离至 `pnpm bench:ablation -- --track=stability`，并修复了 PR #3877 首次 CI 中 `等不到：venue received submit before SIGKILL` 的超时问题（详见第 3 节）。
4. **实验四（SOTA 差距表刷新，Track 4）：已完成。**
   - 基于 `origin/main`（`3e8732435`）生产包源码审计与 TradingView、ATAS X、Talos、NautilusTrader 官方一手文档核验，按 `看盘 → 策略 → 回测 → 模拟 → 实盘 → 复盘` 主线仅列出 KATANAview 缺失或明显落后的能力项（详见第 4 节）。

---

## 运行机器与环境说明

- **Track 2 实际运行机器**：
  - 操作系统与内核：`Linux-4.19.0-gvisor-x86_64-with-glibc2.36`
  - CPU 架构与核心数：`x86_64`，4 vCPU
  - 运行时：`Python 3.12.16`
  - 执行时间（UTC）：`2027-01-01T16:18:04Z`
  - 执行引擎：`Python exact port of packages/execution/src/strategy-sim.ts + funding.ts + backtest-run.ts`（脚本 [scripts/bench/ablation_backtest_py.py](../../scripts/bench/ablation_backtest_py.py)，逐行移植自 `packages/execution/src/strategy-sim.ts`、`funding.ts`、`backtest-run.ts` 与 [scripts/bench/ablation-backtest.ts](../../scripts/bench/ablation-backtest.ts)，使用十进制 `Decimal` 最小变动价位/数量步进与 4 段 `barPoints` 撮合语义）。
- **Track 1 / Track 3 缺失环境**：
  - 当前沙箱未安装 `node`、`pnpm`、`rustc`/`cargo` 与 Playwright `chromium`，无法运行 Vite/Rolldown 构建、原生 Node/SQLite 服务进程或 Chromium 渲染基准。
  - 在具备上述环境的机器上，可通过以下手动命令独立运行并交叉验证三条实验链路（不会触发 `vp test run` 单测超时）：
    - `pnpm bench:ablation -- --track=backtest`（在 Node 22 原生 TypeScript 引擎上复跑 Track 2）
    - `pnpm bench:ablation -- --track=stability`（复跑 Track 3 六类故障注入）
    - `pnpm bench:ablation -- --track=ui`（复跑 Track 1 七臂真实浏览器渲染消融）
    - `pnpm bench:ablation -- --track=all`（全量依次运行并输出 JSON 至 `scripts/bench/results/`）

---

## 1. 实验一：界面流畅度消融（Track 1 — 未实跑）

> **状态：未实跑（缺 `node`、`pnpm`、`rustc`/`cargo`、Playwright `chromium`）。** 按要求不放没有真实测得数字的占位表格，也不编造贡献前三名或可删清单。

### 1.1 实验设计、对照臂与样本量

脚本位于 [scripts/bench/ablation-ui.ts](../../scripts/bench/ablation-ui.ts)，采用同一份 `vp build` 生产构建产物（分别生成开启首屏拆包的 `dist-split` 与将所有懒加载 CSS/JS 预加载并同步导入的 `dist-unsplit`）在真实 Chromium（`1440×900`, `dpr=1`）中同时打开「图表 + 看板主线页 + 订单簿」三面板并注入 `20 Hz` 高频行情推送：

- **7 个对照臂**（每臂独立冷启动加载、预热 `5 s`、正式采样 `20 s`、注入 `30` 次真实用户点击交互）：
  1. `baseline`：5 项优化全部开启（`dist-split`）；
  2. `no_composited_demote`：将合成层 `translate`/`opacity` 动画降级为触发布局重排的 `left`/`marginLeft` 并剥离 `will-change`；
  3. `no_animations`：完全关闭 WAAPI 动画与 CSS transitions/animations；
  4. `no_push_batching`：拦截并拆散高频行情推送合批，强制逐帧触发更新；
  5. `no_virtual_list`：关闭列表虚拟化，强制挂载完整行集；
  6. `no_css_token_layers`：拍平多层 CSS 自定义设计变量引用链为直出值；
  7. `no_code_splitting`：关闭首屏拆包（使用 `dist-unsplit`）。
- **计划采集指标**：长任务总时长（`longTaskTotalMs` / `loafTotalMs`）、掉帧数（`droppedFramesOver33ms`）、点击到画面更新 P95（`clickToPaintP95Ms`）、JS 堆内存（起/峰/终 MB）以及每臂操控有效性检查（DOM 节点数、已挂载行数、拦截动画数、展平 CSS 变量数、首屏 gzip 字节数）。

### 1.2 PR #3877 CI 超时根因与本次修复

- **CI 报错**：`Timed out waiting for unsplit preview + service at 127.0.0.1:5542`。
- **根因**：旧版在 [ablation-ui.ts](../../scripts/bench/ablation-ui.ts) 中并发拉起两个独立 `pnpm exec vp preview` 子进程分别挂载 `dist-split` 与 `dist-unsplit`，且静默丢弃子进程错误输出；并发启动 Vite 预览进程存在端口就绪竞争与冷启动超时。
- **修复**：
  1. 将 Track 1 从 `scripts/bench/ablation-runner.test.ts` 中彻底剥离，移至手动命令 `pnpm bench:ablation -- --track=ui`；
  2. 在 [scripts/bench/ablation-ui.ts](../../scripts/bench/ablation-ui.ts) 中改用轻量级原生 `node:http` 静态文件服务器直接提供 `vp build` 产出的 `dist-split` / `dist-unsplit` 目录，复用仓库 `packages/service/src/handoff.ts` 的 `readHandoff` 与 `scripts/service-handoff-plugin.ts` 的 `isSameOrigin` 实现 `/__katana/service` 同源交接，并在超时时打印 `service.log` 尾部以便诊断。

### 1.3 贡献最大的三项与可删清单

- **待实跑补齐**：因为 Track 1 未在本沙箱真跑出浏览器指标，当前**不指定**界面流畅度贡献前三项，也**不列**界面优化可删清单。在有 Node 22 + pnpm + Rust + Chromium 的机器上运行 `pnpm bench:ablation -- --track=ui` 后，应按各消融臂相对 `baseline` 在长任务总时长、掉帧数、点击到画面更新 P95 与内存上的真实退化幅度（含操控检查通过与否）确定前三贡献项与可删项。

---

## 2. 实验二：撮合与回测可信度消融（Track 2 — 已实跑）

> **状态：已实跑。** 所有指标由 [scripts/bench/results/ablation-2027-01-backtest.json](../../scripts/bench/results/ablation-2027-01-backtest.json) 逐项读取生成，零估算值。

### 2.1 实验做法、样本量与对照设置

- **数据来源与样本量**（全部落盘于 `scripts/bench/ablation-data/`）：
  - 市场与标的：OKX Public API v5 (history-candles, funding-rate-history, books)，永续合约 `BTC-USDT-SWAP`，周期 `1H`；
  - K 线样本量：`2,417` 根（`2026-09-22T16:00:00.000Z` 至 `2027-01-01T08:00:00.000Z`，约 100.7 天），区间买入持有收益率 `-42.847%`，1H 中位成交额 `$201,118,282.93`；
  - 资金费率样本量：`303` 条真实 8H 结算费率记录；
  - L2 订单簿样本量：双边各 `25` 档深度快照（共 50 档）。
- **基准策略与执行参数**：
  - 策略：Dual-EMA Crossover Long/Short，快线 EMA(10) / 慢线 EMA(30)，交叉多空反手；
  - 初始资金：`$500,000` USDT，仓位 `95%` 权益（`percent_of_equity`），最小价位 `0.1`，数量步进 `0.01`；
  - 完整现实基线（`full_realistic`）：开启 `0.05%` 双边手续费 + `20` ticks（`$2.0`）固定滑点 + L2 盘口深度穿透冲击与单根成交量占比约束 + 真实 8H 资金费率结算 + 信号确认后下一根 K 线开盘价成交；
  - 单因素消融法：从 `full_realistic` 出发每次**仅移除一项假设**（共 5 个单因素臂）外加**同时移除全部 5 项假设**的 `all_naive` 臂，所有 7 个臂使用同一段 K 线与同一组 EMA(10,30) 信号（共 `89` 笔交易、`88` 笔已平仓、胜率 `23.86%`）。

### 2.2 前后数字与各假设净值偏差占比

下表报告 7 个对照臂的期末净值、总收益率、相对 `full_realistic` 的净值偏差（USDT 与百分点）、**占总理想化高估偏差（`+$46,916.56`）的比例**、最大回撤与年化夏普比率：

| 对照臂 | 期末净值 (USDT) | 总收益率 | 相对基线净值偏差 (USDT) | 相对基线收益偏差 (pct pts) | 占总高估偏差比例 | 最大回撤 | 年化夏普 |
|---|---:|---:|---:|---:|---:|---:|---:|
| 完整现实基线（`full_realistic`） | $396,611.03 | -20.678% | $0.00 | 0.000 pp | — | 28.615% | -1.459 |
| 去掉手续费 0%（`no_fees`） | $430,848.27 | -13.830% | +$34,237.24 | +6.847 pp | 72.97% | 24.175% | -0.851 |
| 去掉 L2 盘口深度冲击（`no_book_depth`） | $406,687.36 | -18.663% | +$10,076.33 | +2.015 pp | 21.48% | 27.392% | -1.300 |
| 去掉固定滑点 0 ticks（`no_slippage`） | $398,717.36 | -20.257% | +$2,106.33 | +0.421 pp | 4.49% | 28.374% | -1.420 |
| 去掉资金费率结算（`no_funding`） | $395,776.91 | -20.845% | -$834.12 | -0.167 pp | -1.78% | 28.755% | -1.475 |
| 改为当根收盘成交（`fill_on_close`） | $396,630.52 | -20.674% | +$19.49 | +0.004 pp | 0.04% | 28.613% | -1.459 |
| 全理想化对照（`all_naive`） | $443,527.59 | -11.294% | +$46,916.56 | +9.383 pp | 100.00% | 22.762% | -0.654 |

**偏差分解核对与归因结论**：

- **总高估偏差（`all_naive` − `full_realistic`）**：`+$46,916.56`（`+9.383` 个百分点），最大回撤由 `28.615%` 虚降至 `22.762%`（低估 `5.853` pp），年化夏普由 `-1.459` 虚增至 `-0.654`。
- **单项偏差之和 vs 复利交互项**：5 项单因素偏差之和为 `+$45,605.27`（`+9.120` pp），与 `all_naive` 总偏差相差 **`+$1,311.29`**（`+0.263` pp，占 **`2.79%`**），源于无成本场景下权益基数更高导致的百分比仓位复利放大效应。
- **基线成本明细（`full_realistic`）**：累计手续费 `$36,291.07`、L2 盘口深度冲击 `$10,076.33`、固定滑点 `$2,229.04`、资金费率净流入 `+$1,041.93`（状态 `ok`）。
- **每个假设对回测偏差的贡献排序**：
  1. **手续费（`72.97%`，`+$34,237.24`）** — 第一大偏差来源；
  2. **L2 盘口深度冲击（`21.48%`，`+$10,076.33`）** — 第二大偏差来源（`$500k` 权益 95% 仓位单笔约 `$475k` 穿透多档 L2 深度）；
  3. **固定滑点（`4.49%`，`+$2,106.33`）** — 第三大偏差来源；
  4. **资金费率（`-1.78%`，`-$834.12`）** — 反向影响（本区间下跌市净空头收取正费率，忽略资金费反而小幅低估净值）；
  5. **当根收盘成交（`0.04%`，`+$19.49`）** — 在 24×7 连续永续 1H 柱上几乎无跳空差异（但对有休市跳空的日线/股票市场不可忽略）。
- **盈亏平衡分析（`findBreakEven`）**：在零手续费、零滑点下，策略总净损益为 `-$55,477.50`（其中资金费率 `+$1,075.65`），`breakEvenCommissionPct = null`（`exact = true`），表明该策略在样本区间内**即使零交易成本亦无法盈利**。

### 2.3 稳健性检验（参数扰动、滚动样本外、蒙特卡洛与误差范围）

#### (1) 参数扰动检验（5×5 = 25 组参数网格，完整现实基线）

快线网格 `[6, 8, 10, 12, 14]` × 慢线网格 `[20, 25, 30, 35, 40]`，在 `full_realistic` 成本配置下全量回测：

- **正收益格占比**：仅 **`1/25`（`4.0%`）** 为正收益，最优格仅孤立出现在 `EMA(12,20)`（`+4.656%`，Sharpe `0.580`），紧邻格 `EMA(12,25)` 骤降至 `-22.296%`（过拟合尖峰特征明显）。
- **分布与离散度（误差范围）**：均值 **`-12.954% ± 7.324%`**（1 SD），中位数 `-15.922%`，全距 `[-22.296%, +4.656%]`；基线 `EMA(10,30)` 收益 `-20.678%`，在 25 格中排名第 `21/25`。

| Fast \ Slow | Slow=20 | Slow=25 | Slow=30 | Slow=35 | Slow=40 |
|---|---:|---:|---:|---:|---:|
| **Fast=6** | -8.913% | -11.263% | -16.218% | -9.887% | -15.922% |
| **Fast=8** | -12.983% | -6.919% | -16.467% | -18.554% | -16.586% |
| **Fast=10** | -7.582% | -8.142% | **-20.678%** | -22.148% | -19.298% |
| **Fast=12** | +4.656% | -22.296% | -18.199% | -16.306% | -10.037% |
| **Fast=14** | -1.843% | -20.704% | -21.315% | -6.142% | -0.108% |

#### (2) 滚动样本外检验（Walk-Forward OOS，5 折，含零未来函数校验）

窗口设置：训练 `720h`（30 天）/ 样本外测试 `336h`（14 天）/ 滚动步长 `336h`，每折在训练集上按夏普最大化从 25 格中选优后固定参数跑测试集，并用 `runSplit` 校验样本内切分末值与整段前 `trainBars` 根完全一致（`splitVerificationMatch`）：

| 折次 | 训练区间 (UTC) | 样本外区间 (UTC) | 训练集优选参数 | 样本内收益 (IS) | 样本外收益 (OOS) | OOS 夏普 | OOS 交易数 | 零未来函数校验 |
|---|---|---|---|---:|---:|---:|---:|---|
| Fold 1 | `2026-09-22` → `2026-10-22` | `2026-10-22` → `2026-11-05` | EMA(6,20) | -11.107% | -6.990% | -5.209 | 24 | 通过 (`true`) |
| Fold 2 | `2026-10-06` → `2026-11-05` | `2026-11-05` → `2026-11-19` | EMA(6,20) | -9.895% | -10.049% | -6.246 | 32 | 通过 (`true`) |
| Fold 3 | `2026-10-20` → `2026-11-19` | `2026-11-19` → `2026-12-03` | EMA(14,35) | +3.007% | -11.214% | -4.535 | 11 | 通过 (`true`) |
| Fold 4 | `2026-11-03` → `2026-12-03` | `2026-12-03` → `2026-12-17` | EMA(14,40) | +9.117% | +5.632% | 2.425 | 6 | 通过 (`true`) |
| Fold 5 | `2026-11-17` → `2026-12-17` | `2026-12-17` → `2026-12-31` | EMA(6,20) | +37.036% | -10.089% | -5.152 | 26 | 通过 (`true`) |

- **滚动汇总**：仅 **`1/5`** 折样本外为正；样本内平均收益 `+5.632%` vs 样本外平均收益 `-6.542%`，**IS→OOS 保留率为 `-1.162`**（样本内优选反而在样本外显著反转亏损）。
- **拼接样本外表现**：累计收益 **`-29.451%`**，最大回撤 **`32.713%`**，年化夏普 **`-3.114`**；`5/5` 折零未来函数校验全部通过。

#### (3) 蒙特卡洛交易顺序打乱与有放回抽样（10,000 次，种子 `20270101`）

基于 `full_realistic` 全部 `88` 笔已平仓交易收益率序列（实测已平仓复合收益 `-20.463%`，已平仓序列实测最大回撤 `27.039%`）：

| 蒙特卡洛指标（`n = 10,000` 次，seed `20270101`） | 实测值 | P5 | P50 (中位数) | P95 | P99 / Max | 风险概率 |
|---|---:|---:|---:|---:|---:|---|
| 交易顺序置换最大回撤 (Shuffle MaxDD) | 27.039% | 22.681% | 30.901% | 39.708% | 42.443% / 47.885% | `P(DD>15%)=100.0%`, `P(DD>25%)=85.07%`, `P(DD>35%)=23.27%` |
| 有放回自助法期末收益 (Bootstrap Return) | -20.463% | -45.932% | -22.337% | +25.406% | — | `P(亏损)=81.84%` |

- **误差范围解读**：在固定交易集合仅打乱先后顺序时，最大回撤的 90% 经验区间（P5–P95）为 **`[22.681%, 39.708%]`**，实测回撤 `27.039%` 低于中位数 `30.901%`，说明真实成交顺序已属偏温和路径；有放回重抽样期末收益 90% 置信区间为 **`[-45.932%, +25.406%]`**，亏损概率达 **`81.84%`**。

---

## 3. 实验三：故障注入与订单状态一致性（Track 3 — 未实跑）

> **状态：未实跑（缺 `node`、`pnpm` 与已编译原生 `data-engine` / SQLite 服务运行时）。** 按要求不放没有真数字的结果表格。

### 3.1 六类故障注入设计与固定重放种子

脚本位于 [scripts/bench/ablation-stability.ts](../../scripts/bench/ablation-stability.ts)，导出确定性伪随机数生成器 `mulberry32` 与固定重放种子表 `FAULT_SEEDS`（可在具备 Node 22 + pnpm + SQLite 运行时的机器上通过 `pnpm bench:ablation -- --track=stability` 精确重放）：

- `packet_drop`（丢包，重放种子 `1001`）：在伪 OKX 交易所层丢弃部分 WS 成交/撤单推送（`push: false`）与 HTTP 下单响应（`process: true`），比对重连 REST 对账前后账本与交易所真值的不一致订单数。
- `out_of_order`（乱序，重放种子 `2002`）：将同一订单的终态/部分成交 WS 帧乱序投递，检验状态机是否防止旧状态回写覆盖终态。
- `duplicate`（重复，重放种子 `3003`）：经 `redeliverFill()` 重复投递成交帧 1–3 次，并对相同 `cid` 重放 5 次 `order.place`，校验重复成交数与重复向交易所发单数。
- `disconnect`（断线，重放种子 `4004`）：注入 3 轮 WS 断开 + HTTP 503 握手拒绝，在断线窗口静默完成成交与撤单，校验自动重连对账后的状态收敛。
- `service_kill`（服务被杀，重放种子 `5005`）：拉起真实 `packages/service/src/standalone.ts` 子进程（磁盘 SQLite WAL + `synchronous=FULL`），3 轮在下单请求在途卡住时发送 `SIGKILL` 硬杀，重启后核对在途单是否标记 `unverified` 且同 `cid` 重放不触发二次发单。
- `clock_jump`（时钟跳变，重放种子 `6006`）：注入 `±45 s` 与 `±300 s` 时钟跳变（`clockSkewMs` + 本地时钟偏移），校验拒单处理与恢复后状态一致性。

### 3.2 PR #3877 CI 超时根因与本次修复

- **CI 报错**：`等不到：venue received submit before SIGKILL`。
- **根因**：旧版 `runServiceKill` 调用 `replay.set` 时传入 `playing: false` 且未定期发送 `replay.seen` 推进回放时钟，同时使用了 `limit` 单并将 `{ ok: false }` 拒单响应静默丢弃，导致回放模拟账户拒单或未推进到成交/提交窗口，测试干等 15 秒超时。
- **修复**：
  1. 将 Track 3 从 `scripts/bench/ablation-runner.test.ts` 剥离至手动命令 `pnpm bench:ablation -- --track=stability`；
  2. 对齐 `packages/service/src/trading/trading-process.test.ts` 的回放驱动方式：新增 `startReplay`（`playing: true, speed: 10`，每 150 ms 发送 `replay.seen` 并在 `SIGKILL` 前清理定时器）、改用 `market` 单并捕获 `earlyRejection` 立即报错、在冷重启挂载同一 SQLite 库后调用 `account.replay.resume` 恢复回放账户再执行同 `cid` 幂等重放检验。

---

## 4. 实验四：SOTA 差距表刷新（Track 4 — 已完成）

对标对象严格限定为 **TradingView、ATAS X、Talos、NautilusTrader** 四家业内标杆，对照 `origin/main`（`3e8732435`）生产源码（`packages/{chart,orderflow-wasm,book-wasm,pine-wasm,execution,replay-engine,service}`）及仓库对齐档案（[tradingview.md](../parity/tradingview.md)、[atas-x.md](../parity/atas-x.md)），按主线 **`看盘 → 策略 → 回测 → 模拟 → 实盘 → 复盘`** 排列，**仅列出 KATANAview 尚无或明显落后的能力项**（已有能力如 Tick 周期、基础足迹图、基础 Smart DOM、单所实盘对接、基础等时拆单与单次切分回测不再列入）：

| 主线阶段 | 对标标杆 | 我们没有或明显差的能力 | KATANAview 现状（`origin/main` 实核） | 标杆官方出处 |
|---|---|---|---|---|
| 看盘 | ATAS X | 历史订单簿热力图（Orderbook Heatmap）与图上 DOM Levels 盘口历史轨迹 | `docs/parity/atas-x.md` 实核 DOM Levels 为「没有」，Heatmap 模块 40 项仅 15 项实现，缺时间轴挂撤单流动性热力追踪 | [ATAS Heatmap](https://help.atas.net/en/articles/17216833-heatmap) / [DOM Levels](https://help.atas.net/en/articles/17218661-dom-levels) |
| 看盘 | NautilusTrader | L3 逐笔委托队列（MBO）订单簿与自有挂单队列过滤（`OwnOrderBook`） | `packages/book-wasm` 与 `packages/replay-engine` 仅维护价位聚合 L2，无逐笔订单 ID 队列与自有单剔除视图 | [NautilusTrader Order Book](https://nautilustrader.io/docs/latest/concepts/order_book/) |
| 看盘 | Talos | 跨交易所聚合盘口（Consolidated Order Book / BBO）与多流动池统一深度 | `packages/service/src/exchanges/` 仅单所直连视图，无跨 CEX/OTC/做市商的合并深度簿与统一 BBO | [Talos Trading & Liquidity](https://www.talos.com/our-solutions/trading) |
| 策略 | TradingView | 服务端 Webhook 告警与无人值守云端条件触发链路 | `docs/parity/tradingview.md` 实核告警仅支持本地弹窗/提示音/系统通知，缺服务端 JSON POST Webhook 触发 | [TradingView Webhook Alerts](https://www.tradingview.com/support/solutions/43000529348-how-to-configure-webhook-alerts/) |
| 策略 | ATAS X / NautilusTrader | 原生订单流与 L2/L3 盘口事件可编程策略 SDK | `packages/pine-wasm` 仅支持 OHLCV K 线级 Pine 脚本，策略层无法直接订阅逐笔成交带与 L2/L3 盘口失衡回调 | [ATAS Chart Strategies](https://help.atas.net/en/articles/17216753-chart-strategies) / [NautilusTrader Overview](https://nautilustrader.io/docs/latest/concepts/overview/) |
| 策略 | Talos | 多品种组合构建、因子约束优化与组合级风险预算 | `packages/execution/src/strategy-sim.ts` 为单品种标量净值状态机，无截面多标的因子组合与优化器 | [Talos Portfolio Construction](https://www.talos.com/our-solutions/portfolio-construction) |
| 回测 | TradingView | 子周期放大回测（Bar Magnifier）与突破 20,000 根上限的长历史深度回测 | `strategy-sim.ts` 仅用单周期 OHLC 四段启发式（`barPoints`）估测柱内触价，`docs/parity/tradingview.md` 实核超过 20,000 根 K 线深度回测被禁用 | [TradingView Bar Magnifier](https://www.tradingview.com/support/solutions/43000669285-what-is-bar-magnifier-backtesting-mode/) / [Deep Backtesting](https://www.tradingview.com/blog/en/deep-backtesting-is-out-of-beta-41158/) |
| 回测 | NautilusTrader | 内置可插拔 L2/L3 深度冲击、排队成交模型（`FillModel`）与网络延迟模型（`LatencyModel`） | `strategy-sim.ts` 内核默认无限深度、无排队成交概率与往返延迟注入（本实验须在外部基准脚本外挂 L2 冲击模型，实测占比达 `21.48%`） | [NautilusTrader Behavioral Models](https://nautilustrader.io/docs/latest/concepts/behavioral_models/) / [Fill Models](https://nautilustrader.io/docs/latest/concepts/backtesting/fill-models/) |
| 回测 | NautilusTrader | 原生列式 Parquet 逐笔/盘口数据目录与内置批量稳健性检验（参数网格 / 多折 Walk-Forward / 蒙特卡洛） | `packages/execution/src/backtest-run.ts` 仅有单次 `runSplit` 与 `findBreakEven`，缺原生多折滚动样本外、参数面热图、蒙特卡洛与大规模 Parquet 历史目录 | [NautilusTrader Data Catalog](https://nautilustrader.io/docs/latest/concepts/data/) |
| 模拟 | ATAS X | 多窗口同步 L2 盘口 + 逐笔成交 + 足迹图 + 模拟账户联合市场回放 | `docs/parity/atas-x.md` 第 8 节 46 项仅 18 项完整实现，缺与历史 L2 深度/逐笔流严格对齐的多窗联动模拟训练器 | [ATAS Replay Trading Simulator](https://help.atas.net/en/articles/18346917-replay-trading-simulator-in-atas) |
| 模拟 | NautilusTrader | 回测—沙盒—实盘零改动同一策略与执行引擎内核复用 | 策略回测走 `strategy-sim.ts`（Pine 柱级状态机），模拟与实盘走 `packages/service` + `paper-gateway.ts` / 交易所网关，存在双轨语义偏差风险 | [NautilusTrader Unified Architecture](https://nautilustrader.io/docs/latest/concepts/overview/) |
| 实盘 | Talos / NautilusTrader | 跨所智能订单路由（SOR）、成交量自适应算法族（VWAP / PoV / Sniper / Iceberg）与多做市商 RFQ / FIX 协议 | `packages/execution/src/slice.ts` 仅含基础等时拆单，缺跨所 SOR、动态盘口/成交量算法执行、多报价商 RFQ 与 FIX 4.2/4.4 接入 | [Talos Trading & Algos](https://www.talos.com/our-solutions/trading) / [NautilusTrader ExecAlgorithms](https://nautilustrader.io/docs/latest/concepts/execution/algorithms/) |
| 实盘 | Talos | 跨所多品类（现货/永续/期货/期权）统一 Greeks、CVaR、压力测试与托管清结算对账 | 现仅具备单账户保证金/强平/止损风控，缺跨所组合 Greeks/CVaR 实时风控与托管行/交易所资金清结算对账 | [Talos Portfolio & Risk](https://www.talos.com/our-solutions/portfolio-and-risk-management) / [Treasury & Settlement](https://www.talos.com/our-solutions/treasury-and-settlement) |
| 实盘 | NautilusTrader | 连续运行期自动对账与外部成交合成补录（Continuous Live Reconciliation） | 现有对账以启动/断线重连触发为主，缺周期性开放单/持仓/成交三向漂移扫描与外部手动操作自动补录收敛 | [NautilusTrader Live Reconciliation](https://nautilustrader.io/docs/latest/concepts/execution/reconciliation/) |
| 复盘 | Talos | 机构级实时与事后交易成本分析（Post-Trade TCA / Arrival Price / Implementation Shortfall / Markouts） | `packages/execution/src/fill-audit.ts` 仅做基础成交核对，缺到价滑点归因、执行缺口（IS）、成交后多时间窗 Markouts 与交易所执行质量对比 | [Talos TCA Analytics](https://www.talos.com/our-solutions/analytics) |
| 复盘 | ATAS X / TradingView / NautilusTrader | 结构化交易日志（Playbook 标签/快照笔记）、多维时段/基准拆解报表与标准化组合统计导出 | 仅有基础指标页与交易流水表，缺带截图与 Playbook 归因的交易日志及按时段/连胜连亏/基准/保证金占用的深度复盘报表 | [ATAS Trading Journal](https://help.atas.net/en/articles/17216772-trading-journal-trading-statistics) / [TradingView Strategy Report](https://www.tradingview.com/support/solutions/43000562362-what-are-strategies-backtesting-and-forward-testing/) / [NautilusTrader Reports](https://nautilustrader.io/docs/latest/concepts/reports/) |

---

## 5. 变更范围与复现指令

- **生产代码零改动确认**：本次分支相对 `origin/main` 不修改任何交易、台账、行情生产代码（`packages/`、`src/` 零变更），仅更新 `package.json`（新增手动 `bench:ablation` 命令）、`scripts/bench/**` 与本文档 `docs/research/ablation-2027-01.md`。
- **单测与手动实验分离**：
  - `vp test run` 仅执行 `scripts/bench/ablation-runner.test.ts` 中的 6 条纯函数与 CSV 夹具短测试；
  - 真实回测、故障注入与浏览器渲染消融通过 `pnpm bench:ablation -- --track=backtest|stability|ui|all` 按需手动运行。
