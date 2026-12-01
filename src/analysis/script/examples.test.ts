// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { parseScript } from './definition'
import { compileScript, runScript } from '@katanaview/script/engine'
import {
  DOJI_SCRIPT,
  EXAMPLE_SCRIPTS,
  HAMMER_SCRIPT,
  LIMIT_UP_SCRIPT,
  MA_CROSS_SCRIPT,
  TURTLE_SCRIPT,
} from './examples'
import { BAR_FIELDS } from './protocol'

beforeAll(() => activateLocale('zh-CN'))

/** 每根 [开, 高, 低, 收]。 */
async function runBars(script: object, bars: number[][], inputs: number[]) {
  const check = parseScript(JSON.stringify(script))
  if (!check.ok) throw new Error(check.problems.join('; '))
  const compiled = await compileScript(check.definition.source)
  if (!compiled.ok) throw new Error(compiled.error)
  const packed = new Float64Array(bars.length * BAR_FIELDS)
  bars.forEach(([open, high, low, close], index) =>
    packed.set([index * 60_000, open, high, low, close, 1], index * BAR_FIELDS),
  )
  return runScript(compiled.module, packed, check.definition.outputs.length, Float64Array.from(inputs)).outputs.map(
    (column) => Array.from(column).map((value) => (Number.isNaN(value) ? null : value)),
  )
}

/** 跑一遍，交回策略意图（每根 [开, 高, 低, 收]）。 */
async function intentsOf(script: object, bars: number[][], inputs: number[]) {
  const check = parseScript(JSON.stringify(script))
  if (!check.ok) throw new Error(check.problems.join('; '))
  const compiled = await compileScript(check.definition.source)
  if (!compiled.ok) throw new Error(compiled.error)
  const packed = new Float64Array(bars.length * BAR_FIELDS)
  bars.forEach(([open, high, low, close], index) =>
    packed.set([index * 60_000, open, high, low, close, 1], index * BAR_FIELDS),
  )
  return runScript(compiled.module, packed, check.definition.outputs.length, Float64Array.from(inputs)).intents
}

const flat = (closes: number[]) => closes.map((close) => [close, close, close, close])

describe('示例策略', () => {
  it('三个示例策略都带 strategy、都编译得过', async () => {
    for (const script of [MA_CROSS_SCRIPT, TURTLE_SCRIPT, LIMIT_UP_SCRIPT]) {
      const check = parseScript(JSON.stringify(script))
      expect(check.ok && check.definition.strategy !== undefined).toBe(true)
      expect((await compileScript(script.source)).ok).toBe(true)
    }
  })

  it('均线交叉：长度 1 / 3 时，快线就是收盘价；上穿进多、下穿平仓', async () => {
    // 慢线 k = 0.5：收 10,10,14 → 慢 10,10,12，第 2 根 14 > 12 且前一根 10 ≤ 10，上穿；第 3 根收 8：慢 10，快 8 < 10、前一根 14 ≥ 12，下穿。
    expect(await intentsOf(MA_CROSS_SCRIPT, flat([10, 10, 14, 8]), [1, 3])).toEqual([
      { bar: 2, kind: 'entry', signal: 0, direction: 1, qty: null },
      { bar: 3, kind: 'close', signal: 0 },
    ])
  })

  it('海龟：收盘突破前 3 根最高价进多，跌破前 2 根最低价离场', async () => {
    // 前 3 根最高 11，第 3 根收 12 突破；第 4 根收 9 跌破前 2 根（第 2、3 根）最低 10。
    const bars = [
      [10, 11, 9, 10],
      [10, 11, 10, 10.5],
      [10.5, 11, 10, 10.8],
      [11, 12, 10.5, 12],
      [11, 11, 8, 9],
    ]
    expect(await intentsOf(TURTLE_SCRIPT, bars, [3, 2])).toEqual([
      { bar: 3, kind: 'entry', signal: 0, direction: 1, qty: null },
      { bar: 4, kind: 'close', signal: 0 },
    ])
  })

  it('打板：收盘封在涨停价（前收 10 → 11.00，收 = 高）那天进，下一根就平', async () => {
    const bars = [
      [10, 10, 10, 10],
      [10.2, 11, 10.1, 11],
      [11.5, 12, 11, 11.2],
      [11.2, 12.32, 11.2, 12.2],
    ]
    // 第 3 根收 12.2 < 涨停 12.32，不算。
    expect(await intentsOf(LIMIT_UP_SCRIPT, bars, [10])).toEqual([
      { bar: 1, kind: 'entry', signal: 0, direction: 1, qty: null },
      { bar: 2, kind: 'close', signal: 0 },
    ])
  })
})

describe('内置示例脚本', () => {
  it('示例都是合规的指标脚本，标题不重复', () => {
    for (const example of EXAMPLE_SCRIPTS) expect(parseScript(example.script).ok).toBe(true)
    const titles = EXAMPLE_SCRIPTS.map((example) => {
      const check = parseScript(example.script)
      return check.ok ? check.definition.title : ''
    })
    expect(new Set(titles).size).toBe(EXAMPLE_SCRIPTS.length)
  })

  // 默认参数：影线是实体的 2 倍、前一根往前 3 根定趋势（不含形态这一根）、实体 ≤ 全幅 30%、另一侧影线 ≤ 全幅 10%。
  const falling = [
    [20, 20.5, 19.5, 19.8],
    [19.8, 20, 18.8, 19],
    [19, 19.2, 18, 18.2],
    [18.2, 18.4, 17, 17.2],
  ]

  it('锤子线：前 3 根下跌、实体小、下影线 ≥ 2 倍实体、上影线很短才写低点；趋势不对或下影线不够不写', async () => {
    const [hammer, star] = await runBars(
      HAMMER_SCRIPT,
      [
        ...falling,
        [17.1, 17.2, 15.6, 17.15], // 实体 0.05、下影 1.5、上影 0.05（全幅 1.6 的 3%）：锤子线，低点 15.6
        [17.15, 17.5, 17, 17.4], // 普通阳线
      ],
      [2, 3, 30, 10],
    )
    expect(hammer).toEqual([null, null, null, null, 15.6, null])
    expect(star).toEqual([null, null, null, null, null, null])
    // 同样的形状出现在上涨之后不是锤子线（上涨后是上吊线，这里不画）。
    const [rising] = await runBars(
      HAMMER_SCRIPT,
      [
        [10, 10.5, 9.8, 10.4],
        [10.4, 11, 10.3, 10.9],
        [10.9, 11.5, 10.8, 11.4],
        [11.4, 12, 11.3, 11.9],
        [12, 12.1, 10.5, 12.05],
      ],
      [2, 3, 30, 10],
    )
    expect(rising).toEqual([null, null, null, null, null])
  })

  it('射击之星：前 3 根上涨、上影线 ≥ 2 倍实体、下影线很短才写高点', async () => {
    const [hammer, star] = await runBars(
      HAMMER_SCRIPT,
      [
        [10, 10.5, 9.8, 10.4],
        [10.4, 11, 10.3, 10.9],
        [10.9, 11.5, 10.8, 11.4],
        [11.4, 12, 11.3, 11.9],
        [12, 13.6, 11.95, 12.05], // 实体 0.05、上影 1.55、下影 0.05：射击之星，高点 13.6
      ],
      [2, 3, 30, 10],
    )
    expect(star).toEqual([null, null, null, null, 13.6])
    expect(hammer).toEqual([null, null, null, null, null])
  })

  it('趋势不含形态这一根：这一根自己收高了不影响趋势判断，要看前一根往前；实体上限是参数', async () => {
    const [hammer] = await runBars(
      HAMMER_SCRIPT,
      [
        [20, 20.5, 19.5, 19.8],
        [19.8, 20, 18.8, 19],
        [19, 19.2, 18, 18.2],
        [18.2, 18.4, 17, 17.2],
        [17.1, 18.1, 15.6, 18], // 收阳到 18：若把这一根算进趋势，18 比 3 根前的 19.8 还低；这里看前一根（17.2），前面是跌的
      ],
      [2, 3, 30, 10],
    )
    expect(hammer).toEqual([null, null, null, null, null]) // 实体 0.9 超过全幅 2.5 的 30%，不是锤子线
    const [relaxed] = await runBars(
      HAMMER_SCRIPT,
      [
        [20, 20.5, 19.5, 19.8],
        [19.8, 20, 18.8, 19],
        [19, 19.2, 18, 18.2],
        [18.2, 18.4, 17, 17.2],
        [17.1, 18.1, 15.6, 18],
      ],
      [1.5, 3, 60, 10], // 实体上限放宽到 60%、影线倍数放到 1.5：趋势照前一根看，成立
    )
    expect(relaxed).toEqual([null, null, null, null, 15.6])
  })

  it('十字星：实体不超过全幅的 10% 才写高点；全幅为 0 的根不写', async () => {
    const [doji] = await runBars(
      DOJI_SCRIPT,
      [
        [10, 11, 9, 10.1], // 实体 0.1、全幅 2：5%，是
        [10, 11, 9, 10.5], // 实体 0.5：25%，不是
        [10, 10, 10, 10], // 全幅 0，不算
        [10, 12, 8, 10.2], // 实体 0.2、全幅 4：5%，是
      ],
      [10],
    )
    expect(doji).toEqual([11, null, null, 12])
  })
})
