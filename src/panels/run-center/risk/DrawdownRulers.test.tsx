// SPDX-License-Identifier: AGPL-3.0-only
import type { EngineInstance, EnginePosition, EngineSnapshot } from '@katanaview/market/wire/engine'
import type { EngineBudgetState } from '@katanaview/market/wire/engine-budget'
import { I18nProvider } from '@lingui/react'
import { renderToString } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { activateLocale, i18n } from '../../../i18n/i18n'
import { DrawdownRulers } from './DrawdownRulers'
import { stopGap } from '../watch-model'
import { attentionItems } from '../attention-model'
import {
  addDecimal,
  drawdownReached,
  multiplyDecimal,
  stepDrawdown,
  subtractDecimal,
} from '@katanaview/market/wire/engine-budget'
import { drawdownRulers, hitsAt } from './drawdown-ruler'
import { readRulerOpen, writeRulerOpen } from './ruler-open'

await activateLocale('zh-CN')

// 离回撤线还有多远：默认一行（最近的一条加按钮），展开才有滑杆、各策略的线和说明。点击在 e2e/run-center-fleet.spec.ts 里测。

const NOW = 10_000
const instance = (id: string, patch: Partial<EngineInstance> = {}): EngineInstance => ({
  id,
  catalogId: 'trend',
  catalogVersion: '1',
  account: 'OKX-001',
  symbols: ['BTC-USDT-SWAP.OKX'],
  params: {},
  state: 'running',
  fillsToday: null,
  pnlToday: null,
  drawdown: null,
  ...patch,
})
const drawdown = (stop: string | null, peakPnl: string | null, pnl: string | null, tripped = false) => ({
  stop,
  currency: 'USDT',
  peakPnl,
  pnl,
  tripped,
  reason: pnl === null ? '没有报价' : null,
})
const position = (strategyId: string): EnginePosition => ({
  instrumentId: 'BTC-USDT-SWAP.OKX',
  strategyId,
  positionSide: 'LONG',
  quantity: '2',
  avgPxOpen: '60000',
  realizedPnl: '0',
  unrealizedPnl: '40',
  priceTs: 1000,
  tsOpened: 1,
})
const snapshot = (instances: EngineInstance[], positions: EnginePosition[]): EngineSnapshot => ({
  engine: { node: 'n', exec: 'sandbox', venue: 'OKX', state: 'running', halted: null, ts: 1 },
  account: { accountId: 'OKX-001', balances: [] },
  strategies: [],
  catalog: [],
  instances,
  instruments: [{ instrumentId: 'BTC-USDT-SWAP.OKX', multiplier: '0.01', priceIncrement: '0.1', sizeIncrement: '1' }],
  orders: [],
  fills: [],
  fillsTotal: null,
  fillsTruncated: false,
  positions,
  interventions: null,
})
/** near 离线最近（还差 38）、far 还远、blind 引擎没报盈亏（算不准）、bare 没设线。 */
const fleet = snapshot(
  [
    instance('far', { drawdown: drawdown('500', '0', '0') }),
    instance('blind', { drawdown: drawdown('100', '0', null) }),
    instance('near', { drawdown: drawdown('100', '50', '-12') }),
    instance('bare'),
  ],
  [position('far'), position('near')],
)

const render = (shot = fleet, current = true, budgets: Record<string, EngineBudgetState> = {}, initialMove = 0) =>
  renderToString(
    <I18nProvider i18n={i18n}>
      <DrawdownRulers
        initialMove={initialMove}
        snapshot={shot}
        budgets={budgets}
        current={current}
        now={NOW}
        selected={null}
        onSelect={() => {}}
      />
    </I18nProvider>,
  ).replaceAll('<!-- -->', '')

const storage = (initial: string | null) => {
  const values = new Map<string, string>(initial === null ? [] : [['katana.runCenter.rulerOpen', initial]])
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  })
  return values
}

describe('离回撤线还有多远', () => {
  beforeEach(() => void storage(null))
  afterEach(() => vi.unstubAllGlobals())

  it('默认一行：最近的一条写哪个策略、还差多少，右边是「假如一起涨跌」，没有滑杆和各策略的线', () => {
    const html = render()
    expect(html).toContain('near')
    expect(html).toContain('还差 38')
    expect(html).toMatch(/<button[^>]*aria-expanded="false"[^>]*>[^<]*假如一起涨跌/)
    expect(html).not.toContain('role="slider"')
    expect(html).not.toContain('怎么算的')
    expect(html).not.toContain('kc-ruler-row')
    expect(html).not.toContain('没设回撤线')
    // 一行里只有最近的那个策略，远的不列。
    expect(html).not.toContain('far')
  })

  it('已碰线的先点名，最近的还没碰线的也写出来', () => {
    const html = render(
      snapshot(
        [instance('hit', { drawdown: drawdown('100', '0', '-101', true) }), ...fleet.instances],
        [position('near')],
      ),
    )
    expect(html).toContain('hit 已经碰线')
    expect(html).toContain('最近：near，还差 38')
  })

  it('余量算不准的策略不当最近的：收起时也点名写出，不会显得最安全', () => {
    const only = snapshot([instance('blind', { drawdown: drawdown('100', '0', null) })], [])
    const html = render(only)
    expect(html).toContain('余量算不准')
    expect(html).toContain('blind')
    expect(html).not.toContain('最近')
    expect(html).not.toContain('还差')
    expect(render()).toContain('余量算不准：blind')
  })

  it('展开：滑杆、各策略的线、怎么算的、算不准的提示、没设回撤线的名单都在', () => {
    storage('1')
    const html = render()
    expect(html).toMatch(/<button[^>]*aria-expanded="true"/)
    expect(html).toContain('role="slider"')
    expect(html.match(/kc-ruler-row/g)).toHaveLength(3)
    expect(html).toContain('怎么算的')
    expect(html).toContain('余量算不准：')
    expect(html).toContain('没设回撤线：bare')
    expect(html).toContain('所有持仓同一个幅度')
  })

  it('展开状态记在本机：写进去再读出来，存储坏了当作收起', () => {
    const values = storage(null)
    expect(readRulerOpen()).toBe(false)
    writeRulerOpen(true)
    expect(values.get('katana.runCenter.rulerOpen')).toBe('1')
    expect(readRulerOpen()).toBe(true)
    writeRulerOpen(false)
    expect(readRulerOpen()).toBe(false)
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('denied')
      },
      setItem: () => {
        throw new Error('denied')
      },
    })
    expect(readRulerOpen()).toBe(false)
    expect(() => writeRulerOpen(true)).not.toThrow()
  })

  it('数据旧了：收起的一行也写明，不说「最近」', () => {
    const html = render(fleet, false)
    expect(html).toContain('数据旧了')
    expect(html).not.toContain('最近：')
  })

  it('没有任何有线的策略：一行写几个没设线，展开才列名单', () => {
    const none = snapshot([instance('a'), instance('b')], [])
    const closed = render(none)
    expect(closed).toContain('2 个策略没设回撤线')
    expect(closed).not.toContain('没设回撤线：a')
    storage('1')
    expect(render(none)).toContain('没设回撤线：a、b')
  })

  it('拖动滑杆会碰线的策略：按涨跌幅数出来，算不准的不算进去', () => {
    const rows = drawdownRulers(fleet, {}, NOW)
    expect(hitsAt(rows, 0)).toEqual([])
    // near 已用 62、线 100、净持仓 1240：再跌 3.1% 碰线；far 线 500 离得远。
    expect(hitsAt(rows, -2)).toEqual([])
    expect(hitsAt(rows, -4)).toEqual(['near'])
    expect(hitsAt(rows, -10)).toEqual(['near'])
  })

  const budget = (patch: Partial<EngineBudgetState>): EngineBudgetState => ({
    budget: null,
    pending: null,
    drawdown: null,
    riskPaused: null,
    unpriced: [],
    ...patch,
  })

  it('碰线了但引擎还没停下：收起行写明，并进要处理', () => {
    const shot = snapshot([instance('a')], [position('a')])
    const budgets = {
      a: budget({
        budget: { drawdownStop: '100' },
        drawdown: '120',
        riskPaused: { at: 1, drawdown: '120', line: '100' },
      }),
    }
    const html = render(shot, true, budgets)
    expect(html).toContain('a 已经碰线')
    expect(html).toContain('还没停下，仍可能下单')
    const items = attentionItems(shot, budgets, [], NOW)
    expect(items.map((item) => item.text).join('\n')).toContain('a 碰线了，还没停下')
    // 已暂停的不重复报。
    const paused = snapshot([instance('a', { state: 'paused' })], [position('a')])
    expect(render(paused, true, budgets)).not.toContain('还没停下')
    expect(
      attentionItems(paused, budgets, [], NOW)
        .map((item) => item.text)
        .join('\n'),
    ).not.toContain('还没停下')
  })

  it('有持仓却没设回撤线：收起行点名，不说「没有会碰线的持仓」', () => {
    const shot = snapshot(
      [instance('flat', { drawdown: drawdown('100', '0', '0') }), instance('held')],
      [position('held')],
    )
    const html = render(shot)
    expect(html).toContain('没设线：held')
    expect(html).not.toContain('没有会碰线的持仓')
    expect(html).not.toContain('没设线：flat')
  })

  it('当前回撤到了线，没有暂停记录也算碰线：不再当最近的，实例行同一个说法', () => {
    const shot = snapshot(
      [instance('a', { state: 'paused' }), instance('b', { drawdown: drawdown('100', '50', '-12') })],
      [position('a'), position('b')],
    )
    const budgets = { a: budget({ budget: { drawdownStop: '100' }, drawdown: '120' }) }
    const rows = drawdownRulers(shot, budgets, NOW)
    expect(rows[0]).toMatchObject({ id: 'a', state: 'tripped' })
    const html = render(shot, true, budgets)
    expect(html).toContain('a 已经碰线')
    expect(html).toContain('最近：b')
    expect(html).not.toContain('最近：a')
    expect(stopGap(rows[0]!, null).text).toBe('已碰回撤线，已暂停')
  })

  /** 一个仓：数量 × 乘数 1 × 开仓价 = 敞口，浮盈 0，价是新的。 */
  const held = (id: string, value: string, patch: Partial<EnginePosition> = {}): EnginePosition => ({
    ...position(id),
    quantity: '1',
    avgPxOpen: value,
    unrealizedPnl: '0',
    priceTs: NOW,
    ...patch,
  })
  const unit = (shot: EngineSnapshot): EngineSnapshot => ({
    ...shot,
    instruments: [{ instrumentId: 'BTC-USDT-SWAP.OKX', multiplier: '1', priceIncrement: '0.1', sizeIncrement: '1' }],
  })

  it('滑杆假设用十进制精确算，跟服务同一个判断：恰好到线碰线，差一点不碰', () => {
    const at = (stop: string, value: string, move: number) =>
      hitsAt(
        drawdownRulers(
          unit(snapshot([instance('a', { drawdown: drawdown(stop, '0', '0') })], [held('a', value)])),
          {},
          NOW,
        ),
        move,
      )
    expect(at('0.315', '45', -0.7)).toEqual(['a'])
    expect(at('0.01', '6', -0.1)).toEqual([])
    expect(at('0.004', '10', 1)).toEqual([])
    expect(at('0.006', '6', -0.1)).toEqual(['a'])
    // 线 100，已用 80.82，多仓价值 1370：−1.4% 恰好到线。
    const shot = unit(snapshot([instance('b', { drawdown: drawdown('100', '80.82', '0') })], [held('b', '1370')]))
    expect(hitsAt(drawdownRulers(shot, {}, NOW), -1.4)).toEqual(['b'])
  })

  it('等设置、出错这类下不了单的状态：碰线只写已碰线，不说还没停下、不说叫它暂停了', () => {
    const shot = snapshot([instance('a', { state: 'needs_setup' })], [held('a', '1000', { unrealizedPnl: '-120' })])
    const budgets = { a: budget({ budget: { drawdownStop: '100' }, drawdown: '120' }) }
    for (const state of ['needs_setup', 'error', 'stopped'] as const) {
      const one = { ...shot, instances: [instance('a', { state })] }
      const html = render(one, true, budgets)
      expect(html).toContain('a 已经碰线')
      expect(html).not.toContain('还没停下')
      expect(
        attentionItems(one, budgets, [], NOW)
          .map((item) => item.text)
          .join('\n'),
      ).not.toContain('还没停下')
      expect(stopGap(drawdownRulers(one, budgets, NOW)[0]!, null).text).not.toContain('还没停下')
    }
    const running = { ...shot, instances: [instance('a', { state: 'running' })] }
    expect(render(running, true, budgets)).toContain('还没停下')
    const unknown = { ...shot, instances: [instance('a', { state: 'unknown' })] }
    expect(render(unknown, true, budgets)).toContain('还没停下')
  })

  it('滑杆摘要：有报价过期、算不准、没设线的持仓时，不断言没有策略碰线', () => {
    const shot = unit(
      snapshot(
        [
          instance('link', { drawdown: drawdown('100', '0', '0') }),
          instance('eth', { drawdown: drawdown('1', '0', '0') }),
          instance('held'),
        ],
        [held('link', '10'), held('eth', '1901', { priceTs: NOW - 100_000 }), held('held', '500')],
      ),
    )
    storage('1')
    const html = render(shot, true, {}, -1)
    expect(html).toContain('算得准的里没有碰线')
    expect(html).toContain('eth')
    expect(html).toContain('held')
    expect(html).toContain('算不准')
    expect(html).not.toContain('没有策略碰线')
    // 都算得准时才这么说。
    const sure = unit(snapshot([instance('link', { drawdown: drawdown('100', '0', '0') })], [held('link', '10')]))
    expect(render(sure, true, {}, -1)).toContain('-1.00% 时，没有策略碰线')
  })

  it('随机对比：同样的输入，界面的碰线结论等于服务端那个函数的结论', () => {
    let seed = 11
    const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
    const int = (max: number) => Math.floor(rand() * max)
    const pickOne = <T,>(items: T[]) => items[int(items.length)]!
    const decimal = (digits: number) => `${int(1000)}.${String(int(10 ** digits)).padStart(digits, '0')}`
    for (let round = 0; round < 400; round++) {
      const stop = pickOne([decimal(3), '0.004', '0.01', '0.315', '100'])
      const peak = decimal(2)
      const pnl = subtractDecimal(peak, pickOne(['0', '0.5', decimal(2)]))
      const value = pickOne([decimal(0), '45', '6', '10', '1370', decimal(2)])
      const move = pickOne([-0.7, -0.1, 1, -1.4, 0, -10, 10, Number((rand() * 20 - 10).toFixed(1))])
      const shot = unit(snapshot([instance('a', { drawdown: drawdown(stop, peak, pnl) })], [held('a', value)]))
      const [ruler] = drawdownRulers(shot, {}, NOW)
      // 服务：盈亏变成 pnl + 敞口×涨跌幅，回撤 = 高点 − 盈亏（不小于 0），不小于线就叫停。
      const gain = multiplyDecimal(multiplyDecimal(value, move.toFixed(4)), '0.01')
      const step = stepDrawdown({ peak }, addDecimal(pnl, gain))
      const expected = drawdownReached(step.drawdown, stop)
      // 已经在线上的，界面本来就写已碰线，不进滑杆的名单。
      if (ruler!.state !== 'line') continue
      expect(hitsAt([ruler!], move).length === 1, `${stop} ${peak} ${pnl} ${value} ${move}`).toBe(expected)
    }
  })

  it('随机的实例状态：收起行点名的风险，包含实例行和展开行里的全部风险', () => {
    let seed = 7
    const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
    const pick = <T,>(items: T[]) => items[Math.floor(rand() * items.length)]!
    for (let round = 0; round < 150; round++) {
      const count = 2 + Math.floor(rand() * 6)
      const budgets: Record<string, EngineBudgetState> = {}
      const rows = Array.from({ length: count }, (_, index) => {
        const id = `r${String(index).padStart(2, '0')}`
        const line = pick<[string, string, string | null] | null>([
          null,
          ['100', '0', '0'],
          ['100', '0', '-50'],
          ['100', '0', '-100'],
          ['100', '0', '-130'],
          ['100', '0', null],
        ])
        const state = pick<EngineInstance['state']>(['running', 'running', 'paused', 'stopped', 'error'])
        if (rand() < 0.2)
          budgets[id] = budget({
            budget: { drawdownStop: '100' },
            drawdown: pick(['10', '100', '130']),
            ...(rand() < 0.5 ? { riskPaused: { at: 1, drawdown: '130', line: '100' } } : {}),
          })
        return instance(id, { state, drawdown: line && drawdown(line[0], line[1], line[2], rand() < 0.1) })
      })
      const held = rows.filter(() => rand() < 0.6).map((row) => position(row.id))
      const shot = snapshot(rows, held)
      const html = render(shot, true, budgets)
      const text = attentionItems(shot, budgets, [], NOW)
        .map((item) => item.text)
        .join('\n')
      for (const ruler of drawdownRulers(shot, budgets, NOW)) {
        const gap = ruler.state === 'no-line' || ruler.state === 'not-given' ? null : stopGap(ruler, null).text
        const risky = gap !== null ? /已碰|算不准/.test(gap) : ruler.legs.length > 0
        if (risky) expect(html, `${ruler.id} ${gap}`).toContain(ruler.id)
        if (gap?.includes('还没停下')) expect(text, ruler.id).toContain(ruler.id)
      }
    }
  })
})
