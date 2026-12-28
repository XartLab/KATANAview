// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 原许可证（上游 shy3130/tick-stock-panel，MIT）：
//   MIT License
//   Copyright (c) 2026 tick-stock-panel contributors
//   Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
//   documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
//   rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
//   persons to whom the Software is furnished to do so, subject to the following conditions:
//   The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
//   Software.
//   THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
//   WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
//   COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
//   OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
import type { Bar } from '../model/types'
import { decimalPlaces } from './decimals'
import {
  computeKeyLevels,
  indicatorColumns,
  type KeyLevel,
  type KeyLevelGroup,
  type KeyLevelStrength,
} from './key-levels'
import {
  emptyOutput,
  type MarkEdge,
  type MarkLine,
  type Plot,
  type Series,
  type StudyDef,
  type StudyEnv,
  type StudyInput,
  type StudyInputs,
  type StudyOutput,
} from './types'

// 关键价位组（#2572，TSP 对齐表第 10 节 K03、K05、K07、K08、K11、K12）：一个指标把 TSP 的 11 组价位画在日 K 上，每组一个开关。
// 算法在 key-levels.ts（改写自 TSP 的 levels.py，MIT）；这里只管怎么画：
// - 水平价位（成交密集区、枢轴点、前高前低、缺口、斐波那契、整数关口）画成横线，价格写在线上；同一个价上的几条合成一条，字用「 · 」连起来。
// - 通道（布林带、三档 Keltner、ATR 波动通道）跟 TSP 的图一样画成随时间漂移的曲线，最新值在价格轴上标出。
// - 线型随强度：强实线、中虚线、弱点线（TSP 是改颜色透明度，这里用线型，不靠色差）。
// 默认只开成交密集区、枢轴点、前高前低三组（2026-12-02 用户定：TSP 全开，图上太乱）。
// 对齐卡里的「涨跌停价」那一组不在这个指标里：它要品种的涨跌幅规则与昨收，图表包不知道，由应用在品种详情的价位区块里加（src/panels/symbol-details）。
// 日 K 没有换手率，成交密集区不衰减（原版没有换手率列时同样如此）。

type Spec = {
  group: KeyLevelGroup
  /** 开关的参数键。 */
  key: string
  label: string
  color: string
  defaultOn: boolean
}

// 颜色用 KATANA 的系列色板（study-kit.ts）为底，同族的组深浅区分；TSP 的色（橙、紫、黄、青…）取了同样的色相。
export const KEY_LEVEL_SPECS: readonly Spec[] = [
  { group: 'sr', key: 'showSr', label: 'Volume nodes', color: '#e85a12', defaultOn: true },
  { group: 'pivot', key: 'showPivot', label: 'Pivot points', color: '#9a6fe0', defaultOn: true },
  { group: 'extreme', key: 'showExtreme', label: 'Prior highs and lows', color: '#b5841a', defaultOn: true },
  { group: 'boll', key: 'showBoll', label: 'Bollinger bands', color: '#3c86d8', defaultOn: false },
  { group: 'keltner_s', key: 'showKeltnerS', label: 'Keltner short', color: '#1fa3bb', defaultOn: false },
  { group: 'keltner_m', key: 'showKeltnerM', label: 'Keltner mid', color: '#4cc3d6', defaultOn: false },
  { group: 'keltner_l', key: 'showKeltnerL', label: 'Keltner long', color: '#86d6e3', defaultOn: false },
  { group: 'atr_stop', key: 'showAtr', label: 'ATR bands', color: '#ff5a5a', defaultOn: false },
  { group: 'gap', key: 'showGap', label: 'Gaps', color: '#d9527c', defaultOn: false },
  { group: 'fib', key: 'showFib', label: 'Fibonacci', color: '#e0a82e', defaultOn: false },
  { group: 'round', key: 'showRound', label: 'Round numbers', color: '#8b8b8b', defaultOn: false },
]

const CURVE_GROUPS: ReadonlySet<KeyLevelGroup> = new Set(['boll', 'keltner_s', 'keltner_m', 'keltner_l', 'atr_stop'])
const DASH: Record<KeyLevelStrength, MarkLine['dash']> = { strong: undefined, medium: 'dashed', weak: 'dotted' }
const STRENGTH_ORDER: Record<KeyLevelStrength, number> = { strong: 0, medium: 1, weak: 2 }

/**
 * 两条线的字至少隔多远（占现价的比例）才都写。引擎不把像素告诉指标，所以按经验定：字高约 12px，日 K 一屏一般装 20%～40% 的价格幅度、
 * 高约 400px，12px 就是 0.6%～1.2%，取 0.8%。待定：图表引擎给出像素后改成按像素避让（TSP 的 analysis-chart-model 是按像素排）。
 */
export const LABEL_GAP = 0.008

type Drawn = { value: number; levels: KeyLevel[] }

/** 同一个价（取整后相等）上的价位合成一条。 */
function mergeSamePrice(levels: readonly KeyLevel[], precision: number): Drawn[] {
  const byPrice = new Map<string, Drawn>()
  for (const level of levels) {
    const key = level.value.toFixed(precision)
    const drawn = byPrice.get(key)
    if (drawn) drawn.levels.push(level)
    else byPrice.set(key, { value: level.value, levels: [level] })
  }
  return [...byPrice.values()]
}

const isOn = (inputs: StudyInputs, spec: Spec) => inputs[spec.key] === true

/** 画哪些水平价位：开着的组，枢轴点只到 pivotRank 档。 */
function horizontalLevels(
  all: Record<KeyLevelGroup, KeyLevel[]>,
  inputs: StudyInputs,
): { spec: Spec; level: KeyLevel }[] {
  const out: { spec: Spec; level: KeyLevel }[] = []
  for (const spec of KEY_LEVEL_SPECS) {
    if (!isOn(inputs, spec) || CURVE_GROUPS.has(spec.group)) continue
    for (const level of all[spec.group])
      if (spec.group !== 'pivot' || (level.rank ?? 0) <= Number(inputs.pivotRank)) out.push({ spec, level })
  }
  return out
}

/** 一组通道画成的曲线：key、名字、每根的值。 */
function curves(bars: readonly Bar[], group: KeyLevelGroup): { key: string; title: string; values: Series }[] {
  const columns = indicatorColumns(bars)
  const band = (centre: Series, multiplier: number, sign: 1 | -1): Series =>
    centre.map((value, index) => {
      const atr = columns.atr14[index]
      return value === null || atr === null ? null : value + sign * multiplier * atr
    })
  switch (group) {
    case 'boll':
      return [
        {
          key: 'boll-upper',
          title: 'BB upper',
          values: columns.ma20.map((v, i) =>
            v === null || columns.std20[i] === null ? null : v + 2 * columns.std20[i]!,
          ),
        },
        { key: 'boll-basis', title: 'BB basis', values: columns.ma20 },
        {
          key: 'boll-lower',
          title: 'BB lower',
          values: columns.ma20.map((v, i) =>
            v === null || columns.std20[i] === null ? null : v - 2 * columns.std20[i]!,
          ),
        },
      ]
    case 'keltner_s':
      return [
        { key: 'keltner-s-upper', title: 'Keltner short upper', values: band(columns.ma20, 2, 1) },
        { key: 'keltner-s-lower', title: 'Keltner short lower', values: band(columns.ma20, 2, -1) },
      ]
    case 'keltner_m':
      return [
        { key: 'keltner-m-upper', title: 'Keltner mid upper', values: band(columns.ma60, 2.5, 1) },
        { key: 'keltner-m-lower', title: 'Keltner mid lower', values: band(columns.ma60, 2.5, -1) },
      ]
    case 'keltner_l':
      return [
        { key: 'keltner-l-upper', title: 'Keltner long upper', values: band(columns.ma120, 3, 1) },
        { key: 'keltner-l-lower', title: 'Keltner long lower', values: band(columns.ma120, 3, -1) },
      ]
    case 'atr_stop':
      // TSP 的 _build_series：close ± 2 × ATR 两条随时间走的线（水平价位表里另有 ±1.5 两条，只在价位表里）。
      return [
        {
          key: 'atr-upper',
          title: 'ATR band +2',
          values: bars.map((bar, i) => (columns.atr14[i] === null ? null : bar.close + 2 * columns.atr14[i]!)),
        },
        {
          key: 'atr-lower',
          title: 'ATR band -2',
          values: bars.map((bar, i) => (columns.atr14[i] === null ? null : bar.close - 2 * columns.atr14[i]!)),
        },
      ]
    default:
      return []
  }
}

export function keyLevelMarks(bars: readonly Bar[], inputs: StudyInputs, env: Pick<StudyEnv, 'tick'>): StudyOutput {
  if (bars.length === 0) return emptyOutput()
  const precision = Math.max(2, env.tick > 0 ? decimalPlaces(env.tick) : 2)
  const all = computeKeyLevels(bars, { precision })
  const close = bars[bars.length - 1].close

  const drawn = horizontalLevels(all, inputs)
  const merged = mergeSamePrice(
    drawn.map(({ level }) => level),
    precision,
  )
  const colorOf = new Map(KEY_LEVEL_SPECS.map((spec) => [spec.group, spec.color]))
  // 谁的字先占位：强的先、离现价近的先。占不到位的线照画、不写字。
  const strongest = (item: Drawn) => Math.min(...item.levels.map((level) => STRENGTH_ORDER[level.strength]))
  const order = [...merged].sort(
    (a, b) => strongest(a) - strongest(b) || Math.abs(a.value - close) - Math.abs(b.value - close),
  )
  const labelled = new Set<Drawn>()
  const placed: number[] = []
  for (const item of order) {
    if (placed.every((value) => Math.abs(value - item.value) / close >= LABEL_GAP)) {
      labelled.add(item)
      placed.push(item.value)
    }
  }
  const lines: MarkLine[] = merged.map((item) => {
    const lead = [...item.levels].sort((a, b) => STRENGTH_ORDER[a.strength] - STRENGTH_ORDER[b.strength])[0]
    const price = item.value.toFixed(precision)
    return {
      from: 0,
      to: null,
      price: item.value,
      // 给了 id，线能被指针命中：右键「对这个条件挂告警」用线的价（同价合并后一条线一个 id）。
      id: `level:${item.value.toFixed(precision)}`,
      color: colorOf.get(lead.group) ?? '#8b8b8b',
      width: 1,
      ...(DASH[lead.strength] ? { dash: DASH[lead.strength] } : {}),
      ...(labelled.has(item)
        ? { text: `${item.levels.map((level) => level.label).join(' · ')} ${price}`, textSide: 'right' as const }
        : {}),
    }
  })

  const plots: Plot[] = []
  const edges: MarkEdge[] = []
  for (const spec of KEY_LEVEL_SPECS) {
    if (!isOn(inputs, spec) || !CURVE_GROUPS.has(spec.group)) continue
    for (const curve of curves(bars, spec.group))
      plots.push({ key: curve.key, title: curve.title, kind: 'line', values: curve.values, color: spec.color })
    // 最新值在价格轴上标出（TSP 在右侧留白里写端点的字）。
    for (const level of all[spec.group])
      edges.push({ price: level.value, color: spec.color, width: 0, length: 0, axis: true })
  }
  return { ...emptyOutput(), plots, marks: { lines, edges } }
}

const flag = (spec: Spec): StudyInput => ({
  key: spec.key,
  label: spec.label,
  type: 'bool',
  default: spec.defaultOn,
  legend: false,
})

export const KEY_LEVELS: StudyDef = {
  id: 'key-levels',
  title: 'Key Level Groups',
  short: 'Key level groups',
  overlay: true,
  precision: null,
  inputs: [
    ...KEY_LEVEL_SPECS.map(flag),
    // 枢轴点画到第几档：1 = P 与 R1 / S1，3 = 再加 R3 / S3（TSP 的 pivotRank，默认 1）。
    { key: 'pivotRank', label: 'Pivot tiers shown', type: 'int', default: 1, min: 1, max: 3, legend: false },
  ],
  compute: (bars, inputs, env) => keyLevelMarks(bars, inputs, env),
}
