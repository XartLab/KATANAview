// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '../model/types'
import { sma } from './moving-averages'
import { AMBER, BLUE, int, line, n, out } from './study-kit'
import type { Series, StudyDef } from './types'

// 振幅（#2719，TSP 对齐表 I03）：(最高 − 最低) ÷ 昨收 × 100%，昨收取前一根 K 线的收盘价。
// 口径照 TSP backend/app/indicators/pipeline.py 的 amplitude（`when(close.shift(1) > 0).then((high - low) / close.shift(1))`，
// MIT，读自 51f0929，2026-12-06）：昨收不是正数（缺昨收、数据坏行）的那根为空。TSP 存小数，这里乘 100 写成百分数。
// 停牌照 TSP 先剔掉再算（tivelo_data/legacy/frame.py 的 filter_halt_days：量与额都为 0 的那天不进序列）：Bar 没有成交额，只看量，
// 量为 0 的柱自己为空，也不当后一根的昨收（后一根的昨收是停牌前最后一根的收盘）。
// 复权：宿主给的是复权后的柱（价格都乘过复权因子），这里照算，所以除权日不会因为价格跳空多出一根假的大振幅。
// 金样例：tsp-indicators.vectors.json（生成办法见 amplitude.test.ts）。

/** 量为 0 的柱当停牌（照 TSP filter_halt_days，只看量）。 */
export const halted = (bar: Bar) => bar.volume === 0

/** 每根的振幅（百分数）；第一根、停牌柱、昨收不是正数的为 null。 */
export function amplitude(bars: readonly Bar[]): Series {
  const values: Series = []
  let previous: number | null = null
  for (const bar of bars) {
    if (halted(bar)) {
      values.push(null)
      continue
    }
    values.push(previous !== null && previous > 0 ? ((bar.high - bar.low) / previous) * 100 : null)
    previous = bar.close
  }
  return values
}

export const AMPLITUDE: StudyDef = {
  id: 'amplitude',
  title: 'Amplitude',
  short: 'Amp',
  overlay: false,
  precision: 2,
  // 值是百分数：图例与价格轴写「1.22%」，不写成像倍数的「1.22」。
  unit: '%',
  // 均线默认关：图例上不写这个参数，免得默认状态写一个「0」。
  inputs: [{ ...int('ma', 'MA length (0 = off)', 0, 0, 500), legend: false }],
  compute: (bars, inputs) => {
    const values = amplitude(bars)
    const plots = [line('amplitude', 'Amplitude %', values, AMBER)]
    if (n(inputs, 'ma') > 0) plots.push(line('ma', 'MA', sma(values, n(inputs, 'ma')), BLUE))
    return out(plots)
  },
}
