// SPDX-License-Identifier: AGPL-3.0-only
// 期权计算包的类型（#2448）。单位写在每个字段上：这个包里的希腊值单位是固定的，界面要换单位在界面换。

/** 看涨或看跌。 */
export type OptionKind = 'call' | 'put'

/** 算不出来时的原因；界面照它写「—」后面的说明，不写 0（docs/agents/invariants.md）。 */
export type OptionsFailure =
  /** 输入不是有限的正数（远期价、行权价、波动率）。 */
  | 'bad-input'
  /** 价格低于内在价值的折现值，没有哪个波动率能给出这个价。 */
  | 'below-intrinsic'
  /** 价格高于上界（看涨是折现后的远期价，看跌是折现后的行权价）。 */
  | 'above-bound'
  /** 已到期，价格只剩内在价值，反解不出波动率。 */
  | 'expired'
  /** 迭代到上限还没收敛。 */
  | 'no-convergence'
  /** 目标落在已有报价的范围之外，不外推。 */
  | 'out-of-range'
  /** 给定区间的两端不是由负变正（零 Gamma 位不在区间里）。 */
  | 'no-sign-change'
  /** 样本太少。 */
  | 'too-few-samples'
  /** 腿的到期日不止一个，这个读数只对单一到期日有定义。 */
  | 'mixed-expiries'

export type Result<T> = { ok: true; value: T } | { ok: false; reason: OptionsFailure }

/** Black-76 的输入。 */
export type Black76Input = {
  /** 远期价（该到期日的期货或合成期货价），计价货币。 */
  forward: number
  /** 行权价，计价货币。 */
  strike: number
  /** 到期年数 =（到期时刻 − 现在）的毫秒数 ÷ 365 天的毫秒数；≤ 0 表示已到期。 */
  years: number
  /** 连续复利的年利率，小数（0.05 是 5%）。 */
  rate: number
  /** 年化波动率，小数（0.5 是 50%）。 */
  vol: number
  kind: OptionKind
}

/** 一阶与二阶希腊值。全部按计价货币、每一份标的算；乘合约乘数与数量是调用方的事。 */
export type Greeks = {
  /** 价格对远期价的导数。 */
  delta: number
  /** Delta 对远期价的导数。 */
  gamma: number
  /** 波动率变 1.00（不是 1 个百分点）时价格的变化。 */
  vega: number
  /** 过一天（一年按 365 天）价格的变化，通常为负。 */
  theta: number
  /** 利率变 1.00 时价格的变化。 */
  rho: number
}

export type HigherGreeks = {
  /** 波动率变 1.00 时 Delta 的变化。 */
  vanna: number
  /** 波动率变 1.00 时 Vega 的变化。 */
  volga: number
  /** 过一天（一年按 365 天）Delta 的变化。 */
  charm: number
}

/** 仓位里的一条腿。 */
export type Leg =
  | {
      type: 'option'
      kind: OptionKind
      strike: number
      /** 估值时刻到到期的年数。 */
      years: number
      /** 这条腿现在的隐含波动率，小数。 */
      vol: number
      /**
       * 这个到期日的远期价 ÷ 现价，情景里现价变动时远期价按这个比例跟着变。必须给：
       * 交易所远期与合成远期都没有时调用方写「—」并带原因，不建这条腿；确知远期价等于现价时才传 1。
       */
      forwardRatio: number
      /** +1 买入，−1 卖出。 */
      side: 1 | -1
      /** 张数（正数）。 */
      quantity: number
      /** 一张合约对应多少份标的。 */
      multiplier: number
      /** 开仓价，计价货币、每一份标的。 */
      entryPrice: number
    }
  | {
      /** 永续、期货、现货：价值随现价一比一变动。 */
      type: 'linear'
      side: 1 | -1
      quantity: number
      multiplier: number
      entryPrice: number
    }

/** 情景：相对现在的变动。 */
export type Scenario = {
  /** 现价，计价货币。 */
  spot: number
  rate: number
  /** 各期权腿的波动率平移多少（0.1 是加 10 个波动率点）。平移后非正的一律按 MIN_VOL 算（仍为正的不抬高；
   *  腿自己的波动率为负或不是数时不套这条，结果是 null）：
   *  σ→0 的极限是折现内在价值，不当作算不出来；本 PR 的「兜底」声明了这条契约。 */
  volShift?: number
  /** 估值日往后拨多少年；超过某条腿的到期时那条腿按内在价值算。 */
  yearsForward?: number
}

export type PositionGreeks = {
  /** 合计 Delta（已乘数量、乘数、方向），单位是「份标的」。 */
  delta: number
  gamma: number
  vega: number
  theta: number
}
