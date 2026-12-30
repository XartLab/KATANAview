// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { CATALOG_ITEMS } from '../catalog'
import { accountColumns, accountColumnSpecs } from '../accounts/accounts-columns'
import { accountsSpec } from '../accounts/spec'
import { tradingAccountSpec } from '../packs/core-trading'
import { emptyConfig, resolveSettings, setSetting } from '../kit/config'
import { textOf } from '../../i18n/text'
import type { MenuEntry, PanelAction, PanelContext, PanelSpec } from '../kit/types'
import { orderColumns, orderColumnSpecs, sliceColumnSpecs } from './orders-columns'
import { remainingText } from './SliceRemaining'
import { ordersSpec } from '../orders/spec'
import { positionColumns } from '../positions/positions-columns'
import { positionsSpec } from '../positions/spec'
import { isBuilt, specFor } from '../registry'
import { tradesSpec } from '../trades/spec'
import { tradeColumns } from './trades-columns'
import { LEDGER_DIALOGS } from './ledger-dialogs'
import { DASH, accountRows, markOrderRows, orderRows, tradeRows } from './ledger-view'

const SPECS: [string, PanelSpec][] = [
  ['accounts', tradingAccountSpec],
  ['positions', positionsSpec],
  ['orders', ordersSpec],
  ['trades', tradesSpec],
]

function fakeCtx(spec: PanelSpec, settings: Record<string, string | boolean | string[]> = {}) {
  const actions: PanelAction[] = []
  const dialogs: string[] = []
  const ctx = {
    settings: resolveSettings(spec, settings),
    dispatch: (action: PanelAction) => {
      actions.push(action)
      return { ok: true }
    },
    openPanelDialog: (name: string) => {
      dialogs.push(name)
    },
  } as unknown as PanelContext
  return { ctx, actions, dialogs }
}
const tool = (spec: PanelSpec, id: string) => spec.tools!.find((item) => item.id === id)!
const entry = (menu: MenuEntry) => menu as Extract<MenuEntry, { type: 'item' }>

describe('交易表四个面板的契约', () => {
  it.each(SPECS)('%s：目录里是 ATAS X 表格组的入口，已实装，注册表里是这一份规格', (kind, spec) => {
    const items = CATALOG_ITEMS.filter((item) => item.kind === kind)
    expect(items).toHaveLength(1)
    expect(items[0].source).toBe('ATAS X')
    expect(isBuilt(kind as never)).toBe(true)
    expect(specFor(kind as never)).toBe(spec)
  })

  it('切换账户只重置与账户相关的日志筛选，保留页签、时段和排序', () => {
    const keys = tradingAccountSpec.fields.map((field) => field.key)
    expect(new Set(keys).size).toBe(keys.length)
    const base = { account: 'A', accountTab: 'journal', page: 'stats', period: 'today', sort: 'account:asc' }
    const config = {
      ...emptyConfig(),
      settings: { ...base, trip: 'A-1', currency: 'USD', instrument: 'AAA', playbook: 'breakout' },
    }
    expect(setSetting(tradingAccountSpec, config, 'account', 'A')).toEqual(config)
    const result = setSetting(tradingAccountSpec, config, 'account', 'B')
    expect(result).toEqual({ ...config, settings: { ...base, account: 'B' } })
    expect(tradingAccountSpec.columnInView?.('trips-account', config)).toBe(true)
    expect(tradingAccountSpec.columnInView?.('balance', config)).toBe(false)
  })

  it('每个面板都挂同一组对话框：补录、导入、待确认、整库导出 / 导入 / 重置', () => {
    // 仓位簿另有自己的平仓确认框（close）、保护框、盈亏构成框（pnl）与持仓提醒框（lots，#3067），其余面板就是这一组
    for (const [, spec] of SPECS) expect(spec.dialogs).toMatchObject(LEDGER_DIALOGS)
    expect(Object.keys(positionsSpec.dialogs!).sort()).toEqual(
      [...Object.keys(LEDGER_DIALOGS), 'close', 'lots', 'pnl', 'protect'].sort(),
    )
    expect(Object.keys(LEDGER_DIALOGS).sort()).toEqual([
      'execution',
      'export',
      'import',
      'pending',
      'reset',
      'restore',
      'trace',
    ])
  })

  it('列：表头列的 id 和数据列的 id 一一对上，顺序一致', () => {
    const ids = (list: readonly { id: string }[]) => list.map((column) => column.id)
    expect(ids(accountColumns)).toEqual(ids(accountsSpec.columns!))
    expect(ids(positionColumns)).toEqual(ids(positionsSpec.columns!))
    expect(ids(orderColumns)).toEqual(ids(ordersSpec.columns!))
    expect(ids(tradeColumns)).toEqual(ids(tradesSpec.columns!))
  })

  it('默认排序：订单和交易新的在前；账户和仓位不排；隐私模式默认关', () => {
    expect(resolveSettings(tradesSpec, {}).sort).toBe('time:desc')
    expect(resolveSettings(ordersSpec, {}).sort).toBe('time:desc')
    expect(resolveSettings(accountsSpec, {})).toMatchObject({ sort: '', privacy: false })
    expect(resolveSettings(positionsSpec, {}).sort).toBe('')
  })

  it('交易表默认显示 7 列（账户后面是策略），手续费和备注要在设置里打开', () => {
    expect(tradesSpec.columns!.filter((column) => column.visible !== false).map((column) => column.id)).toEqual([
      'account',
      'strategy',
      'instrument',
      'side',
      'qty',
      'price',
      'time',
    ])
  })
})

describe('交易表的工具条', () => {
  it('账户：隐私开关在左，补录、导入、设置在右；点隐私开关改设置', () => {
    expect(accountsSpec.tools!.map((item) => [item.id, item.side])).toEqual([
      ['group', 'left'],
      ['privacy', 'left'],
      ['execution', 'right'],
      ['import', 'right'],
      ['settings', 'right'],
    ])
    const off = fakeCtx(accountsSpec)
    entry(tool(accountsSpec, 'privacy').menu!(off.ctx)).onSelect()
    expect(off.actions).toEqual([{ type: 'set', key: 'privacy', value: true }])
    const on = fakeCtx(accountsSpec, { privacy: true })
    expect(entry(tool(accountsSpec, 'privacy').menu!(on.ctx)).checked).toBe(true)
    entry(tool(accountsSpec, 'privacy').menu!(on.ctx)).onSelect()
    expect(on.actions).toEqual([{ type: 'set', key: 'privacy', value: false }])
  })

  it('交易：有待确认入口和「台账」菜单，整库导出 / 导入 / 重置只在这里', () => {
    expect(tradesSpec.tools!.map((item) => item.id)).toEqual([
      'group',
      'pending',
      'execution',
      'import',
      'exportCsv',
      'data',
      'settings',
    ])
    for (const spec of [accountsSpec, positionsSpec, ordersSpec])
      expect(spec.tools!.some((item) => item.id === 'data')).toBe(false)
    const { ctx, dialogs } = fakeCtx(tradesSpec)
    const menu = tool(tradesSpec, 'data').menu!(ctx) as Extract<MenuEntry, { type: 'submenu' }>
    const items = menu.entries.filter((item) => item.type === 'item') as Extract<MenuEntry, { type: 'item' }>[]
    expect(items.map((item) => item.label)).toEqual(['补录成交…', '导入 CSV…', '整库导出…', '整库导入…', '重置台账…'])
    for (const item of items) item.onSelect()
    expect(dialogs).toEqual(['execution', 'import', 'export', 'restore', 'reset'])
  })

  it('交易：「导出 CSV」打开按账户导出全部成交的对话框，对话框挂在交易表上', () => {
    const { ctx, dialogs } = fakeCtx(tradesSpec)
    entry(tool(tradesSpec, 'exportCsv').menu!(ctx)).onSelect()
    expect(dialogs).toEqual(['exportCsv'])
    expect(tradesSpec.dialogs?.exportCsv).toBeDefined()
  })

  it('补录成交、导入 CSV 打开各自的对话框', () => {
    const { ctx, dialogs } = fakeCtx(accountsSpec)
    entry(tool(accountsSpec, 'execution').menu!(ctx)).onSelect()
    entry(tool(accountsSpec, 'import').menu!(ctx)).onSelect()
    expect(dialogs).toEqual(['execution', 'import'])
  })
})

describe('列里的文字（用固定的行）', () => {
  it('有拆单时的委托表只是换列序和宽度，列一个不多一个不少', () => {
    const ids = (specs: typeof sliceColumnSpecs) => new Set(specs.map((column) => column.id))
    expect(ids(sliceColumnSpecs)).toEqual(ids(orderColumnSpecs))
    expect(sliceColumnSpecs).toHaveLength(orderColumnSpecs.length)
    for (const column of orderColumns) expect(ids(sliceColumnSpecs)).toContain(column.id)
  })

  const account = {
    id: 'a1',
    name: '手工',
    source: 'manual',
    currency: 'USDT',
    archivedAt: null,
  } as never
  const row = accountRows({
    accounts: [account],
    summaries: new Map(),
    positions: [],
    specs: new Map(),
    prices: new Map(),
    state: 'ready',
    privacy: false,
  })[0]

  it('账户表：台账给不出的四列都是「—」，并且悬停里说明为什么', () => {
    for (const id of ['available', 'power', 'margin', 'leverage']) {
      const column = accountColumns.find((item) => item.id === id)!
      expect(column.text(row)).toBe(DASH)
      expect(column.title?.(row)).toContain('不猜')
    }
    expect(textOf(accountColumnSpecs.find((item) => item.id === 'openPnl')!.label)).toBe('浮动盈亏')
  })

  it('账户表：隐私模式下的悬停说明不会露出各币种余额和其他币种盈亏', () => {
    const hidden = {
      ...row,
      privacy: true,
      otherCurrencies: '已平盈亏 123 USD',
      venueBalances: {
        at: 1,
        equityUsd: '456',
        items: [{ ccy: 'USDT', equity: '456', available: '450', frozen: '6', equityUsd: '456' }],
      },
    }
    for (const id of ['balance', 'holdings', 'openPnl']) {
      const column = accountColumns.find((item) => item.id === id)!
      expect(column.title?.(hidden)).toBeUndefined()
    }
  })

  it('算法委托显示剩余时间，操作是停止；子单不能单独撤', () => {
    const slice = {
      method: { kind: 'chase' as const },
      endsAt: 62500,
    }
    const rows = orderRows(
      [
        {
          id: 'p',
          accountId: 'a1',
          instrument: 'X',
          side: 'buy',
          type: 'limit',
          state: 'partial',
          qty: '10',
          filledQty: '4',
          avgPrice: '100.1',
          slice,
        },
      ] as never,
      [account],
      () => ({ price: 2, qty: 0 }),
    )
    expect(rows).toHaveLength(1)
    const row = { ...rows[0], accountSource: 'paper' as const }
    const cell = (id: string, values = row) => orderColumns.find((item) => item.id === id)!.text(values)
    expect(cell('qty')).toBe('4 / 10')
    expect(cell('avgPrice')).toBe('100.10')
    expect(cell('action')).toBe('停止')
    expect(remainingText(row, 1000)).toBe('00:01:02')
    const missing = { ...row, slice: { method: slice.method } }
    expect(cell('remaining', missing)).toBe(DASH)
    expect(cell('action', { ...row, slice: undefined, sliceChild: true })).toBe('')
    const [waiting] = markOrderRows(rows, { unverified: [{ orderId: 'p' }], stalled: [] })
    expect(cell('state', { ...row, unverified: waiting.unverified })).toBe('待核实')
  })

  it('撮合行情断着的模拟盘挂单：状态与备注写明，恢复以后照旧', () => {
    const [row] = orderRows(
      [
        { id: 'o1', accountId: 'a1', instrument: 'X', state: 'working', side: 'buy', type: 'limit', comment: '备' },
      ] as never,
      [account],
      () => ({ price: 2, qty: 0 }),
    )
    const cells = (stalled: string[]) => {
      const [marked] = markOrderRows([row], { unverified: [], stalled })
      return ['state', 'comment'].map((id) => orderColumns.find((item) => item.id === id)!.text(marked))
    }
    expect(cells(['o1'])).toEqual(['行情断了', '撮合行情断了，恢复后再撮合'])
    expect(cells([])).toEqual(['挂单', '备'])
  })

  it('订单与交易表：排序键是数值 / 时间，不是显示出来的字', () => {
    const order = orderRows(
      [
        {
          id: 'o1',
          accountId: 'a1',
          instrument: 'X',
          state: 'canceled',
          side: 'buy',
          type: 'limit',
          createdAt: 5,
          price: '1',
          stopPrice: null,
          qty: '10',
          filledQty: '0',
          comment: '',
        },
      ] as never,
      [account],
      () => ({ price: 2, qty: 0 }),
    )[0]
    expect(orderColumns.find((item) => item.id === 'qty')!.sort?.(order)).toBe('10')
    expect(orderColumns.find((item) => item.id === 'action')!.text(order)).toBe('')
    const trade = tradeRows(
      [
        {
          id: 't1',
          execId: null,
          orderId: null,
          accountId: 'a1',
          instrument: 'X',
          side: 'sell',
          qty: '2',
          price: '3',
          time: 7,
          fees: [],
          note: '',
        },
      ] as never,
      [account],
      () => ({ price: 2, qty: 0 }),
    )[0]
    expect(tradeColumns.find((item) => item.id === 'time')!.sort?.(trade)).toBe(7)
    expect(tradeColumns.find((item) => item.id === 'side')!.text(trade)).toBe('卖出')
  })
})
