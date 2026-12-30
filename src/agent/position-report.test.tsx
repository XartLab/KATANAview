// SPDX-License-Identifier: AGPL-3.0-only
import '../i18n/test-locale'
import { appendFileSync } from 'node:fs'
import { createLedger, createMemoryPort } from '@katanaview/ledger'
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactNode } from 'react'
import Papa from 'papaparse'
import { expect, it, vi } from 'vite-plus/test'
import { i18n } from '../i18n/i18n'
import { PanelHostContext, type PanelHost } from '../panels/kit/host'
import type { MenuEntry, PanelContext } from '../panels/kit/types'
import { readPositions } from '../panels/ledger-tables/ledger-view'
import { positionsSpec } from '../panels/positions/spec'
import * as buttons from '../ui/Button'
import * as download from '../panels/kit/download'
import { orderProgressRecords } from './test-order-progress'

// 原仓位簿注册的工具与对话框、台账和 CSV 走真实实现；只替换 portal 与浏览器文件下载边界。
vi.mock('../ui/ConsoleDialog', () => ({
  ConsoleDialog: ({ title, children }: { title: string; children: ReactNode }) => (
    <div role="dialog">
      {title}
      {children}
    </div>
  ),
}))

const now = Date.UTC(2026, 9, 8, 3)
const cn = {
  market: 'A 股',
  key: 'cn',
  instrument: '600000.XSHG',
  qty: '600',
  avg: '10.01',
  unit: '股',
  currency: 'CNY',
}
const crypto = {
  market: 'Crypto',
  key: 'perp',
  instrument: 'BTCUSDT-PERP.OKX',
  qty: '0.06',
  avg: '60006',
  unit: 'BTC',
  currency: 'USDT',
}
type Market = typeof cn
type Scenario = 'primary' | 'negative' | 'boundary'

async function checkReport(test: Market, scenario: Scenario) {
  const { market, key, instrument, qty, avg, currency, unit } = test
  const data = orderProgressRecords(new Set(), now)
  const accountId = key + '-sim'
  const account = data.accounts.find((a) => a.id === accountId)!
  account.createdAt -= 100_000 // 默认账户；另一市场仍在同一台账，验证不混。
  const spec = data.instruments.find((s) => s.ref === instrument)!
  const trade = data.trades.find((t) => t.accountId === accountId)!
  const batch = data.batches.find((b) => b.accountId === accountId)!
  if (key === 'perp' && scenario !== 'boundary') account.external = { provider: 'okx', ref: 'synthetic-okx-sim' }
  if (scenario === 'primary') {
    account.venue = {
      link: 'disconnected',
      linkAt: now,
      baselined: true,
      hedge: false,
      mismatch: [{ instrument, ours: qty, theirs: '0' }],
      ...(key === 'perp'
        ? { positions: [{ instrument, mode: 'cross' as const, leg: 'net' as const, qty, avgPrice: avg }] }
        : {}),
    }
  }
  const negative = scenario === 'negative'
  if (negative) {
    // 未确认的所有成交与委托不能变成仓位。另有一份已平的真实成交来验证零仓排除。
    batch.state = 'pending'
    if (key === 'perp') {
      account.venue = {
        link: 'connected',
        linkAt: now,
        baselined: true,
        hedge: true,
        mismatch: [],
        positions: [
          { instrument, mode: 'cross', leg: 'net', qty: '0.01', avgPrice: avg },
          { instrument, mode: 'isolated', leg: 'net', qty: '-0.01', avgPrice: avg },
        ],
      }
    }
    const closed = { ...trade, id: key + '-closed-open', batchId: key + '-closed', dedupeKey: key + '-closed-open' }
    data.trades.push(closed, {
      ...closed,
      id: key + '-closed-close',
      side: 'sell',
      time: closed.time + 100,
      seq: closed.seq + 1000,
      dedupeKey: key + '-closed-close',
    })
    data.batches.push({
      ...batch,
      id: key + '-closed',
      state: 'applied',
      ids: { ...batch.ids, orders: [], intents: [], trades: [key + '-closed-open', key + '-closed-close'] },
    })
  }

  const extra = scenario === 'boundary' ? 1001 : 0
  if (scenario === 'boundary') {
    // 实际台账 query() 默认 1000。多品种确保是行数截断，而不是同品种的成交数量。
    for (let i = 0; i < extra; i++) {
      const ref = key === 'cn' ? `${601000 + i}.XSHG` : `ALT${i}USDT-PERP.OKX`
      const id = `${key}-extra-${i}`
      data.instruments.push({ ...spec, ref, ...(key === 'perp' ? { contractSize: '0.01' } : {}) })
      data.trades.push({
        ...trade,
        id,
        instrument: ref,
        side: key === 'perp' ? 'sell' : 'buy',
        seq: 1000 + i,
        dedupeKey: id,
        orderId: null,
      })
      batch.ids.trades.push(id)
    }
  }
  // 保留在途委托（orderProgressRecords 的母单）和其他账户；两者都不能放大选中账户持仓。
  const port = createMemoryPort()
  await port.commit(data)
  const ledger = createLedger({ open: () => Promise.resolve(port) })
  await ledger.ready
  const saved = vi.spyOn(download, 'downloadText').mockImplementation(() => {})
  const button = vi.spyOn(buttons, 'Button')
  try {
    const before = await port.load()
    const openPanelDialog = vi.fn()
    const ctx = {
      settings: { view: 'account' },
      instance: { config: { columns: [{ id: 'avgPrice', visible: false, width: 150 }] } },
      openPanelDialog,
    } as unknown as PanelContext
    const tool = positionsSpec.tools!.find((item) => item.id === 'positionReport')!
    expect(tool.available!(ctx)).toBe(true)
    expect(tool.available!({ ...ctx, settings: { todayView: true } })).toBe(false)
    const entry = tool.menu!(ctx) as Extract<MenuEntry, { type: 'item' }>
    entry.onSelect!()
    expect(openPanelDialog).toHaveBeenCalledExactlyOnceWith('positionReport')
    const dialogName = openPanelDialog.mock.calls[0][0]
    const Dialog = positionsSpec.dialogs![dialogName]
    const onClose = vi.fn()
    const content = renderToStaticMarkup(
      <I18nProvider i18n={i18n}>
        <PanelHostContext.Provider value={{ ledger } as PanelHost}>
          <Dialog ctx={ctx} open onClose={onClose} />
        </PanelHostContext.Provider>
      </I18nProvider>,
    )
    expect(content).toContain('导出台账仓位报告')
    const submit = button.mock.calls.find(([props]) => props.children === '下载 CSV')![0]
    const callback = submit.onClick!
    expect(callback).toBeTypeOf('function')
    callback({} as Parameters<typeof callback>[0])
    let events: object[]
    if (negative) {
      expect(content).toContain('这个账户没有台账持仓')
      if (key === 'perp') {
        expect(content).toContain('本文件不含场所分仓')
        expect(
          readPositions(ledger)
            .filter((row) => row.accountId === accountId)
            .map((row) => row.qty)
            .sort(),
        ).toEqual(['-0.01', '0.01'])
      }
      expect(submit.disabled).toBe(true)
      expect(saved).not.toHaveBeenCalled()
      expect(onClose).not.toHaveBeenCalled()
      events = [
        { kind: 'report-opened', market, scenario, report: dialogName },
        {
          kind: 'report-empty',
          market,
          scenario,
          disabled: submit.disabled,
          downloads: saved.mock.calls.length,
          splitWarning: content.includes('本文件不含场所分仓'),
        },
      ]
    } else {
      const expected = extra + 1
      expect(content).toContain(`将导出 ${expected} 行台账持仓`)
      expect(submit.disabled).toBe(false)
      expect(saved).toHaveBeenCalledExactlyOnceWith(expect.any(String), 'positions-report.csv')
      expect(onClose).toHaveBeenCalledTimes(1)
      const [csv, fileName] = saved.mock.calls[0]
      const parsed = Papa.parse<Record<string, string>>(csv, { header: true, skipEmptyLines: true })
      expect(parsed.errors).toEqual([])
      expect(parsed.data).toHaveLength(expected)
      expect(parsed.data.every((r) => r['账户编号'] === accountId)).toBe(true)
      const main = parsed.data.find((r) => r['品种'] === instrument)!
      expect(main).toMatchObject({
        记账方向: '净持仓',
        '台账持仓数量（多正空负）': qty,
        数量单位: unit,
        开仓均价: avg,
        价格币种: currency,
      })
      if (scenario === 'primary') {
        expect(content).toContain('账户已断开')
        expect(content).toContain('台账与场所仓位表可能不一致')
        expect(main).toMatchObject({
          台账可能过期: '是',
          与交易所不符: '是',
          场所分仓快照未纳入: key === 'perp' ? '是' : '',
        })
      }
      const last = parsed.data.find((r) => r['品种'] === (key === 'cn' ? '602000.XSHG' : 'ALT1000USDT-PERP.OKX'))
      if (scenario === 'boundary') {
        expect(ledger.query({ kind: 'positions', account: accountId })).toHaveLength(1000)
        expect(last).toMatchObject({
          '台账持仓数量（多正空负）': key === 'cn' ? '100' : '-0.01',
          数量单位: key === 'cn' ? '股' : '张（每张 0.01 BTC）',
          价格币种: currency,
        })
      }
      events = [
        { kind: 'report-opened', market, scenario, report: dialogName },
        {
          kind: 'report-downloaded',
          market,
          scenario,
          account: main['账户编号'],
          file: fileName,
          count: parsed.data.length,
        },
        {
          kind: 'report-position',
          market,
          scenario,
          instrument: main['品种'],
          qty: main['台账持仓数量（多正空负）'],
          average: main['开仓均价'],
          unit: main['数量单位'],
          currency: main['价格币种'],
          stale: main['台账可能过期'] === '是',
          mismatch: main['与交易所不符'] === '是',
          excludesVenueBooks: main['场所分仓快照未纳入'] === '是',
        },
        ...(last
          ? [
              {
                kind: 'report-last-position',
                market,
                scenario,
                instrument: last['品种'],
                qty: last['台账持仓数量（多正空负）'],
                unit: last['数量单位'],
              },
            ]
          : []),
      ]
    }
    expect(await port.load()).toEqual(before)
    events.push({
      kind: 'report-readonly',
      market,
      scenario,
      preserved: JSON.stringify(await port.load()) === JSON.stringify(before),
    })
    if (process.env.DP_NATIVE_TRACE_FILE)
      appendFileSync(process.env.DP_NATIVE_TRACE_FILE, JSON.stringify(events) + '\n')
  } finally {
    saved.mockRestore()
    button.mockRestore()
    ledger.close()
  }
}

it('J07 · A 股 仓位报告 primary 账户持仓数量与均价', () => checkReport(cn, 'primary'))
it('J07 · Crypto 仓位报告 primary 账户持仓数量与均价', () => checkReport(crypto, 'primary'))
it('J07 · A 股 仓位报告 negative 已平与未生效不下载', () => checkReport(cn, 'negative'))
it('J07 · Crypto 仓位报告 negative 已平与未生效不下载', () => checkReport(crypto, 'negative'))
it('J07 · A 股 仓位报告 boundary 不截断一千以上股票', () => checkReport(cn, 'boundary'))
it('J07 · Crypto 仓位报告 boundary 不截断一千以上合约且保留负张数', () => checkReport(crypto, 'boundary'))
