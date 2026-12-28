// SPDX-License-Identifier: AGPL-3.0-only
import '../../i18n/test-locale'
import { describe, expect, it } from 'vite-plus/test'
import type { Account, VenuePositionRisk } from '@katanaview/ledger'
import type { AccountMarginView, AccountPositionMargin } from '@katanaview/market/wire/trading'
import {
  distanceHint,
  distanceText,
  estimateLiquidation,
  leverageText,
  liquidationHint,
  liquidationText,
  marginText,
  nearestRisk,
  positionRisk,
  ratioText,
  riskTotals,
  riskWord,
} from './position-risk'

const REF = 'BTCUSDT-PERP.OKX'
const paper = { id: 'a', source: 'paper', currency: 'USDT', paper: { market: 'crypto' } } as unknown as Account
const row = (over: Partial<AccountPositionMargin> = {}): AccountPositionMargin => ({
  ref: REF,
  qty: '0.5',
  mark: '64000',
  markSource: 'last',
  distancePercent: '8',
  distanceGap: '5120',
  level: 'warn',
  mode: 'cross',
  leverage: 20,
  notional: '32000',
  initialMargin: '1600',
  maintenanceMargin: '128',
  liquidationPrice: '58880',
  liquidationReason: null,
  marginRatio: '12.5',
  crossPeers: 0,
  priceStoppedAt: null,
  ...over,
})
const of = (over: Partial<Parameters<typeof positionRisk>[0]> = {}, item: Partial<AccountPositionMargin> = {}) =>
  positionRisk({
    account: paper,
    instrument: REF,
    kind: 'linear',
    leg: 'net',
    qty: '0.5',
    pricePlaces: 1,
    margin: { positions: [row(item)] } as unknown as AccountMarginView,
    ...over,
  })

describe('仓位的强平价、距离、保证金写成什么字', () => {
  it('8% 是接近，5% 以内是极近，都写字；10% 以外不写', () => {
    const near = of()
    expect([liquidationText(near), distanceText(near), riskWord(near.level)]).toEqual([
      '58,880.0',
      '8.00% · 5,120.0',
      '接近强平',
    ])
    expect(riskWord(of({}, { level: 'danger' }).level)).toBe('极近强平')
    expect(riskWord(of({}, { level: 'none' }).level)).toBeNull()
    expect([marginText(near), leverageText(near), ratioText(near)]).toEqual(['1,600.00', '全仓 20x', '1250%'])
  })

  it('距离和等级照服务给的写，界面不拿别的价再算；到了写「已到强平线」，绝不写「不会触发」', () => {
    expect(
      distanceText(
        of({ qty: '-0.5' }, { qty: '-0.5', liquidationPrice: '70400', distancePercent: '10', distanceGap: '6400' }),
      ),
    ).toBe('10.00% · 6,400.0')
    const over = {
      distancePercent: '0',
      distanceGap: '0',
      level: 'reached' as const,
      liquidationReason: 'reached' as const,
    }
    for (const past of [of({}, over), of({}, { ...over, liquidationPrice: null })]) {
      expect([distanceText(past), past.level, riskWord(past.level)]).toEqual(['已到强平线', 'reached', null])
      expect(liquidationHint(past)).toContain('权益已经不够维持保证金')
    }
    expect(liquidationText(of({}, { ...over, liquidationPrice: null }))).toBe('已到强平线')
  })

  it('写明距离按标记价还是最新价算', () => {
    expect(liquidationHint(of())).toContain('按最新价 64,000.0 算（行情没给标记价）')
    expect(liquidationHint(of({}, { markSource: 'mark' }))).toContain('按标记价 64,000.0 算')
  })

  it('模拟盘写明到线会自动强平、按哪种价；交易所账户不写', () => {
    expect(distanceHint(of())).toContain('会自动强平，这个品种没有标记价，按最新价判断')
    expect(distanceHint(of({}, { markSource: 'mark' }))).toContain('会自动强平，按标记价判断')
    expect(distanceHint({ ...of(), paper: false })).not.toContain('自动强平')
  })

  it('行情断了：强平价留着最后的数并写停在几点；「不会触发」和预估不再下结论', () => {
    const at = Date.now()
    expect(liquidationText(of({}, { priceStoppedAt: at }))).toBe(liquidationText(of()))
    expect(liquidationHint(of({}, { priceStoppedAt: at }))).toContain('价格停在')
    const never = { liquidationPrice: null, liquidationReason: 'never', distancePercent: null } as const
    expect(liquidationText(of({}, { ...never, priceStoppedAt: at }))).toBe('行情断了，算不准')
    const estimate = (priceStoppedAt: number | null, over = {}) =>
      liquidationText(
        estimateLiquidation(
          { after: { positions: [row(over)], priceStoppedAt } as unknown as AccountMarginView },
          REF,
          1,
        ),
      )
    expect(estimate(null, never)).toBe('不会触发')
    expect(estimate(at, never)).toBe('行情断了，算不准')
    expect(estimate(at)).toBe('行情断了，算不准')
  })

  it('刚反手、快照算的还是旧仓位：不拿旧仓位的强平价冒充', () => {
    expect(of({ qty: '-0.5' })).toMatchObject({ liquidationPrice: null, why: 'reading' })
  })

  it('不会触发、远得没边：不写假的近数', () => {
    const never = of(
      {},
      { liquidationPrice: null, liquidationReason: 'never', distancePercent: null, distanceGap: null, level: 'none' },
    )
    expect([liquidationText(never), distanceText(never), riskWord(never.level)]).toEqual(['不会触发', '不会触发', null])
    const far = of(
      { qty: '-0.01' },
      { qty: '-0.01', liquidationPrice: '99000000', distancePercent: '154587.5', distanceGap: '98936000' },
    )
    expect([liquidationText(far), distanceText(far)]).toEqual(['不会触发', '不会触发'])
    expect(liquidationHint(far)).toContain('价格涨 10 倍')
  })

  it('全仓另有仓位要写明其他仓位价格不变', () => {
    expect(liquidationHint(of({}, { crossPeers: 2 }))).toContain('其他 2 个仓位价格不变时')
    expect(liquidationHint(of())).not.toContain('价格不变')
  })

  it('现货和 A 股不适用；没读到、没记资金、缺现价各写原因', () => {
    const texts = [
      of({ kind: 'spot' }),
      of({ account: { ...paper, paper: { market: 'ashare' } } as unknown as Account, kind: 'stock' }),
      of({ margin: undefined }),
      of({ margin: null }),
      of({}, { liquidationPrice: null, liquidationReason: 'noPrice' }),
    ].map(liquidationText)
    expect(texts).toEqual(['不适用', '不适用', '读取中', '没记资金', '缺现价'])
  })

  it('交易所账户只用交易所报的数：没返回写原因，不拿服务算的顶替', () => {
    const venue = (risk?: VenuePositionRisk) =>
      ({
        ...paper,
        source: 'live',
        paper: undefined,
        venue: { positions: [{ instrument: REF, leg: 'net', mode: 'isolated', qty: '0.5', avgPrice: '64000', risk }] },
      }) as unknown as Account
    const reported = of({
      account: venue({
        liquidationPrice: '61000',
        marginRatio: '9.8',
        margin: '1601',
        leverage: '20',
        mark: '64000',
        distancePercent: '4.6875',
        distanceGap: '3000',
        level: 'danger',
      }),
      mode: 'isolated',
    })
    expect([liquidationText(reported), marginText(reported), leverageText(reported), ratioText(reported)]).toEqual([
      '61,000.0',
      '1,601.00',
      '逐仓 20x',
      '980.0%',
    ])
    expect([distanceText(reported), riskWord(reported.level)]).toEqual(['4.69% · 3,000.0', '极近强平'])
    expect(liquidationHint(reported)).toContain('按标记价 64,000.0 算')
    expect(liquidationText(of({ account: venue(), mode: 'isolated' }))).toBe('交易所没返回')
    // 全仓、逐仓各一份：不拿另一份的数
    expect(liquidationText(of({ account: venue(), mode: 'cross' }))).toBe('交易所没返回')
  })

  it('几份仓位取离强平最近的那份', () => {
    const far = of({}, { liquidationPrice: '30000', distancePercent: '53.1', distanceGap: '34000' })
    const near = of()
    const never = of({}, { liquidationPrice: null, liquidationReason: 'never', distancePercent: null })
    expect(nearestRisk([never, far, near, null])).toBe(near)
    expect(nearestRisk([null])).toBeNull()
  })

  it('合计行：已经到强平线的单独数，不混在「接近强平」里', () => {
    expect(riskTotals(['none', 'warn', 'danger', 'reached'])).toEqual({ reached: 1, near: 2 })
    expect(riskTotals(['none'])).toEqual({ reached: 0, near: 0 })
  })
})
