// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '../model/types'
import { barDelta } from './order-flow'
import { emptyOutput, type MarkShape, type StudyDef, type StudyInputs, type StudyOutput } from './types'

// 吸收（Absorption）。判据是我们自己定的，没有搬 ATAS 的算法：
//   - ATAS 帮助文章（https://help.atas.net/en/support/solutions/articles/72000641183-absorption，2026-10-26 读）只有一句
//     「在指标设置窗口里添加」，设置一节显示「Loading...」，正文没有加载出来，所以拿不到它的参数与条件，不假装照它。
//   - 含义来自票 #606 与 OpenMarket 的 Absorption 用法（docs/parity/openmarket.md W17：「大量单边成交没推动价格的 K 线，
//     被吸收那边打点」，读自 https://openmarket.xyz/wrun/cookbook/overview）：某处主动成交很大、价格却没有穿过去。
// 判据（按柱，第 0 根不判，因为没有前面的柱可比）。设前 period 根（不够按已有的）的平均成交量为 V、平均振幅（高 − 低）为 R：
//   1. 量大：这一根成交量 ≥ volumeFactor × V；
//   2. 单边：|Delta| ÷ 成交量 ≥ dominance，主动方向 dir = Delta 的符号（主动买 +1、主动卖 −1）；
//   3. 价格没走出去：dir × (收 − 开) ≤ progress × R（主动那边几乎没推动价格，反向走了更算）。
// 三条都满足就是吸收：主动买被吸收（对手的挂单接住了，偏空）在这一根的最高价上方打点，用跌色；
// 主动卖被吸收（偏多）在最低价下方打点，用涨色。点打在被吸收那边的极值上，价格就是那一根的高 / 低。
// 限制：只看一根柱整体的买卖量与涨跌，没有按价位找「具体哪一档」被吸收（那要逐档的吸收量与挂单量，柱上没有挂单数据）；
// 柱上没有主动买卖（数据源没给逐笔也没给主动买入量）时不出点。Delta 指标里的「吸收点」是另一个判据，互不影响。
//
// 默认阈值（#1136）：按真实行情量出来，定在让约 2–5% 的柱命中的位置。原来的 2 倍 / 0.6 / 0.2 是自拟的。
// 数据：币安现货公开接口（https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval=1m，2026-11-16 UTC 录）
// 2026-11-08 00:00 至 2026-11-15 00:00 UTC 一整周 10080 根（没有缺口），period 取默认 20，可判的 10060 根；
// 另核对了 e2e/fixtures/btcusdt-1m.ts 的 150 根（2026-10-06 录；票里写的是「永续」，逐根对过，跟同一时段的现货 BTCUSDT 量、主动买量、
// 收盘价 150 根全部一致，是现货）。永续的 K 线（fapi.binance.com）在录制的机器上拿不到（451），没有量永续。
// 整周里三个量的分位数（p50 / p75 / p90 / p95）：
//   - 量 ÷ 前 20 根均量：0.73 / 1.20 / 2.05 / 3.03；
//   - |Delta| ÷ 量：0.34 / 0.56 / 0.74 / 0.84；
//   - 方向 × 实体 ÷ 前 20 根均振幅：0.33 / 0.84 / 1.44 / 1.93。
// 原默认（2 / 0.6 / 0.2）在这一周只命中 1.07%（108 根）。取值：量的门槛 2 倍不动（约整周 p90，「量大」本来就该是少数柱），
// 另两个放宽；在「整周、2026-11-14 那一天（e2e/fixtures/btcusdt-1m-day.ts）、150 根的那份三份都落在 2–5%」的组合里，
// 取整周最接近 3% 的：|Delta| ÷ 量 ≥ 0.4（整周 p58，约七三开）、推进 ≤ 0.6 倍均振幅（整周 p65）。
// 命中：整周 2.62%、那一天 2.29%、150 根那份 4.70%。单边与推进放宽到这里以后，「吸收」更多是「放量而且偏一边、价格没走出多远」，
// 不再是「几乎纹丝不动」；要更严就在参数里调回去。

const COLORS = { up: '#5bd36b', down: '#ff5a5a' }

const n = (inputs: StudyInputs, key: string) => Number(inputs[key]) || 0

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length

export function absorption(bars: readonly Bar[], inputs: StudyInputs): StudyOutput {
  const period = Math.max(1, Math.floor(n(inputs, 'period')))
  const volumeFactor = n(inputs, 'volumeFactor')
  const dominance = n(inputs, 'dominance')
  const progress = n(inputs, 'progress')
  const shapes: MarkShape[] = []
  for (let index = 1; index < bars.length; index++) {
    const bar = bars[index]
    const delta = barDelta(bar)
    if (delta === null || delta === 0 || bar.volume <= 0) continue
    const before = bars.slice(Math.max(0, index - period), index)
    if (bar.volume < volumeFactor * mean(before.map((item) => item.volume))) continue
    if (Math.abs(delta) / bar.volume < dominance) continue
    const dir = delta > 0 ? 1 : -1
    if (dir * (bar.close - bar.open) > progress * mean(before.map((item) => item.high - item.low))) continue
    shapes.push(
      dir > 0
        ? { index, position: 'above', shape: 'circle', color: COLORS.down }
        : { index, position: 'below', shape: 'circle', color: COLORS.up },
    )
  }
  return { ...emptyOutput(), marks: { shapes } }
}

export const ABSORPTION: StudyDef = {
  id: 'absorption',
  title: 'Absorption',
  short: 'Absorption',
  overlay: true,
  precision: null,
  needs: 'trades',
  inputs: [
    { key: 'period', label: 'Bars to compare', type: 'int', default: 20, min: 1, max: 10_000 },
    {
      key: 'volumeFactor',
      label: 'Volume at least × average',
      type: 'float',
      default: 2,
      min: 0,
      max: 1000,
      step: 0.1,
    },
    {
      key: 'dominance',
      label: 'One-sided share (|Delta| / volume)',
      type: 'float',
      default: 0.4,
      min: 0,
      max: 1,
      step: 0.05,
    },
    {
      key: 'progress',
      label: 'Max price advance (× average range)',
      type: 'float',
      default: 0.6,
      min: 0,
      max: 100,
      step: 0.05,
    },
  ],
  compute: absorption,
}
