// SPDX-License-Identifier: AGPL-3.0-only
import { textOf } from '@katanaview/market/wire/message'
import { KATANA_ORDER_TAG } from '@katanaview/market/wire/account'
import { describe, expect, it } from 'vite-plus/test'
import {
  SUPPORTED_POSITION_MODES,
  fillId,
  positionModeProblem,
  refFromInstId,
  toBalances,
  toConfig,
  toFill,
  toFillFromOrder,
  toOrder,
  toPosition,
} from './mapping.ts'
import type { OkxOrderRaw } from './types.ts'

// 原始形状 → 线上形状。字段名对照 okx-api 的类型；认不得的行丢掉，不猜。

const order = (patch: Partial<OkxOrderRaw> = {}): OkxOrderRaw => ({
  ordId: '1',
  clOrdId: '',
  instId: 'BTC-USDT',
  side: 'buy',
  ordType: 'limit',
  state: 'live',
  px: '59000',
  sz: '2',
  accFillSz: '0',
  avgPx: '',
  tag: '',
  cTime: '1000',
  uTime: '1000',
  ...patch,
})

describe('品种编号', () => {
  it('现货、永续换成我们的 ref，交割与期权这一版不认', () => {
    expect(refFromInstId('BTC-USDT')).toBe('BTCUSDT.OKX')
    expect(refFromInstId('ETH-USDT-SWAP')).toBe('ETHUSDT-PERP.OKX')
    expect(refFromInstId('BTC-USD-SWAP')).toBe('BTCUSD-PERP.OKX')
    expect(refFromInstId('BTC-USDT-240329')).toBeNull()
    expect(refFromInstId('BTC-USD-240329-60000-C')).toBeNull()
  })
})

describe('委托', () => {
  it('子单自己的客户端号不覆盖算法父单的两个标识', () => {
    expect(toOrder(order({ clOrdId: 'child', algoId: '42', algoClOrdId: 'parent' }))).toMatchObject({
      clientId: 'child',
      algoId: '42',
      algoClOrdId: 'parent',
    })
  })

  it('tag 是我们的就不是外部单，别的（空、别人的）都是外部单', () => {
    expect(toOrder(order({ tag: KATANA_ORDER_TAG }))?.external).toBe(false)
    expect(toOrder(order({ tag: '' }))?.external).toBe(true)
    expect(toOrder(order({ tag: 'otherBot' }))?.external).toBe(true)
  })

  it('数字换成数字，市价单没有价格是 null，认不得的行丢掉', () => {
    expect(toOrder(order({ px: '', ordType: 'market' }))).toMatchObject({
      price: null,
      size: 2,
      filled: 0,
      avgFillPrice: null,
    })
    expect(toOrder(order({ accFillSz: '0.5', avgPx: '59010' }))).toMatchObject({ filled: 0.5, avgFillPrice: 59010 })
    expect(toOrder(order({ side: 'weird' }))).toBeNull()
    expect(toOrder(order({ sz: 'abc' }))).toBeNull()
    expect(toOrder(order({ ordId: '' }))).toBeNull()
  })
})

describe('成交', () => {
  it('成交号 = 品种:成交号，推送里的和 REST 里的同一笔编号一致（对账去重靠它）', () => {
    const pushed = toFillFromOrder(
      order({
        ordId: '7',
        tradeId: 'T9',
        fillPx: '59000',
        fillSz: '1',
        fillTime: '2000',
        fillFee: '-0.2',
        fillFeeCcy: 'USDT',
        execType: 'M',
      }),
    )
    const fetched = toFill({
      instId: 'BTC-USDT',
      tradeId: 'T9',
      ordId: '7',
      clOrdId: '',
      billId: '5',
      tag: '',
      fillPx: '59000',
      fillSz: '1',
      side: 'buy',
      execType: 'M',
      feeCcy: 'USDT',
      fee: '-0.2',
      ts: '2000',
    })
    expect(pushed?.id).toBe(fillId('BTC-USDT', 'T9'))
    expect(fetched?.id).toBe(pushed?.id)
    expect(pushed).toMatchObject({ liquidity: 'maker', fee: -0.2, feeCcy: 'USDT', price: 59000, size: 1, time: 2000 })
  })

  it('委托推送没有成交（tradeId 空）不产生成交；残缺的成交丢掉', () => {
    expect(toFillFromOrder(order({ tradeId: '' }))).toBeNull()
    expect(toFillFromOrder(order())).toBeNull()
    expect(toFillFromOrder(order({ tradeId: 'T1', fillPx: '', fillSz: '1' }))).toBeNull()
  })
})

describe('仓位与余额', () => {
  it('净仓位的方向看 pos 的正负，双向持仓看 posSide；都归成带正负的数量', () => {
    const base = {
      posId: 'p',
      instId: 'BTC-USDT-SWAP',
      instType: 'SWAP',
      avgPx: '1',
      markPx: '1',
      upl: '0',
      liqPx: '',
      lever: '3',
      mgnMode: 'cross',
      uTime: '1',
    }
    expect(toPosition({ ...base, posSide: 'net', pos: '-4' })).toMatchObject({
      qty: -4,
      liquidationPrice: null,
    })
    expect(toPosition({ ...base, posSide: 'net', pos: '4' })).toMatchObject({ qty: 4 })
    expect(toPosition({ ...base, posSide: 'short', pos: '4' })).toMatchObject({ qty: -4 })
    expect(toPosition({ ...base, posSide: 'net', pos: 'x' })).toBeNull()
  })

  it('强平价、保证金率、保证金、杠杆照 OKX 给的：全仓取 imr，逐仓取 margin；空串是没给', () => {
    const raw = {
      posId: 'p',
      instId: 'BTC-USDT-SWAP',
      instType: 'SWAP',
      posSide: 'net',
      pos: '4',
      avgPx: '64000',
      markPx: '64000',
      upl: '0',
      liqPx: '61044.2',
      lever: '20',
      mgnRatio: '12.5',
      uTime: '1',
    }
    expect(toPosition({ ...raw, mgnMode: 'cross', imr: '32', margin: '' })).toMatchObject({
      liquidationPrice: 61044.2,
      leverage: 20,
      marginRatio: 12.5,
      margin: 32,
    })
    expect(toPosition({ ...raw, mgnMode: 'isolated', imr: '', margin: '31.5' })).toMatchObject({ margin: 31.5 })
    expect(toPosition({ ...raw, mgnMode: 'cross', liqPx: '', mgnRatio: '', imr: '' })).toMatchObject({
      liquidationPrice: null,
      marginRatio: null,
      margin: null,
    })
  })

  it('余额按币种，没有数字的币种丢掉', () => {
    const { equityUsd, balances } = toBalances({
      totalEq: '70000',
      uTime: '9',
      details: [
        {
          ccy: 'USDT',
          eq: '10000',
          cashBal: '9000',
          availBal: '8000',
          availEq: '8000',
          frozenBal: '1000',
          ordFrozen: '1000',
          eqUsd: '10000',
          upl: '0',
          uTime: '10',
        },
        {
          ccy: 'XX',
          eq: '',
          cashBal: '',
          availBal: '',
          availEq: '',
          frozenBal: '',
          ordFrozen: '',
          eqUsd: '',
          upl: '',
          uTime: '',
        },
      ],
    })
    expect(equityUsd).toBe(70000)
    expect(balances).toMatchObject([
      { ccy: 'USDT', equity: 10000, cash: 9000, available: 8000, frozen: 1000, updatedAt: 10 },
    ])
  })
})

describe('账户配置与持仓模式', () => {
  const config = (posMode: string) => toConfig({ uid: '1', acctLv: '2', posMode, perm: 'read_only,trade' })!

  it('读出层级、持仓模式、权限，标明是模拟盘', () => {
    expect(config('net_mode')).toMatchObject({
      level: '2',
      positionMode: 'net_mode',
      permissions: ['read_only', 'trade'],
      demo: true,
    })
    expect(textOf(config('net_mode').levelName)).toBe('单币种保证金模式')
    expect(textOf(config('net_mode').positionModeName)).toBe('净仓位')
    expect(toConfig({ uid: '', acctLv: '2', posMode: 'net_mode', perm: '' })).toBeNull()
  })

  it('净仓位和双向持仓都是支持的模式：都没有问题，只是显示当前是哪种', () => {
    expect([...SUPPORTED_POSITION_MODES].sort()).toEqual(['long_short_mode', 'net_mode'])
    expect(positionModeProblem(config('net_mode'))).toBeNull()
    expect(positionModeProblem(config('long_short_mode'))).toBeNull()
    expect(config('long_short_mode')).toMatchObject({ positionMode: 'long_short_mode' })
    expect(textOf(config('long_short_mode').positionModeName)).toBe('双向持仓')
  })

  it('认不得的持仓模式才算问题：说清楚读到什么、认哪两种、程序不会替你改', () => {
    const problem = positionModeProblem(config('hedge_mode'))
    const text = problem ? textOf(problem) : ''
    expect(text).toContain('hedge_mode')
    expect(text).toContain('net_mode')
    expect(text).toContain('long_short_mode')
    expect(text).toContain('不会替你改')
  })
})
