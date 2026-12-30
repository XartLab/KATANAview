// SPDX-License-Identifier: AGPL-3.0-only
import '../i18n/test-locale'
import { createLedger, createMemoryPort } from '@katanaview/ledger'
import { pricePrecision } from '@katanaview/market/rules'
import { AUTO_SIZE } from '@katana-ui/react/quant/format'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { agentKey } from '../connections/agent/agent-permissions'
import { newConnection, openSourceIds } from '../connections/connect/connection'
import { awaitDirectory } from '../connections/sources/data-sources'
import { sourceFor } from '../connections/sources/sources'
import { PAINTERS } from '../painters'
import {
  ALL_PRICES_EXPORT,
  ALL_PRICES_RETRY,
  type AllPricesExport,
  type AllPricesPaintView,
  type AllPricesStatus,
} from '../panels/all-prices/all-prices-painter'
import { layoutPriceColumns } from '../panels/all-prices/all-prices-draw'
import { createPaintClient, type PaintHandle } from '../panels/kit/paint/paint-client'
import { createPaintHost } from '../panels/kit/paint/paint-host'
import type { FromPaint } from '../panels/kit/paint/paint-protocol'
import { PaintScheduler } from '../panels/kit/paint/paint-scheduler'
import { resolveSymbol } from '../panels/kit/symbol/resolve-symbol'
import { priceDecimals, resolveGrouping } from '../panels/kit/toolbar/grouping'
import { setDisplayZone } from '../time/current'
import { WORKSPACE_STORAGE_KEY, emptyWorkspaceState, serializeWorkspaceState } from '../workspace/model'
import { createConsoleController } from '../workspace/store'
import { createAgentApi } from './bridge'

// 工作区脚本句柄（window.katana.connect）、品种解析、画图 Worker 的真实协议两端和模拟行情服务的真实线协议。
// 只替换 Worker 传输、屏幕画布和测试时钟，不起浏览器、不连接外部服务、不授予交易权限。TCP 断线在内存传输那层发生。
const now = Date.UTC(2026, 9, 13, 3)
const midnight = Date.UTC(2026, 9, 13)
const previous = Date.UTC(2026, 9, 12)
const fixture = vi.hoisted(() => ({
  wire: null as ReturnType<typeof import('../connections/service/test-service').simWire> | null,
}))
vi.mock('../connections/sources/service-sources', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../connections/sources/service-sources')>()
  const { simWire } = await import('../connections/service/test-service')
  const wire = simWire({ now: () => Date.now(), every: () => () => {} })
  fixture.wire = wire
  const sources = actual.createServiceSources({ link: wire.link })
  sources.set([wire.info])
  return { ...actual, serviceSources: sources }
})

function canvasSink() {
  const rows: { text: string; ink: string }[] = []
  const g = {
    fillStyle: '',
    setTransform() {},
    clearRect() {
      rows.length = 0
    },
    fillRect() {},
    fillText(text: string) {
      rows.push({ text, ink: this.fillStyle })
    },
  }
  return { canvas: { getContext: () => g } as unknown as OffscreenCanvas, rows }
}

afterEach(() => {
  fixture.wire?.transport.drop()
  vi.useRealTimers()
  setDisplayZone('local')
})

describe('All Prices 工作区脚本验收（#2543）', () => {
  it.each([
    ['CN', '605990.XSHG', '004998.XSHE'],
    ['Crypto', 'SIM1USDT-PERP.SIM', 'SIM3USDT.SIM'],
  ])(
    '%s: 模拟服务断线时保留同一品种旧结果，恢复后替换，换品种时不串行',
    async (market, symbol, other) => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(now)
      const transport = fixture.wire!.transport
      transport.connect()
      const sentFrom = transport.frames.up.length
      const ledger = createLedger({ open: () => Promise.resolve(createMemoryPort()) })
      await ledger.ready
      const storage = new Map([[WORKSPACE_STORAGE_KEY, serializeWorkspaceState(emptyWorkspaceState())]])
      const controller = createConsoleController(
        {
          getItem: (key) => storage.get(key) ?? null,
          setItem: (key, value) => void storage.set(key, value),
        },
        ledger,
      )
      controller.receiveConnections([{ ...newConnection({ id: 'c-sim', provider: 'sim' }), on: true }])
      setDisplayZone('utc')
      const identity = { kind: 'script', name: 'all-prices-acceptance' } as const
      const agent = createAgentApi(controller).connect(identity)
      controller.setAgentGrant(agentKey(identity), { levels: { state: 'allow', panels: 'allow' }, scope: 'all' })
      expect(agent.schema('allPrices')).toMatchObject({ kind: 'allPrices', built: true })
      const layout = agent.setWorkspace({
        layout: { panels: [{ kind: 'allPrices', symbol, settings: { period: 'today', grouping: 1 } }] },
      }) as { ok: boolean; ids: string[] }
      expect(layout).toMatchObject({ ok: true })
      const id = layout.ids[0]
      const connections = openSourceIds(controller.store.state.prefs.connections)
      const directory = await awaitDirectory(connections)
      expect(directory.status).toBe('ready')
      const panel = () => {
        const widget = agent.widget(id)
        if (!widget?.symbol) throw Error('workbench panel missing symbol')
        return { ...widget, symbol: widget.symbol }
      }
      const resolved = () => {
        const ref = panel().symbol
        const result = resolveSymbol(ref, sourceFor(ref, connections), directory)
        expect(result.state).toBe('ready')
        if (result.state !== 'ready') throw Error('sim instrument did not resolve')
        return result
      }
      const view = (): AllPricesPaintView => {
        const p = panel()
        const { instrument, quote } = resolved()
        const { tick, step } = resolveGrouping(instrument.tickSize, quote?.last ?? null, Number(p.settings.grouping))
        return {
          period: p.settings.period as AllPricesPaintView['period'],
          custom: { start: '', end: '' },
          tick,
          step,
          decimals: priceDecimals(tick, pricePrecision(instrument), step),
          sort: { key: 'price', descending: true },
          columns: p.columns,
          csvColumns: layoutPriceColumns(p.columns, 600).map(({ id }) => [id, id] as const),
          palette: { text: '#fff', muted: '#888', poc: '#f60', up: '#0f0', down: '#f00', scroll: '#444', altRow: null },
          font: '12px sans-serif',
          rowHeight: 20,
          size: AUTO_SIZE,
        }
      }
      const frames: (() => void)[] = []
      const scheduler = new PaintScheduler(
        (tick) => frames.push(tick),
        () => now,
      )
      let receive: (event: MessageEvent<FromPaint>) => void = () => {}
      const host = createPaintHost({
        painters: PAINTERS,
        source: (id) => {
          const source = resolved().source
          return source.id === id ? { feed: source.feed(), now: () => now } : null
        },
        scheduler,
        post: (message) => receive({ data: message } as MessageEvent<FromPaint>),
        now: () => now,
        stage: () => ({ draw: () => false }),
      })
      const client = createPaintClient({
        postMessage: (message) => host.handle(message),
        addEventListener: (_type, listener) => {
          receive = listener
        },
      })
      const reports: (AllPricesStatus | AllPricesExport)[] = []
      const errors: string[] = []
      const status = () => reports.filter((r): r is AllPricesStatus => r.type === 'status').at(-1)!
      const csvs = () => reports.filter((r): r is AllPricesExport => r.type === 'csv').map((r) => r.text)
      const settle = async () => {
        await transport.flush()
        for (const tick of frames.splice(0)) tick()
      }
      let sink = canvasSink()
      let handle: PaintHandle | undefined
      const mount = () => {
        handle?.dispose()
        sink = canvasSink()
        return (handle = client.mount(
          {
            kind: panel().kind,
            source: resolved().source.id,
            symbol: panel().symbol,
            canvas: sink.canvas,
            view: view(),
            size: { width: 600, height: 120, ratio: 1 },
          },
          (r) => reports.push(r as AllPricesStatus | AllPricesExport),
          (e) => errors.push(e),
        ))
      }
      const command = (name: string) => handle!.input({ type: 'command', name })
      const rowText = () => sink.rows.map(({ text }) => text)
      try {
        mount()
        await settle()
        expect(panel()).toMatchObject({ kind: 'allPrices', symbol, settings: { period: 'today' } })
        const first = status()
        const firstRef = panel().symbol
        expect(first).toMatchObject({ state: 'ready', start: midnight, live: true })
        expect(first.rows).toBeGreaterThan(0)
        const oldRows = rowText()
        expect(oldRows.length).toBeGreaterThan(0)
        command(ALL_PRICES_EXPORT)
        expect(csvs()).toHaveLength(1)
        expect(csvs()[0].trim().split('\r\n')).toHaveLength(first.rows + 1)

        transport.drop()
        expect(agent.exec(id, { type: 'set', key: 'period', value: 'yesterday' })).toMatchObject({ ok: true })
        expect(panel()).toMatchObject({ symbol, settings: { period: 'yesterday' } })
        handle!.view(view())
        await settle()
        const stale = status()
        const staleRef = panel().symbol
        expect(stale).toMatchObject({
          state: 'stale',
          rows: first.rows,
          start: midnight,
          end: now,
          live: false,
          retrying: false,
        })
        expect(rowText()).toEqual(oldRows)
        const staleInk = sink.rows.every(({ ink }) => ink === '#444')
        const retained = JSON.stringify(rowText()) === JSON.stringify(oldRows)
        expect(staleInk).toBe(true)
        command(ALL_PRICES_EXPORT)
        const staleExports = csvs().length
        expect(staleExports).toBe(1)
        command(ALL_PRICES_RETRY)
        await settle()
        const repeated = status()
        expect(repeated).toMatchObject({ state: 'stale', rows: first.rows, start: midnight, end: now, retrying: false })
        expect(rowText()).toEqual(oldRows)

        transport.connect()
        await settle()
        command(ALL_PRICES_RETRY)
        await settle()
        const recovered = status()
        expect(recovered).toMatchObject({
          state: 'ready',
          start: previous,
          end: midnight - 1,
          live: false,
          retrying: false,
        })
        expect(recovered.rows).toBeGreaterThan(0)
        expect(rowText()).not.toEqual(oldRows)
        expect(sink.rows.some(({ ink }) => ink !== '#444')).toBe(true)
        command(ALL_PRICES_EXPORT)
        expect(csvs()).toHaveLength(2)
        expect(csvs()[1].trim().split('\r\n')).toHaveLength(recovered.rows + 1)
        expect(csvs()[1]).not.toEqual(csvs()[0])

        transport.drop()
        expect(agent.exec(id, { type: 'symbol', symbol: other })).toMatchObject({ ok: true })
        expect(panel()).toMatchObject({ symbol: other, settings: { period: 'yesterday' } })
        mount()
        await settle()
        const switchedFailed = status()
        const switchedRef = panel().symbol
        expect(switchedFailed).toMatchObject({ state: 'error', rows: 0, start: previous })
        expect(rowText()).toEqual([])
        command(ALL_PRICES_EXPORT)
        expect(csvs()).toHaveLength(2)
        transport.connect()
        await settle()
        command(ALL_PRICES_RETRY)
        await settle()
        const switchedRecovered = status()
        expect(switchedRecovered).toMatchObject({ state: 'ready', start: previous, live: false })
        expect(switchedRecovered.rows).toBeGreaterThan(0)
        expect(errors).toEqual([])
        const opened = transport.frames.up
          .slice(sentFrom)
          .map((frame) => JSON.parse(frame))
          .filter((frame) => frame.type === 'open' && frame.op === 'volumeAtPrice.get')
        expect(opened.map(({ params }) => [params.symbol, params.start, params.end])).toEqual(
          expect.arrayContaining([
            [symbol, midnight, now],
            [symbol, previous, midnight - 1],
            [other, previous, midnight - 1],
          ]),
        )
        console.log(
          JSON.stringify({
            market,
            panel: id,
            source: resolved().source.id,
            symbol,
            first: first.rows,
            stale: stale.rows,
            recovered: recovered.rows,
            switched: { symbol: switchedRef, failed: switchedFailed.rows, recovered: switchedRecovered.rows },
            csvs: csvs().length,
            volumeRequests: opened.length,
            evidence: [
              {
                kind: first.state,
                panel: id,
                symbol: firstRef,
                rows: first.rows,
                start: first.start,
                live: first.live,
              },
              {
                kind: stale.state,
                panel: id,
                symbol: staleRef,
                rows: stale.rows,
                start: stale.start,
                end: stale.end,
                live: stale.live,
                retained,
                staleInk,
                exports: staleExports,
              },
              {
                kind: repeated.state,
                panel: id,
                symbol: staleRef,
                rows: repeated.rows,
                start: repeated.start,
                end: repeated.end,
                live: repeated.live,
              },
              {
                kind: recovered.state,
                panel: id,
                symbol: staleRef,
                rows: recovered.rows,
                start: recovered.start,
                end: recovered.end,
                live: recovered.live,
              },
              { kind: switchedFailed.state, panel: id, symbol: switchedRef, rows: switchedFailed.rows },
              { kind: switchedRecovered.state, panel: id, symbol: switchedRef, rows: switchedRecovered.rows },
            ],
          }),
        )
      } finally {
        handle?.dispose()
      }
    },
    30000,
  )
})
