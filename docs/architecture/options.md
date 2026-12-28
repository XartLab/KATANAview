# 期权计算包 `@katanaview/options`

纯函数包（`packages/options`），不碰 DOM、Node 与网络，浏览器与本机服务加载同一份（#2448）。入口是
[`src/index.ts`](../../packages/options/src/index.ts)，每个字段的单位写在
[`src/types.ts`](../../packages/options/src/types.ts) 上。

## 单位

- 金额一律按计价货币、每一份标的；换成结算币种只经 `toSettle`（除以远期价）。
- `years` 按 365 天的年数，≤ 0 是已到期；`rate`、`vol` 是年化小数（0.5 是 50%）。
- `vega`、`rho` 是波动率、利率变 1.00 时的变化；`theta`、`charm` 是每天。
- 期权腿的 `forwardRatio`（远期价 ÷ 现价）必须给。远期价取不到时调用方写「—」并带原因，不建这条腿。

## 失败与边界

公开函数不返回 `Infinity`、`NaN`（`finite.test.ts` 用极端输入扫全部公开函数）。

- 返回 `Result` 的函数（反解、到期盈亏形状、零 Gamma 位、偏度、已实现波动率）算不出来时给 `{ ok: false, reason }`。
- 到期盈亏与尾部斜率只把舍入误差归零：和不超过各项量级 × 机器精度（按项数放大）才算 0，可精确表示的净额原样保留；原始和溢出是 `bad-input`。
- 零 Gamma 位二分撞上敞口正好为零的点时再看两侧符号，不是由负转正返回 `no-sign-change`。
- 返回数或一组读数的函数（`price`、`greeks`、`higherGreeks`、`toSettle`、`positionPnl`、`positionGreeks`、
  `deltaHedge`、`dealerGamma`）算不出来时给 `null`；`scenarioGrid` 逐格给 `null`。界面显示「—」。
- 到期盈亏无界时 `maxProfit`、`maxLoss` 是 `'unbounded'`。
- 未到期而波动率为 0 按 σ→0 的极限算。正好平值时 Gamma 发散，`greeks` 与 `dealerGamma` 给 `null`。
- 情景里把波动率平移到非正时代用 `MIN_VOL`（见 `Scenario.volShift`）。
- `gammaFlip` 只认区间下端为负、上端为正；做市商持仓方向是假设，界面必须常驻显示（见 `dealer-gamma.ts` 文件头）。
