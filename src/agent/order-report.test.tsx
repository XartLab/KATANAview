// SPDX-License-Identifier: AGPL-3.0-only
import '../i18n/test-locale'
import { appendFileSync } from 'node:fs'
import { createLedger, createMemoryPort } from '@katanaview/ledger'
import { I18nProvider } from '@lingui/react'
import { renderToReadableStream, renderToStaticMarkup } from 'react-dom/server'
import type { ReactNode } from 'react'
import Papa from 'papaparse'
import { expect, it, vi } from 'vite-plus/test'
import { i18n } from '../i18n/i18n'
import { PanelHostContext, type PanelHost } from '../panels/kit/host'
import type { MenuEntry, PanelContext } from '../panels/kit/types'
import { TABLE_LIMIT, readOrders } from '../panels/ledger-tables/ledger-view'
import { ordersSpec } from '../panels/orders/spec'
import * as buttons from '../ui/Button'
import * as download from '../panels/kit/download'
import { orderProgressRecords } from './test-order-progress'

// 只把 portal 就地渲染、捕获文件下载的边界；注册的工具和对话框、台账、CSV 全用工作台真实实现。
vi.mock('../ui/ConsoleDialog', () => ({
  ConsoleDialog: ({ title, children }: { title: string; children: ReactNode }) => (
    <div role="dialog">
      {title}
      {children}
    </div>
  ),
}))

const now = Date.UTC(2026, 9, 8, 3)
const cases = [
  { market: 'A 股', unit: '股', key: 'cn', instrument: '600000.XSHG', qty: '100', currency: 'CNY', avg: '10.01' },
  {
    market: 'Crypto',
    unit: 'BTC',
    key: 'perp',
    instrument: 'BTCUSDT-PERP.OKX',
    qty: '0.01',
    currency: 'USDT',
    avg: '60006',
  },
]

async function checkReport(
  { market, key, instrument, qty, currency, avg, unit }: (typeof cases)[number],
  contractSize?: string,
) {
  const data = orderProgressRecords(new Set(), now)
  if (contractSize) data.instruments.find((spec) => spec.ref === instrument)!.contractSize = contractSize
  const accountId = key + '-sim'
  const account = data.accounts.find((a) => a.id === accountId)!
  account.createdAt -= 100_000 // 让注册窗口默认选中此市场；另一市场仍在真实台账里作为污染反例。
  const batch = data.batches.find((b) => b.accountId === accountId)!
  const model = data.orders.find((o) => o.id === key + '-unlinked')!
  const child = data.orders.find((o) => o.id === key + '-slice-1')!
  child.comment = '=1+1,"原备注"'
  for (let i = 0; i < TABLE_LIMIT; i++) {
    const id = `${key}-historical-${i}`
    data.orders.push({
      ...model,
      id,
      state: 'canceled',
      filledQty: '0',
      avgPrice: null,
      createdAt: now + i,
      endedAt: now + i,
      intentId: null,
      exchangeOrderId: null,
      events: [],
    })
    batch.ids.orders.push(id)
  }
  const rejection = {
    ...data.intents.find((i) => i.accountId === accountId)!,
    id: `${key}-rejected`,
    verdict: 'rejected' as const,
  }
  data.intents.push(rejection)
  batch.ids.intents.push(rejection.id)
  const pendingId = `${key}-pending`
  data.orders.push({ ...model, id: pendingId, batchId: pendingId })
  data.batches.push({
    ...batch,
    id: pendingId,
    state: 'pending',
    ids: { ...batch.ids, orders: [pendingId], intents: [], trades: [] },
  })
  const port = createMemoryPort()
  await port.commit(data)
  const ledger = createLedger({ open: () => Promise.resolve(port) })
  await ledger.ready
  const saved = vi.spyOn(download, 'downloadText').mockImplementation(() => {})
  const button = vi.spyOn(buttons, 'Button')
  try {
    const before = await port.load()
    const visible = readOrders(ledger)
    expect(visible).toHaveLength(TABLE_LIMIT)
    expect(visible.some((o) => o.id === child.id)).toBe(false)
    const openPanelDialog = vi.fn()
    const ctx = { settings: { strategy: 'human' }, openPanelDialog } as unknown as PanelContext
    const tool = ordersSpec.tools!.find((item) => item.id === 'orderReport')!
    expect(tool.available!(ctx)).toBe(true)
    expect(tool.available!({ ...ctx, settings: { todayView: true } })).toBe(false)
    const entry = tool.menu!(ctx) as Extract<MenuEntry, { type: 'item' }>
    entry.onSelect!()
    expect(openPanelDialog).toHaveBeenCalledExactlyOnceWith('orderReport')
    const dialogName = openPanelDialog.mock.calls[0][0]
    const Dialog = ordersSpec.dialogs![dialogName]
    const onClose = vi.fn()
    const dialog = (
      <I18nProvider i18n={i18n}>
        <PanelHostContext.Provider value={{ ledger } as PanelHost}>
          <Dialog ctx={ctx} open onClose={onClose} />
        </PanelHostContext.Provider>
      </I18nProvider>
    )
    // 对话框按需加载（lazyDialog）：静态渲染不等 Suspense，先流式渲染一次等代码取到。
    await (
      await renderToReadableStream(dialog)
    ).allReady
    button.mockClear()
    const content = renderToStaticMarkup(dialog)
    expect(content).toContain('导出订单报告')
    const expected = TABLE_LIMIT + 8 // 五个子单、一张母单、独立单、拒绝意图。
    expect(content).toContain(`将导出 ${expected} 行`)
    const callback = button.mock.calls.find(([props]) => props.children === '下载 CSV')?.[0].onClick
    expect(callback).toBeTypeOf('function')
    callback!({} as Parameters<NonNullable<typeof callback>>[0])
    expect(saved).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalledTimes(1)
    const [csv, fileName] = saved.mock.calls[0]
    expect(fileName).toBe('orders-report.csv')
    const parsed = Papa.parse<Record<string, string>>(csv, { header: true, skipEmptyLines: true })
    expect(parsed.errors).toEqual([])
    expect(parsed.data).toHaveLength(expected)
    expect(parsed.data.every((r) => r['账户编号'] === accountId && r['品种'] === instrument)).toBe(true)
    const byId = new Map(parsed.data.map((r) => [r['委托编号'], r]))
    expect(byId.has(pendingId)).toBe(false)
    expect(byId.get(key + '-slice-1')).toMatchObject({
      母单编号: key + '-parent',
      委托数量: qty,
      台账已成数量: qty,
      数量单位: unit,
      价格币种: currency,
      成交均价: avg,
      备注: '\'=1+1,"原备注"',
    })
    const parent = byId.get(key + '-parent')!
    expect(parent['台账已成数量']).toBe('0')
    const rejected = parsed.data.find((r) => r['意图编号'] === rejection.id)!
    expect(rejected).toMatchObject({ 记录类型: '拒绝意图', 委托编号: '', 台账状态: '已拒绝', 成交均价: '' })
    expect(await port.load()).toEqual(before)
    if (process.env.DP_NATIVE_TRACE_FILE)
      appendFileSync(
        process.env.DP_NATIVE_TRACE_FILE,
        JSON.stringify([
          { kind: 'report-opened', market, report: dialogName },
          {
            kind: 'report-downloaded',
            market,
            report: dialogName,
            account: parsed.data[0]['账户编号'],
            file: fileName,
            count: parsed.data.length,
            visible: visible.length,
          },
          {
            kind: 'report-row',
            market,
            report: dialogName,
            order: child.id,
            parent: byId.get(child.id)!['母单编号'],
            qty: byId.get(child.id)!['委托数量'],
            currency: byId.get(child.id)!['价格币种'],
            unit: byId.get(child.id)!['数量单位'],
          },
          {
            kind: 'report-isolation',
            market,
            report: dialogName,
            excludedPending: !byId.has(pendingId),
            rejected: rejected['记录类型'],
            sameAccount: parsed.data.every((r) => r['账户编号'] === accountId),
            ledgerUnchanged: JSON.stringify(await port.load()) === JSON.stringify(before),
          },
        ]) + '\n',
      )
  } finally {
    saved.mockRestore()
    button.mockRestore()
    ledger.close()
  }
}

it('J07 · A 股 全量订单报告保留历史、母子单与拒绝意图', () => checkReport(cases[0]))
it('J07 · Crypto 全量订单报告保留历史、母子单与拒绝意图', () => checkReport(cases[1]))

it('J07 · Crypto 非一合约乘数保留原始张数及单位', () =>
  checkReport({ ...cases[1], unit: '张（每张 0.01 BTC）' }, '0.01'))
