// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '../model/types'
import { fade, MUTED, upDown } from './study-kit'
import { emptyOutput, type Level, type Series, type StudyDef } from './types'

// 振幅（A 股的量价副图，TSP 对齐表 I03）：每根 (最高 − 最低) ÷ 上一根收盘 × 100%。
// 口径照 tick-stock-panel（MIT）backend/app/indicators/pipeline.py 的 amplitude（shy3130/tick-stock-panel@51f0929，2026-12-06 读），
// 按本包的指标写法重写，没有拷代码：上一根收盘 ≤ 0 或没有上一根（第一根、新股首日）时没有值；TSP 存的是比值，这里 ×100 画成百分数。
// 金样例由 TSP 的 compute_indicators 真跑出来（fixtures/tsp-volume-price.json），amplitude.test.ts 逐项对。
//
// 周期：任何周期都按「这一根的高低 ÷ 上一根的收盘」算（分钟、周 K 也一样），跟 TSP 只在日 K 上算的口径在日 K 上一致；
// 上一根收盘是 K 线里的上一根（停牌缺日时就是停牌前最后一根），不是交易所给的昨收（除权日 K 线一般已复权，新股首日没有上一根）。
//
// 涨跌停参考线（比 TSP 多的）：品种有涨跌幅时（StudyEnv.market.priceLimitPercent，宿主照市场包 rules.ts 按板别、ST、上市天数算好给），
// 在 1 × 与 2 × 涨跌幅处各画一条虚线：振幅到 1 × 是一个板宽（如平开拉到涨停），到 2 × 就是从跌停到涨停（地天板 / 天地板）。依据：振幅 = (高 − 低) ÷ 昨收，
// 涨停价 − 跌停价 = 2 × 涨跌幅 × 昨收（深交所《交易规则（2026年修订）》3.3.14，取整到价位前），所以一个来回正好 2 × 涨跌幅：
// 主板 10% → 20%，创业板、科创板 20% → 40%，北交所 30% → 60%（数都来自 rules-cn.ts 的出处，这里不另写）。
// 只画当前这一刻的板别（创业板 2020-08-24 前是 10%，历史 K 线上不换线）。没有涨跌幅（新股前几天、加密货币）不画。

export function amplitude(bars: readonly Bar[]): Series {
  return bars.map((bar, index) => {
    const prev = bars[index - 1]?.close
    return prev !== undefined && prev > 0 ? ((bar.high - bar.low) / prev) * 100 : null
  })
}

/** 柱的透明度：照成交量副图的柱（volume.ts 的 0.55），参考线比柱淡、不抢眼。 */
const BAR_ALPHA = 0.55

export const AMPLITUDE: StudyDef = {
  id: 'amplitude',
  title: 'Amplitude',
  short: 'Amp',
  overlay: false,
  precision: 2,
  // 值是百分数：读数与轴写「2.02%」，跟图例上的「涨跌 −2.62%」一个写法，不会被看成 2.02 元。
  unit: '%',
  inputs: [{ key: 'limitLine', label: 'Limit-to-limit line', type: 'bool', default: true, legend: false }],
  compute: (bars, inputs, env) => {
    const { up, down } = upDown(env)
    const values = amplitude(bars)
    const limit = env.market?.priceLimitPercent
    // 两条线都不参与价格轴的自动缩放（fit: false）：日常振幅几个点，把 40% 的线算进去柱会被压成一条缝；
    // 哪天振幅真的够到一个板、两个板，那根柱把轴撑上去，线就在柱顶出现。
    const levels: Level[] =
      inputs.limitLine && limit
        ? [
            { value: limit, color: MUTED, dashed: true, fit: false },
            { value: 2 * limit, color: MUTED, dashed: true, fit: false },
          ]
        : []
    return {
      ...emptyOutput(),
      plots: [
        {
          key: 'amplitude',
          title: 'Amplitude',
          kind: 'histogram',
          values,
          color: up,
          colors: bars.map((bar) => fade(bar.close >= bar.open ? up : down, BAR_ALPHA)),
        },
      ],
      levels,
    }
  },
}
