// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { AUTO_SIZE } from '@katana-ui/react/quant/format'
import { drawFlow, rowHeightOf, TIER_ALPHA, type FlowDrawOptions, type FlowPalette } from './tl-draw'
import type { FlowRow, FlowSection } from './tl-model'

type Call = { op: string; args: unknown[]; fill: unknown; alpha: number }
/** 记录型画布：字宽按每个字 6px。 */
function recorder() {
  const calls: Call[] = []
  const state: Record<string, unknown> = { globalAlpha: 1 }
  const g = new Proxy(state, {
    get(target, key: string) {
      if (key in target) return target[key]
      if (key === 'measureText') return (text: string) => ({ width: text.length * 6 })
      return (...args: unknown[]) =>
        calls.push({ op: key, args, fill: target.fillStyle, alpha: target.globalAlpha as number })
    },
    set(target, key: string, value) {
      target[key] = value
      return true
    },
  }) as unknown as CanvasRenderingContext2D
  return { g, calls }
}

const PALETTE: FlowPalette = {
  text: '#fff',
  muted: '#888',
  buy: '#0f0',
  sell: '#f00',
  neutral: '#ccc',
  mark: '#333',
  markText: '#aaa',
  altRow: null,
}
const row = (patch: Partial<FlowRow>): FlowRow => ({
  id: 'r',
  time: 0,
  side: 'buy',
  price: 100,
  notional: 1_000,
  bps: null,
  tier: 1,
  ...patch,
})
const options = (section: FlowSection): FlowDrawOptions => ({
  section,
  width: 400,
  height: 200,
  rowHeight: 25,
  palette: PALETTE,
  family: 'sans-serif',
  fontSize: 12,
  decimals: 1,
  size: AUTO_SIZE,
  venueMark: 'BN',
  sideNames: { long: '多头', short: '空头' },
  now: 5_000,
})

/** 每一行的底色：颜色、透明度、高。 */
const backgrounds = (calls: Call[]) =>
  calls
    .filter((call) => call.op === 'fillRect' && call.args[2] === 400 && call.alpha < 1)
    .map((call) => [call.fill, call.alpha, call.args[3]])
/** 每个箭头的尖朝上还是朝下（第三个点在前两个点之上就是朝上）。 */
const arrows = (calls: Call[]) => {
  const out: string[] = []
  calls.forEach((call, index) => {
    if (call.op !== 'moveTo') return
    const tip = calls[index + 2]
    out.push((tip.args[1] as number) < (call.args[1] as number) ? 'up' : 'down')
  })
  return out
}

describe('成交与强平的画法', () => {
  it('成交按主动方着色：买绿、向上；卖红、向下；底色按档位一档比一档浓，最后一档行加高', () => {
    const { g, calls } = recorder()
    drawFlow(g, [row({ side: 'buy', tier: 1 }), row({ side: 'sell', tier: 4, notional: 60_000 })], options('trades'))
    expect(backgrounds(calls)).toEqual([
      ['#0f0', TIER_ALPHA[1], 25],
      ['#f00', TIER_ALPHA[4], 40],
    ])
    expect(arrows(calls)).toEqual(['up', 'down'])
    expect(rowHeightOf(row({ tier: 4 }), 25)).toBe(40)
    // 最后一档的字加粗、大两号。
    expect(calls.some((call) => call.op === 'fillText' && call.args[0] === '$60.0K')).toBe(true)
  })

  it('强平反过来：多头被强平（卖出）是绿行、向上，写「多头」；空头被强平（买入）是红行、向下，写「空头」', () => {
    const { g, calls } = recorder()
    drawFlow(g, [row({ side: 'sell' }), row({ side: 'buy' })], options('liquidations'))
    expect(backgrounds(calls).map(([color]) => color)).toEqual(['#0f0', '#f00'])
    expect(arrows(calls)).toEqual(['up', 'down'])
    const texts = calls.filter((call) => call.op === 'fillText').map((call) => [call.args[0], call.fill])
    expect(texts).toContainEqual(['多头', '#0f0'])
    expect(texts).toContainEqual(['空头', '#f00'])
  })

  it('一行写交易所标志、价格、bps 差、金额、多久以前', () => {
    const { g, calls } = recorder()
    drawFlow(g, [row({ price: 100.5, bps: 50, notional: 1_206, time: 2_000 })], options('trades'))
    expect(calls.filter((call) => call.op === 'fillText').map((call) => call.args[0])).toEqual([
      'BN',
      '100.5',
      '+50 bps',
      '$1.2K',
      '3s',
    ])
  })

  it('画到画布底就停', () => {
    const { g, calls } = recorder()
    drawFlow(
      g,
      Array.from({ length: 20 }, (_, index) => row({ id: String(index) })),
      options('trades'),
    )
    expect(backgrounds(calls)).toHaveLength(8)
  })
})
