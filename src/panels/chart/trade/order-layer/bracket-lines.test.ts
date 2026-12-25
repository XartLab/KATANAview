// SPDX-License-Identifier: AGPL-3.0-only
import type { PriceLine, PriceLineInput, PriceLineOptions } from '@katanaview/chart'
import { afterEach, beforeAll, describe, expect, it } from 'vite-plus/test'
import { rawPrint } from '@katanaview/execution/testing'
import type { Order } from '@katanaview/ledger'
import { activateLocale } from '../../../../i18n/i18n'
import { entryPnlAt } from '../position-lines'
import { entrySideOk, legMoveHint } from '../trade-actions'
import { orderLines, planTradeLines, type TradeLineSpec } from '../trade-overlay'
import { disposeEnvs, ordersOf, PERP, place, t, tradeEnv as env } from '../trade-test-env'
import { legPnlAt, syncTradeLines, type TradeLineEntry } from './trade-lines'

beforeAll(() => activateLocale('zh-CN'))
afterEach(disposeEnvs)

// 挂单药丸上的 TP / SL 把手与挂上去的腿（照 TradingView）：真网关、真台账（经执行客户端的 order.brackets），算出来画哪些小块、腿是虚框还是实框。

const pnl = (entry: Order, price: number) => ({
  text: `${(price - Number(entry.price)) * Number(entry.qty)}`,
  tone: 'up' as const,
})

async function limitBuy() {
  const e = await env()
  e.fake.feed(PERP, [rawPrint(t(1), 100, 9)])
  await e.settle()
  const placed = await place(e.gateway, e.account, { side: 'buy', type: 'limit', qty: '2', price: '95' })
  await e.settle()
  return { ...e, entry: (placed as { id?: string }).id! }
}

const linesOf = (orders: Order[]) => orderLines(orders, PERP, undefined, null, true, false, { projectEntry: pnl })

describe('挂单上的 TP / SL 把手', () => {
  it('已成交的随单保护再次拖动时只按剩余量投影，不再读原入场单的申报量', async () => {
    const { ledger, gateway, entry, settle, fake } = await limitBuy()
    await gateway.setBrackets(entry, { stopLoss: '90' })
    await settle()
    fake.feed(PERP, [rawPrint(t(2), 94.5, 5)])
    await settle()
    const orders = ordersOf(ledger).map((order) =>
      order.id === entry ? order : { ...order, state: 'partial' as const, filledQty: '1' },
    )
    const [sl] = planTradeLines(orders, null, PERP, { paperPosition: true })
    expect(sl).toMatchObject({ bracket: { entry }, paperExit: { qty: '1' } })
    const ports = {
      pnlAt: (price: number, remaining?: string) => ({
        text: String((price - 95) * Number(remaining)),
        tone: 'down' as const,
      }),
      legPnlAt: () => {
        throw new Error('不应再以入场挂单数量计算')
      },
    }
    expect(legPnlAt(ports, sl, 91)?.text).toBe('-4')
    expect(legPnlAt(ports, sl, 92)?.text).toBe('-3')
  })

  it('能挂的账户：挂单药丸上下各一块能拖的 TP、SL，带入场方向、价、数量；不给 brackets 没有', async () => {
    const { ledger, entry } = await limitBuy()
    const [line] = linesOf(ordersOf(ledger))
    expect(line.chips).toEqual([
      { key: 'takeProfit', interactive: false, draggable: true },
      { key: 'stopLoss', interactive: false, draggable: true },
    ])
    expect(line.entry).toEqual({ orderId: entry, side: 'buy', price: 95, qty: '2' })
    expect(orderLines(ordersOf(ledger), PERP)[0].chips).toEqual([])
  })

  it('挂上止盈：那一块不再给；止盈线指着入场单、入场单没成交前是虚框，第二段写入场价 × 数量上的盈亏', async () => {
    const { ledger, gateway, entry, settle } = await limitBuy()
    expect(await gateway.setBrackets(entry, { takeProfit: '105' })).toMatchObject({ ok: true })
    await settle()
    const lines = linesOf(ordersOf(ledger))
    const host = lines.find((line) => line.entry?.orderId === entry)!
    expect(host.chips.map((chip) => chip.key)).toEqual(['stopLoss'])
    const tp = lines.find((line) => line.leg === 'takeProfit')!
    // (105 − 95) × 2 = 20
    expect(tp).toMatchObject({ title: '止盈', body: '20', bracket: { entry, armed: false }, draggable: true })
    // 现价 100、入场 95，挂单的止盈移到 96 仍然有效。止损限价单有两条线，按限价判。
    const held = { held: '1', last: 100 }
    const trigger = {
      ...host,
      target: { kind: 'order', orderId: entry, field: 'stopPrice' },
      entry: { ...host.entry!, price: 99 },
    } as const
    expect(legMoveHint(tp, 96, [trigger, ...lines], held)).toBeNull()
    expect(legMoveHint(tp, 95, lines, held)).toBe('要高于入场价')
    expect(legMoveHint(host, 90, lines, held)).toBeNull()
    const [position] = planTradeLines(ordersOf(ledger), { qty: '1', avgPrice: '96', pnl: null }, PERP)
    expect(position.chips.map((chip) => chip.key)).toContain('takeProfit')
  })

  it('入场单成交一部分：腿生效，变实框', async () => {
    const { ledger, gateway, entry, settle, fake } = await limitBuy()
    await gateway.setBrackets(entry, { stopLoss: '90' })
    await settle()
    fake.feed(PERP, [rawPrint(t(2), 94.5, 1)])
    await settle()
    const sl = linesOf(ordersOf(ledger)).find((line) => line.leg === 'stopLoss')!
    expect(sl.bracket).toEqual({ entry, armed: true, remaining: '2' })
  })
})

function fakeChart() {
  const created: PriceLineInput[] = []
  const applied: Partial<PriceLineInput>[] = []
  return {
    created,
    applied,
    chart: {
      createPriceLine(input: PriceLineInput): PriceLine {
        created.push(input)
        let options = { ...input } as PriceLineOptions
        return {
          options: () => options,
          applyOptions: (patch) => {
            applied.push(patch)
            options = { ...options, ...patch }
          },
          subscribeDrag: () => () => {},
          glideTo: () => {},
          remove: () => {},
        }
      },
    },
  }
}

describe('腿的框线', () => {
  it('没生效画虚框、生效后换实框；挂单药丸的 TP / SL 把手画成上下的虚线小块', () => {
    const leg: TradeLineSpec = {
      id: 'trade:order:tp:price',
      target: { kind: 'order', orderId: 'tp', field: 'price' },
      price: 105,
      tone: 'sell',
      title: '止盈',
      body: '20',
      bodyTone: 'up',
      protection: false,
      leg: 'takeProfit',
      draggable: true,
      align: 'left',
      chips: [],
      interactive: true,
      bracket: { entry: 'e', armed: false },
    }
    const entry: TradeLineSpec = {
      ...leg,
      id: 'trade:order:e:price',
      target: { kind: 'order', orderId: 'e', field: 'price' },
      price: 95,
      tone: 'buy',
      title: '买 限价',
      leg: null,
      bracket: undefined,
      chips: [{ key: 'stopLoss', interactive: false, draggable: true }],
      entry: { orderId: 'e', side: 'buy', price: 95, qty: '2' },
    }
    const fake = fakeChart()
    const entries = new Map<string, TradeLineEntry>()
    const colors = { buy: '#0a0', sell: '#a00', position: '#08f' }
    syncTradeLines(entries, [leg, entry], fake.chart, colors, { up: '#0f0', down: '#f00' }, () => {})
    expect(fake.created[0].tagDashed).toBe(true)
    expect(fake.created[1].ghosts).toEqual([{ key: 'sl', text: 'SL', color: '#f00', at: 'below', always: true }])
    syncTradeLines(
      entries,
      [{ ...leg, bracket: { entry: 'e', armed: true } }, entry],
      fake.chart,
      colors,
      { up: '#0f0', down: '#f00' },
      () => {},
    )
    expect(fake.applied).toContainEqual({ tagDashed: false })
  })
})

describe('挂单上的止盈止损在入场价哪一边', () => {
  it('买单：止盈在上、止损在下；卖单反过来；正好在入场价上不行', () => {
    const buy = { side: 'buy' as const, price: 100 }
    const sell = { side: 'sell' as const, price: 100 }
    expect(entrySideOk(buy, 'takeProfit', 101)).toBe(true)
    expect(entrySideOk(buy, 'takeProfit', 99)).toBe(false)
    expect(entrySideOk(buy, 'stopLoss', 99)).toBe(true)
    expect(entrySideOk(sell, 'takeProfit', 99)).toBe(true)
    expect(entrySideOk(sell, 'stopLoss', 101)).toBe(true)
    expect(entrySideOk(buy, 'stopLoss', 100)).toBe(false)
  })
})

describe('挂单上的腿的预计盈亏', () => {
  it('按入场价 × 全部数量算：买 2 @95 的止盈 105 是 +20，卖单的止损反过来是亏', () => {
    const spec = {
      rev: 1,
      deletedAt: null,
      ref: PERP,
      kind: 'linear' as const,
      base: 'C1',
      quote: 'USDT',
      tickSize: '0.1',
      contractSize: '1',
      qtyStep: '0.001',
      allowShort: true,
    }
    const buy = { accountId: 'a', instrument: PERP, side: 'buy' as const, qty: '2', price: '95', stopPrice: null }
    expect(entryPnlAt('money', buy, spec, 105)).toMatchObject({ tone: 'up' })
    expect(entryPnlAt('money', buy, spec, 105).text).toContain('20')
    expect(entryPnlAt('ticks', buy, spec, 90)).toMatchObject({ tone: 'down' })
    const sell = { ...buy, side: 'sell' as const }
    expect(entryPnlAt('money', sell, spec, 100)).toMatchObject({ tone: 'down' })
  })
})
