// SPDX-License-Identifier: AGPL-3.0-only
import type { EngineInstance, EnginePosition, EngineSnapshot } from '@katanaview/market/wire/engine'
import { I18nProvider } from '@lingui/react'
import { renderToString } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { activateLocale, i18n } from '../../../i18n/i18n'
import { DrawdownRulers } from './DrawdownRulers'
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

const render = (shot = fleet, current = true) =>
  renderToString(
    <I18nProvider i18n={i18n}>
      <DrawdownRulers snapshot={shot} budgets={{}} current={current} now={NOW} selected={null} onSelect={() => {}} />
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
})
