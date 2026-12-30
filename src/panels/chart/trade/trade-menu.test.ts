// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeAll, describe, expect, it, vi } from 'vite-plus/test'
import { createLedger, createMemoryPort } from '@katanaview/ledger'
import { BTC_PERP, T0 } from '@katanaview/ledger/testing'
import * as tradeNotes from '../../kit/order/trade-note'
import { activateLocale } from '../../../i18n/i18n'
import { setReplay, startReplay } from '../../../connections/sources/replay'
import { rawPrint } from '@katanaview/execution/testing'
import type { PanelHost } from '../../kit/host'
import type { MenuEntry, PanelContext } from '../../kit/types'
import { placeMarket } from './trade-actions'
import { publishInstanceFocus } from '../../kit/order/instance-focus'
import { orderTicketEntry, selectCursorOrder, tradeLineEntries, tradeOrderEntries, tradeScopeNow } from './trade-menu'
import { orderLineId, POSITION_LINE } from './trade-overlay'
import { ordersOf, PERP, t, tradeEnv, disposeEnvs } from './trade-test-env'

afterEach(disposeEnvs)

// 图上菜单里的交易项（#253）：服务里是真的网关与台账（决策记录 0029）；菜单项选中后等推送静下来，断言台账。

const CHART = 'chart-1'
beforeAll(() => activateLocale('zh-CN'))
afterEach(() => setReplay(null))

async function menuEnv(follow = true, confirmAbove = '') {
  const env = await tradeEnv()
  env.fake.feed(PERP, [rawPrint(t(1), 100, 9)])
  await env.settle()
  if (follow)
    setReplay(startReplay({ session: 1, scope: 'single', owner: CHART, start: t(0), step: 60_000, speed: 1 }, 0))
  const host = {
    execution: env.gateway,
    ledger: env.ledger,
    store: { get: () => ({ prefs: { confirmAbove } }) },
  } as unknown as PanelHost
  const opened: Array<{ name: string; params: unknown }> = []
  const ctx = {
    instance: { id: CHART, symbol: PERP },
    settings: { orderQty: 0 },
    openPanelDialog: (name: string, params: unknown) => opened.push({ name, params }),
  } as unknown as PanelContext
  return { ...env, host, ctx, opened }
}

const items = (entries: MenuEntry[] | null) =>
  (entries ?? []).filter((entry): entry is Extract<MenuEntry, { type: 'item' }> => entry.type === 'item')
const labelled = (entries: MenuEntry[] | null) => items(entries).map((entry) => entry.label)

describe('公式品种', () => {
  it('右键菜单和「下单…」灰掉并写原因', async () => {
    const { host, ctx } = await menuEnv()
    const spread = { ...ctx, instance: { ...ctx.instance, symbol: 'BTCUSDT@OKX/ETHUSDT@OKX.FORMULA' } } as PanelContext
    const entries = [
      ...items(tradeOrderEntries(host, spread, 100, 101, false)),
      ...items([orderTicketEntry(host, spread, 100, false)]),
    ]
    expect(entries.map((entry) => [entry.disabled, entry.hint])).toEqual(
      Array(3).fill([true, '公式品种只能看图，不能下单。']),
    )
  })
})

describe('图上的交易范围', () => {
  it('运行中心联动图表不能用快捷键操作看不见的账户，快照过期也一样', async () => {
    const { host, ctx } = await menuEnv()
    const linked = { ...ctx, instance: { ...ctx.instance, group: 'A' } } as PanelContext
    expect(tradeScopeNow(host, linked)).toMatchObject({ instrument: PERP })
    for (const focus of [{ selected: null, symbol: PERP }, null]) {
      const clear = publishInstanceFocus(host, linked, focus)
      expect(tradeScopeNow(host, linked)).toBeNull()
      clear?.()
    }
    expect(tradeScopeNow(host, linked)).toMatchObject({ instrument: PERP })
  })

  it('回放跟着这张图、回放账户交易的是这张图的品种才算；别的图、没在回放都不是', async () => {
    const { host, ctx } = await menuEnv()
    expect(tradeScopeNow(host, ctx)).toMatchObject({ instrument: PERP })
    expect(tradeScopeNow(host, { ...ctx, instance: { ...ctx.instance, id: 'other' } } as PanelContext)).toBeNull()
    expect(tradeScopeNow(host, { ...ctx, instance: { ...ctx.instance, symbol: 'X.SIM' } } as PanelContext)).toBeNull()
    setReplay(null)
    expect(tradeScopeNow(host, ctx)).toBeNull()
  })
})

describe('右键菜单里的买卖两项', () => {
  it.each(['菜单', '点击'])('%s 的止损限价单保留触发价，买向上、卖向下，后复权禁用', async (entry) => {
    const { ledger, host, ctx, settle } = await menuEnv()
    const configured = { ...ctx, settings: { ...ctx.settings, chartStopType: 'stop_limit', chartSlippage: 3 } }
    for (const rescaled of [true, false]) {
      for (const price of [105, 95]) {
        if (entry === '菜单') items(tradeOrderEntries(host, configured, price, 100, rescaled))[1].onSelect()
        else
          selectCursorOrder(
            host,
            configured,
            { price: String(price), side: price > 100 ? 'buy' : 'sell', orderType: 'stop_limit' },
            1,
            rescaled,
          )
        await settle()
      }
      if (rescaled) expect(ordersOf(ledger)).toEqual([])
    }
    expect(ordersOf(ledger).map((o) => [o.side, o.type, o.stopPrice, o.price])).toEqual([
      ['buy', 'stop_limit', '105', '108'],
      ['sell', 'stop_limit', '95', '92'],
    ])
  })
  it('止损限价单按限价估金额：触发价没过门槛、限价过了也要确认', async () => {
    const { host, ctx, opened } = await menuEnv(true, '106')
    const settings = { ...ctx.settings, orderQty: '1', chartStopType: 'stop_limit', chartSlippage: 3 }
    selectCursorOrder(host, { ...ctx, settings }, { price: '105', side: 'buy', orderType: 'stop_limit' }, 1, false)
    expect(opened.map((item) => item.name)).toEqual(['orderConfirm'])
  })
  it('指针在现价下方：买入限价、卖出止损；选中后台账里多一张对应的委托', async () => {
    const { ledger, host, ctx, settle } = await menuEnv()
    const entries = tradeOrderEntries(host, ctx, 95, 100, false)
    expect(labelled(entries)).toEqual(['买入 1 @ 95 限价', '卖出 1 @ 95 止损'])
    items(entries)[0].onSelect()
    await settle()
    items(entries)[1].onSelect()
    await settle()
    expect(ordersOf(ledger).map((o) => [o.side, o.type, o.price ?? o.stopPrice, o.qty])).toEqual([
      ['buy', 'limit', '95', '1'],
      ['sell', 'stop', '95', '1'],
    ])
  })

  it('指针在现价上方：反过来，卖出限价、买入止损；正好在现价上按下方算', async () => {
    const { ledger, host, ctx, settle } = await menuEnv()
    const above = tradeOrderEntries(host, ctx, 105, 100, false)
    expect(labelled(above)).toEqual(['卖出 1 @ 105 限价', '买入 1 @ 105 止损'])
    items(above)[0].onSelect()
    await settle()
    items(above)[1].onSelect()
    await settle()
    expect(ordersOf(ledger).map((o) => [o.side, o.type, o.price ?? o.stopPrice])).toEqual([
      ['sell', 'limit', '105'],
      ['buy', 'stop', '105'],
    ])
    expect(labelled(tradeOrderEntries(host, ctx, 100, 100, false))).toEqual(['买入 1 @ 100 限价', '卖出 1 @ 100 止损'])
    expect(labelled(tradeOrderEntries(host, ctx, 100, null, false))).toEqual(['买入 1 @ 100 限价', '卖出 1 @ 100 止损'])
  })

  it('菜单显示的千分位价格与实际委托都对齐最小价位，票据入口保留原价', async () => {
    const { host, ctx, settle, ledger } = await menuEnv()
    const entries = tradeOrderEntries(host, ctx, 105560.6, 106000, false)
    expect(labelled(entries)[0]).toContain('105,561')
    items(entries)[0].onSelect()
    await settle()
    expect(ordersOf(ledger)[0]).toMatchObject({ side: 'buy', type: 'limit', price: '105561' })
    expect(labelled([orderTicketEntry(host, ctx, 105560.6, false)])[0]).toBe('在 105,560.6 下单…')
  })

  it('数量跟买卖条的数量框（orderQty）', async () => {
    const { ledger, host, ctx, settle } = await menuEnv()
    const ctx5 = { ...ctx, settings: { orderQty: 5 } } as unknown as PanelContext
    expect(labelled(tradeOrderEntries(host, ctx5, 95, 100, false))[0]).toBe('买入 5 @ 95 限价')
    items(tradeOrderEntries(host, ctx5, 95, 100, false))[0].onSelect()
    await settle()
    expect(ordersOf(ledger)[0].qty).toBe('5')
  })

  it('没有账户、指针不在价格上：灰着，写原因，选了也不下单', async () => {
    const off = await menuEnv(false)
    const closed = items(tradeOrderEntries(off.host, off.ctx, 95, 100, false))
    expect(closed.every((entry) => entry.disabled && entry.hint === '没有账户')).toBe(true)
    closed[0].onSelect()
    await off.settle()
    expect(ordersOf(off.ledger)).toHaveLength(0)
    const on = await menuEnv()
    const noPrice = tradeOrderEntries(on.host, on.ctx, null, 100, false)
    expect(labelled(noPrice)).toEqual(['买入 1 限价', '卖出 1 止损'])
    expect(items(noPrice).every((entry) => entry.disabled && entry.hint === '指针不在价格上')).toBe(true)
  })

  it('「下单…」在没有账户、回放账户时明确原因，选了也不下单', async () => {
    const off = await menuEnv(false)
    expect(orderTicketEntry(off.host, off.ctx, 95, false)).toMatchObject({
      label: '在 95 下单…',
      disabled: true,
      hint: '没有账户',
    })
    const on = await menuEnv()
    const ticket = orderTicketEntry(on.host, on.ctx, 95, false)
    expect(ticket).toMatchObject({ disabled: true, hint: '仅本机模拟盘支持从图上打开下单面板' })
    if (ticket.type === 'item') ticket.onSelect()
    await on.settle()
    expect(ordersOf(on.ledger)).toHaveLength(0)
    expect(orderTicketEntry(on.host, on.ctx, null, false)).toMatchObject({ label: '下单…' })
  })
})

describe('后复权时（#460 审查）', () => {
  const HINT = '后复权时图上的价不是成交价，切回不复权或前复权再下单'

  it('图上的价乘了复权因子：买卖两项与「下单…」都灰着写原因，选了也不下单；前复权、不复权照常', async () => {
    const { ledger, host, ctx } = await menuEnv()
    const rescaled = items(tradeOrderEntries(host, ctx, 95, 100, true))
    expect(rescaled.every((entry) => entry.disabled && entry.hint === HINT)).toBe(true)
    for (const entry of rescaled) entry.onSelect()
    expect(ordersOf(ledger)).toHaveLength(0)
    expect(orderTicketEntry(host, ctx, 95, true)).toMatchObject({ disabled: true, hint: HINT })
    expect(items(tradeOrderEntries(host, ctx, 95, 100, false)).every((entry) => !entry.disabled)).toBe(true)
  })
})

describe('线上的右键菜单', () => {
  it('委托线：取消订单；选中后这张委托撤掉', async () => {
    const { ledger, gateway, host, ctx, account, settle } = await menuEnv()
    await gateway.place({ account, instrument: PERP, side: 'buy', type: 'limit', qty: '1', price: '95' })
    await settle()
    const order = ordersOf(ledger)[0]
    const entries = tradeLineEntries(host, ctx, orderLineId(order.id, 'price'))
    expect(labelled(entries)).toEqual(['取消订单', '撤全部买单', '撤全部卖单', '撤全部挂单'])
    items(entries)[0].onSelect()
    await settle()
    expect(ordersOf(ledger)[0].state).toBe('canceled')
  })

  it('右键与加号共用的票据项：按最小价位对齐，只打开当前模拟账户的票据，失败提示原因', async () => {
    const ledger = createLedger({ open: () => Promise.resolve(createMemoryPort()), now: () => T0 })
    await ledger.ready
    const note = vi.spyOn(tradeNotes, 'noteResult')
    try {
      const apply = ledger.claimAdapter('trade-menu-test')
      apply({ type: 'instrument.upsert', spec: { ...BTC_PERP, tickSize: '0.25' } })
      const paper = apply({ type: 'account.create', name: '模拟', currency: 'USDT', source: 'paper' })
      if (!paper.ok || !paper.id) throw Error('建账失败')
      const openOrderTicket = vi.fn(() => ({ ok: true }) as { ok: true } | { ok: false; message: string })
      const place = vi.fn()
      const host = {
        ledger,
        execution: { replayAccount: () => undefined, tradable: () => true, place },
        store: { get: () => ({ prefs: { tradeAccount: paper.id } }) },
        openOrderTicket,
      } as unknown as PanelHost
      const ctx = { instance: { id: CHART, symbol: BTC_PERP.ref, group: null } } as PanelContext
      const entry = (price: number | null, rescaled = false) => items([orderTicketEntry(host, ctx, price, rescaled)])[0]
      for (const disabled of [
        entry(null),
        entry(NaN),
        entry(Infinity),
        entry(-1),
        entry(0),
        entry(0.01),
        entry(95, true),
      ]) {
        expect(disabled.disabled).toBe(true)
        expect(disabled.hint).toBeTruthy()
        disabled.onSelect()
      }
      expect(openOrderTicket).not.toHaveBeenCalled()
      expect(entry(95.125)).toMatchObject({
        label: '在 95.25 下单…',
        disabled: false,
        hint: '仅填入独立票据，不联动图上草稿',
      })
      entry(95.125).onSelect()
      expect(openOrderTicket).toHaveBeenCalledWith(CHART, {
        accountId: paper.id,
        instrument: BTC_PERP.ref,
        group: null,
        price: '95.25',
      })
      openOrderTicket.mockReturnValueOnce({ ok: false, message: '没有空余位置' })
      entry(95.1).onSelect()
      expect(note).toHaveBeenCalledWith(CHART, expect.any(Promise))
      await expect(note.mock.calls.at(-1)![1]).resolves.toMatchObject({ ok: false, message: '没有空余位置' })
      expect(place).not.toHaveBeenCalled()
      expect(ordersOf(ledger)).toHaveLength(0)
    } finally {
      note.mockRestore()
      tradeNotes.clearNote(CHART)
      ledger.close()
    }
  })

  it('止盈止损腿：多一项「触发价」（最新价 / 标记价），选了改这条腿，只有一种价的场所不出这一项', async () => {
    const { ledger, gateway, host, ctx, account, settle } = await menuEnv()
    const placed = await gateway.place({
      account,
      instrument: PERP,
      side: 'buy',
      type: 'limit',
      qty: '1',
      price: '95',
      takeProfit: '110',
    })
    await settle()
    const tp = ordersOf(ledger).find((order) => order.price === '110')!
    expect(placed.ok).toBe(true)
    const entries = tradeLineEntries(host, ctx, orderLineId(tp.id, 'price'))!
    const submenu = entries.find((entry) => entry.type === 'submenu') as Extract<MenuEntry, { type: 'submenu' }>
    expect(submenu.label).toBe('触发价')
    expect(submenu.entries.map((entry) => entry.type === 'item' && [entry.label, entry.checked])).toEqual([
      ['最新价', true],
      ['标记价', false],
    ])
    ;(submenu.entries[1] as Extract<MenuEntry, { type: 'item' }>).onSelect()
    await settle()
    expect(ordersOf(ledger).find((order) => order.id === tp.id)?.triggerPxType).toBe('mark')
    const after = tradeLineEntries(host, ctx, orderLineId(tp.id, 'price'))!.find(
      (entry) => entry.type === 'submenu',
    ) as Extract<MenuEntry, { type: 'submenu' }>
    expect(after.entries.map((entry) => entry.type === 'item' && entry.checked)).toEqual([false, true])
    // 普通委托没有这一项
    await gateway.place({ account, instrument: PERP, side: 'buy', type: 'limit', qty: '1', price: '94' })
    await settle()
    const plain = ordersOf(ledger).find((order) => order.price === '94')!
    expect(tradeLineEntries(host, ctx, orderLineId(plain.id, 'price'))!.some((entry) => entry.type === 'submenu')).toBe(
      false,
    )
  })

  it('仓位线：平仓、反手，有止盈止损再各加一项「取消止盈 / 止损」', async () => {
    const { ledger, gateway, fake, host, ctx, account, settle } = await menuEnv()
    const scope = { accountId: account, instrument: PERP }
    await placeMarket(gateway, scope, 'buy', '1')
    fake.feed(PERP, [rawPrint(t(2), 100, 9)])
    await settle()
    await gateway.setProtection(account, PERP, { takeProfit: '110', stopLoss: '90' })
    await settle()
    const entries = tradeLineEntries(host, ctx, POSITION_LINE)
    expect(labelled(entries)).toEqual([
      '平仓',
      '反手',
      '保本（止损移到开仓价）',
      '取消止盈',
      '取消止损',
      '撤全部买单',
      '撤全部卖单',
      '撤全部挂单',
    ])
    items(entries)[3].onSelect()
    await settle()
    const working = ordersOf(ledger).filter((o) => o.state === 'working')
    expect(working.map((o) => o.comment)).toEqual(['保护单：止损'])
    items(entries)[1].onSelect()
    await settle()
    fake.feed(PERP, [rawPrint(t(3), 100, 9)])
    await settle()
    expect(gateway.positions(account)[0].qty).toBe('-1')
  })

  it('确认门槛设了、仓位名义价值超过它：平仓、反手先开确认对话框，不直接下单', async () => {
    const { gateway, fake, host, ctx, account, opened, settle } = await menuEnv(true, '50')
    await placeMarket(gateway, { accountId: account, instrument: PERP }, 'buy', '1')
    fake.feed(PERP, [rawPrint(t(2), 100, 9)])
    await settle()
    const entries = tradeLineEntries(host, ctx, POSITION_LINE)
    items(entries)[0].onSelect()
    await settle()
    fake.feed(PERP, [rawPrint(t(3), 100, 9)])
    await settle()
    expect(opened.map((o) => o.name)).toEqual(['close'])
    expect(gateway.positions(account)[0].qty).toBe('1')
  })

  it('确认门槛设了、仓位名义价值没超过它：平仓直接成交，不开对话框', async () => {
    const { gateway, fake, host, ctx, account, opened, settle } = await menuEnv(true, '500')
    await placeMarket(gateway, { accountId: account, instrument: PERP }, 'buy', '1')
    fake.feed(PERP, [rawPrint(t(2), 100, 9)])
    await settle()
    items(tradeLineEntries(host, ctx, POSITION_LINE))[0].onSelect()
    await settle()
    fake.feed(PERP, [rawPrint(t(3), 100, 9)])
    await settle()
    expect(opened).toEqual([])
    expect(gateway.positions(account)[0].qty).toBe('0')
  })

  it('图上右键下单：门槛设了、名义价值超过它先开确认框，没超过直接挂单', async () => {
    const small = await menuEnv(true, '1000')
    items(tradeOrderEntries(small.host, small.ctx, 95, 100, false))[0].onSelect()
    await small.settle()
    expect(small.opened).toEqual([])
    expect(ordersOf(small.ledger)).toHaveLength(1)
    disposeEnvs()
    const big = await menuEnv(true, '50')
    items(tradeOrderEntries(big.host, big.ctx, 95, 100, false))[0].onSelect()
    await big.settle()
    expect(big.opened.map((o) => o.name)).toEqual(['orderConfirm'])
    expect(ordersOf(big.ledger)).toHaveLength(0)
  })

  it('出场单的右键菜单写「取消止盈」；不是交易线、不在回放交易都没有菜单', async () => {
    const { ledger, gateway, fake, host, ctx, account, settle } = await menuEnv()
    await placeMarket(gateway, { accountId: account, instrument: PERP }, 'buy', '1')
    fake.feed(PERP, [rawPrint(t(2), 100, 9)])
    await settle()
    await gateway.setProtection(account, PERP, { takeProfit: '110' })
    await settle()
    const tp = ordersOf(ledger).find((o) => o.comment === '保护单：止盈')!
    expect(labelled(tradeLineEntries(host, ctx, orderLineId(tp.id, 'price')))).toEqual([
      '取消止盈',
      '撤全部买单',
      '撤全部卖单',
      '撤全部挂单',
    ])
    expect(tradeLineEntries(host, ctx, 'alert:x')).toBeNull()
    expect(tradeLineEntries(host, ctx, null)).toBeNull()
    setReplay(null)
    expect(tradeLineEntries(host, ctx, POSITION_LINE)).toBeNull()
  })
})
