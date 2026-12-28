// SPDX-License-Identifier: AGPL-3.0-only
import { useSelector } from '@tanstack/react-store'
import { I18nProvider } from '@lingui/react'
import { applyRendering, installThemeRestyle, readRendering } from '@katana-ui/react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { createLedger, createMemoryPort, type Ledger } from '@katanaview/ledger'
import { activateLocale, i18n } from '../../src/i18n/i18n'
import { PanelHostContext } from '../../src/panels/kit/host'
import { PaintContext, createPaintClient } from '../../src/panels/kit/paint/paint-client'
import { FlowContext, createFlowClient } from '../../src/panels/kit/paint/flow-client'
import { WorkspaceCanvas } from '../../src/workspace/pane/WorkspaceCanvas'
import { createConsoleController, PREFS_STORAGE_KEY, type ConsoleController } from '../../src/workspace/store'
import {
  emptyWorkspaceState,
  addWorkspace,
  isolatePane,
  splitPane,
  serializeWorkspaceState,
  WORKSPACE_STORAGE_KEY,
} from '../../src/workspace/model'
import { createExecutionClient } from '../../src/execution/client'
import { createServiceLink } from '../../src/connections/service/service-link'
import { newConnection } from '../../src/connections/connect/connection'
import { localService } from '../../src/connections/service/local-service'
import { startServiceFeeds } from '../../src/connections/sources/service-feeds'
import { clockMessage } from '../../src/connections/clock'
import { LogoSources } from '../../src/ui/LogoSources'
import { Fragment, useEffect, useMemo } from 'react'
import { BTC_PERP } from '@katanaview/ledger/testing'
import { useLastClose } from '../../src/panels/chart/hud/last-close'
import { katanaUIVersion } from './board-version'
import { views, panels, pieceKey } from './pieces'
import { BOOK_COLORS } from '../../src/panels/kit/market/book-defaults'
import { waveExamples } from './wave'
import { previewExamples } from './workspace-previews'
import { DockDesk } from './DockDesk'
import { Journey } from './Journey'
import { openJourney, type JourneySession } from './journey-session'
import { AccountParts } from './AccountParts'
import { ChartParts } from './ChartParts'
import { AccountPlan } from './AccountPlan'
import { WatchPlan } from './WatchPlan'
import { BoardMargin } from './BoardMargin'
import { TradingParts } from './TradingParts'
import { TradeExamples, tradeExamples } from './TradeExamples'
import { checkResult, createBook, type BoardBook } from './book'
import { boardExecution } from './board-execution'

import { setupUnused } from './unused'
import '@fontsource-variable/inter'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/500.css'
import '@katana-ui/tokens/tokens.css'
import '../../src/styles/base.css'
import '../../src/ui/ui.css'
import '../../src/styles/shell.css'
import '../../src/styles/panel.css'
import '../../src/styles/symbol.css'
import '../../src/styles/connections.css'
import '../../src/styles/top-menu.css'
import '../../src/styles/chat.css'
import '../../src/styles/trace.css'
import '../../src/styles/graphite.css'
import '@katana-ui/react/ui.css'
import './wave.css'

declare const taste: { setup(id: string, attach: (root: ShadowRoot) => () => void): void }

document.title = `KATANA 工作台与 KatanaUI ${katanaUIVersion} · 组件白板`
const rendering = readRendering()
applyRendering({ ...rendering, fonts: { ...rendering.fonts, ui: 'inter', num: 'barlow-condensed' } })
const stopRestyle = installThemeRestyle()
const worker = new Worker(new URL('../../src/paint-worker.ts', import.meta.url), { type: 'module' })
// 只订阅现有服务的公共行情，不启动工作台的连接同步、私有账户同步或 Agent。
const feeds = startServiceFeeds(localService)
worker.postMessage(clockMessage())
feeds.attach(worker)
const paint = createPaintClient(worker)
let flowWorker: Worker | undefined
const flow = createFlowClient(() => {
  flowWorker = new Worker(new URL('../../src/flow-worker.ts', import.meta.url), { type: 'module' })
  flowWorker.postMessage(clockMessage())
  feeds.attach(flowWorker)
  return flowWorker
})
// 台账卡共用一份数据。行情卡单独用空账本，防止把示例委托叠到真实图表上。
function isolated(ledger: Ledger) {
  return { ledger, execution: createExecutionClient({ ledger, link: createServiceLink({ lazy: true }).link }) }
}
const paper = createBook()
const demo = paper.then((book) => {
  const source = isolated(book.ledger)
  source.execution.ownQuote = book.gateway.quote
  return source
})
const accountCards = Promise.all([paper, demo]).then(([book, source]) => ({
  ledger: book.ledger,
  execution: boardExecution(book, source.execution),
}))
// 交易画板只消费图上的公开收盘价。这里的账户、撮合和交易锁全部留在本页。
const deskIds = views.filter((id) => id.startsWith('desk-'))
const marketDesk = deskIds.includes('desk-orderBook')
const desk = deskIds.length
  ? createBook(true).then((book) => {
      const { ledger, execution } = isolated(book.ledger)
      return { book, ledger, execution: boardExecution(book, execution, true) }
    })
  : null
const started = new WeakSet<BoardBook>()
function DemoQuotes({ book, widget, controller }: { book: BoardBook; widget: string; controller: ConsoleController }) {
  const symbol = useSelector(
    controller.store,
    ({ workspace }) =>
      workspace.workspaces[0]?.layout.panes.flatMap((p) => p.widgets).find((w) => w.id === widget)?.symbol,
  )
  const price = useLastClose(widget)?.close
  useEffect(() => {
    if (symbol !== BTC_PERP.ref || !price || !Number.isFinite(price)) return
    const instrument = BTC_PERP.ref
    book.print(instrument, price, 1)
    if (started.has(book)) return
    started.add(book)
    // 只在白板初始化时演示一笔已成交的单和一笔离现价约 1% 的挂单，数量均为一个最小交易单位。
    const order = { account: book.selected.state.id, instrument, side: 'buy' as const, qty: BTC_PERP.qtyStep }
    checkResult(book.gateway.place({ ...order, type: 'market' }, 'ui'))
    book.print(instrument, price, 1)
    const tick = Number(BTC_PERP.tickSize)
    const bid = (Math.floor((price * 0.99) / tick) * tick).toFixed(BTC_PERP.tickSize.split('.')[1]?.length ?? 0)
    checkResult(book.gateway.place({ ...order, type: 'limit', price: bid }, 'ui'))
  }, [price, book, symbol])
  return null
}
let deskController: ConsoleController | undefined
let deskOwners = 0
const market = isolated(createLedger({ open: async () => createMemoryPort() }))
import.meta.hot?.dispose(async () => {
  if (desk) {
    const preview = await desk
    preview.book.gateway.dispose()
    preview.execution.dispose()
    preview.ledger.close()
  }
  ;(await paper).gateway.dispose()
  stopRestyle()
  feeds.stop()
  worker.terminate()
  flowWorker?.terminate()
  for (const source of [market, await demo]) {
    source.execution.dispose()
    source.ledger.close()
  }
})
const ready = activateLocale('zh-CN')
setupUnused()
function CurrentPanel({
  controller,
  onAdd,
  ws,
  pane,
}: {
  controller: ConsoleController
  onAdd?: (id?: string) => void
  ws?: string
  pane?: string
}) {
  const state = useSelector(controller.store, (s) => s.workspace)
  // 白板上分开摆放各窗格，控制器里仍是同一工作区、同一联动组，图表和票据共享草稿。
  const workspace = useMemo(() => {
    const visible = ws && pane ? isolatePane(state, ws, pane) : state
    return visible.workspaces.find((w) => w.id === ws) ?? visible.workspaces[0]
  }, [state, ws, pane])
  const Provider = workspace.layout.panes.some((p) => p.widgets.some((w) => w.kind === 'accounts'))
    ? BoardMargin
    : Fragment
  return (
    <I18nProvider i18n={i18n}>
      <PaintContext value={paint}>
        <FlowContext value={flow}>
          <LogoSources>
            <PanelHostContext value={controller}>
              <Provider>
                <WorkspaceCanvas
                  embedded
                  controller={controller}
                  workspace={workspace}
                  openDialog={(dialog) => {
                    if (dialog.type === 'instruments') onAdd?.(dialog.mode === 'watchlist' ? dialog.list : undefined)
                  }}
                  onOpenWorkspace={() => {}}
                />
              </Provider>
            </PanelHostContext>
          </LogoSources>
        </FlowContext>
      </PaintContext>
    </I18nProvider>
  )
}

// design-pipeline 在 DOMContentLoaded 把视口、工具栏和键盘说明放进 body。整块白板共用一个主区域。
document.addEventListener('DOMContentLoaded', () => {
  const main = document.createElement('main')
  main.setAttribute('aria-label', document.title)
  const heading = document.createElement('h1')
  heading.className = 'tc-sr'
  heading.textContent = document.title
  main.append(heading, ...document.querySelectorAll('body > :is(.tc-viewport, .tc-controls, .tc-sr, .tc-frame)'))
  document.body.append(main)
})

const watchIds = [
  'watch-plan',
  'watchlist',
  'multiMinute',
  'watchlist-risk',
  'watchlist-scatter',
  'tickerTape',
  'scriptScreener',
]
const linked = views.filter((id) => watchIds.includes(id))
// 切换画板只带上本标签页的自选，绝不接入工作台存档。
const listKey = 'katana:board:watchlists'
const sessionLists = sessionStorage.getItem(listKey)
let watchController: ConsoleController | undefined
let owners = 0
for (const id of views) {
  taste.setup(pieceKey(id), (root) => {
    const slot = document.createElement('slot')
    root.append(slot)
    const mount = document.createElement('div')
    mount.className = 'kc-app'
    if (marketDesk) mount.dataset.marketDesk = id
    root.host.append(mount)
    const app = createRoot(mount)
    let disposed = false
    if (id.startsWith('study-')) {
      void Promise.all([ready, import('./TradeStudy')]).then(([, { TradeStudy }]) => {
        if (!disposed) app.render(<I18nProvider i18n={i18n}><TradeStudy id={id} /></I18nProvider>)
      })
      return () => {
        disposed = true
        app.unmount()
        mount.remove()
      }
    }
    if (id === 'journey' || id === 'dock') {
      mount.dataset.marketDesk = 'journey'
      let session: JourneySession | undefined
      void ready
        .then(() => openJourney(id === 'dock'))
        .then((workspace) => {
          if (disposed) return workspace.dispose()
          session = workspace
          const { controller, ws } = workspace
          app.render(
            <I18nProvider i18n={i18n}>
              <PanelHostContext value={controller}>
                {id === 'dock' ? (
                  <PaintContext value={paint}>
                    <FlowContext value={flow}>
                      <LogoSources>
                        <BoardMargin>
                          <DockDesk session={workspace} />
                        </BoardMargin>
                      </LogoSources>
                    </FlowContext>
                  </PaintContext>
                ) : (
                  <Journey
                    session={workspace}
                    renderPane={(pane, pick) => (
                      <CurrentPanel controller={controller} ws={ws} pane={pane} onAdd={pick} />
                    )}
                  />
                )}
              </PanelHostContext>
            </I18nProvider>,
          )
        })
        .catch((error) => {
          if (!disposed) mount.textContent = String(error)
          console.error(error)
        })
      return () => {
        disposed = true
        app.unmount()
        session?.dispose()
        mount.remove()
        slot.remove()
      }
    }
    const Example = previewExamples.get(id) ?? waveExamples.get(id)
    if (Example) {
      mount.dataset.example = id
      // 原生画布在挂载后立即测量、适配首屏，首帧就应包含所有用例。
      flushSync(() => app.render(<Example id={id} />))
      return () => {
        app.unmount()
        mount.remove()
        slot.remove()
      }
    }
    if (id.startsWith('acct-') || id.startsWith('quant-') || id.startsWith('trade-') || tradeExamples.has(id)) {
      void Promise.all([ready, paper]).then(([, book]) => {
        if (!disposed)
          app.render(
            <I18nProvider i18n={i18n}>
              {tradeExamples.has(id) ? (
                <TradeExamples id={id} />
              ) : id.startsWith('trade-') ? (
                <TradingParts id={id.slice(6)} book={book} />
              ) : id.startsWith('acct-') ? (
                <AccountParts book={book} part={id.slice(5)} />
              ) : (
                <ChartParts part={id.slice(6)} />
              )}
            </I18nProvider>,
          )
      })
      return () => {
        disposed = true
        app.unmount()
        mount.remove()
      }
    }
    if (id === 'ticket-reference') {
      app.render(
        <a
          href="https://www.tradingview.com/charting-library-docs/latest/trading_terminal/order-ticket/"
          target="_blank"
          rel="noreferrer"
          title="打开 TradingView 官方订单面板文档"
        >
          <img
            width="315"
            height="737"
            referrerPolicy="no-referrer"
            draggable="false"
            alt="TradingView 官方 Order Ticket 图，点击查看官方文档"
            src="https://www.tradingview.com/charting-library-docs/assets/images/order-ticket-panel-0ca1a0cb71b54f3d3b2dc23b071cabda.png"
          />
        </a>,
      )
      return () => {
        app.unmount()
        mount.remove()
      }
    }
    let stop: (() => void) | undefined
    let controller: ConsoleController | undefined
    const isDesk = deskIds.includes(id)
    const isWatch = linked.includes(id)
    const detail = id.endsWith('-now')
    const quotes =
      !detail &&
      ![
        'account',
        'account-plan',
        'accounts',
        'positions',
        'orders',
        'trades',
        'journal',
        'riskManager',
        'riskBoard',
      ].includes(id)
    const panel = panels.get(id)
    if (detail) mount.classList.add('kr-part')
    const accountCard = detail || ['account', 'account-plan', 'accounts'].includes(id)
    void Promise.all([ready, isDesk && desk ? desk : accountCard ? accountCards : quotes ? market : demo])
      .then(async ([, { ledger, execution }]) => {
        if (disposed) return
        const initial = emptyWorkspaceState()
        const ws = isWatch ? 'board-' + id : initial.activeWorkspaceId
        const pane = isDesk ? 'p' + (deskIds.indexOf(id) + 1) : 'p1'
        const createPreview = () => {
          const state = isDesk
            ? deskIds
                .slice(1)
                .reduce(
                  (prev, _, i) => splitPane(prev, ws, 'p1', 'right', 'p' + (i + 2)),
                  isolatePane(initial, ws, 'p1', true),
                )
            : isWatch
              ? linked.reduce(
                  (state, key) => isolatePane(addWorkspace(state, 'board-' + key), 'board-' + key, 'p1'),
                  initial,
                )
              : isolatePane(initial, ws, 'p1')
          const memory = new Map<string, string>([[WORKSPACE_STORAGE_KEY, serializeWorkspaceState(state)]])
          if (isWatch && sessionLists) memory.set(PREFS_STORAGE_KEY, sessionLists)
          // 交易客户端只持有未连接的独立链路，画布只用内存工作区，绝不打开用户存档。
          const viewController = createConsoleController(
            {
              getItem: (k) => memory.get(k) ?? null,
              setItem: (k, v) => {
                memory.set(k, v)
                if (isWatch && k === PREFS_STORAGE_KEY) {
                  const { watchlists } = JSON.parse(v)
                  if (Array.isArray(watchlists)) sessionStorage.setItem(listKey, JSON.stringify({ watchlists }))
                }
              },
            },
            ledger,
            execution,
          )
          viewController.receiveConnections(
            ['binance', 'okx'].map((provider) => ({ ...newConnection({ id: provider, provider }), on: true })),
          )
          return viewController
        }
        if (isDesk) {
          deskController ??= createPreview()
          controller = deskController
          deskOwners++
        } else if (isWatch) {
          if (!watchController) {
            watchController = createPreview()
            if (!sessionLists) {
              const result = watchController.watchlistAction({
                type: 'add',
                list: watchController.store.state.prefs.watchlists[0].id,
                symbols: [
                  'BTCUSDT-PERP.BINANCE',
                  'ETHUSDT-PERP.BINANCE',
                  'SOLUSDT-PERP.BINANCE',
                  'BNBUSDT-PERP.BINANCE',
                  'XRPUSDT-PERP.BINANCE',
                  'DOGEUSDT-PERP.BINANCE',
                ],
              })
              if (!result.ok) throw new Error(result.message)
            }
          }
          controller = watchController
          owners++
        } else controller = createPreview()
        const widget = controller.addWidget(
          ws,
          pane,
          detail || id === 'account' || id === 'account-plan'
            ? 'accounts'
            : id === 'watch-plan'
              ? 'watchlist'
              : isDesk
                ? id.slice(5)
                : (panel?.kind ?? id),
          marketDesk && id === 'desk-chart'
            ? { timeframe: 'H1', background: '#0f0f0f', upBody: BOOK_COLORS.ask, downBody: BOOK_COLORS.bid }
            : id === 'watch-plan'
              ? { miniK: false, density: 'compact', layout: 'table', summary: false }
              : id === 'watchlist'
                ? { miniK: true }
                : panel?.tool
                  ? { tool: panel.tool }
                  : {},
        )
        if (!widget) throw new Error('无法载入现用面板 ' + id)
        if (isDesk) controller.panelAction(widget, { type: 'group', group: 'A' })
        if (id === 'desk-orderBook') {
          const preset = controller.panelAction(widget, { type: 'template', op: 'preset', name: 'OpenMarket' })
          if (!preset.ok) throw new Error(preset.message)
          controller.panelAction(widget, { type: 'set', key: 'ticker', value: false })
        }
        if (id === 'desk-chart')
          controller.panelAction(widget, { type: 'set', key: 'orderQty', value: Number(BTC_PERP.qtyStep) })
        if (id === 'desk-accounts')
          controller.panelAction(widget, { type: 'set', key: 'accountTab', value: marketDesk ? 'assets' : 'orders' })
        if (detail) controller.panelAction(widget, { type: 'set', key: 'accountTab', value: id.slice(0, -4) })
        if (quotes && !id.startsWith('cn-')) {
          const choice = controller.panelAction(widget, { type: 'symbol', symbol: 'BTCUSDT-PERP.BINANCE' })
          if (!choice.ok && ['orderBook', 'depthChart', 'chart'].includes(id)) throw new Error(choice.message)
        }
        if (detail) {
          const owner = controller
          void paper.then((book) => {
            if (disposed) return
            const pick = () => owner.panelAction(widget, { type: 'set', key: 'account', value: book.selected.state.id })
            pick()
            const sub = book.selected.subscribe(pick)
            stop = () => sub.unsubscribe()
          })
        }
        if (id === 'account' || id === 'account-plan') {
          const owner = controller
          void paper.then((book) => {
            if (disposed) return
            const follow = () => {
              const selected = owner.activeWorkspace().layout.panes[0]?.widgets.find((item) => item.id === widget)
                ?.config.settings.account
              const id = book.accounts.find((a) => a.id === selected)?.id ?? book.accounts[0].id
              if (book.selected.state.id !== id) book.selected.setState(() => ({ id }))
            }
            const sub = owner.store.subscribe(follow)
            stop = () => sub.unsubscribe()
            follow()
          })
        }
        const preview = controller
        if (isDesk && desk) {
          const { book } = await desk
          if (disposed) return
          app.render(
            <>
              {id === 'desk-chart' && <DemoQuotes book={book} widget={widget} controller={preview} />}
              <CurrentPanel controller={preview} ws={ws} pane={pane} />
            </>,
          )
        } else if (id === 'account-plan') {
          app.render(
            <AccountPlan controller={preview} widget={widget}>
              <CurrentPanel controller={preview} />
            </AccountPlan>,
          )
        } else if (isWatch) {
          app.render(
            <I18nProvider i18n={i18n}>
              <WatchPlan
                controller={preview}
                ws={ws}
                mode={id}
                render={(onAdd) => <CurrentPanel controller={preview} ws={ws} onAdd={onAdd} />}
              />
            </I18nProvider>,
          )
        } else app.render(<CurrentPanel controller={preview} />)
      })
      .catch((error) => {
        mount.textContent = String(error)
        console.error(error)
      })
    return () => {
      disposed = true
      app.unmount()
      stop?.()
      if (isDesk && controller) {
        if (--deskOwners === 0) {
          deskController?.dispose()
          deskController = undefined
        }
      } else if (isWatch && controller) {
        if (--owners === 0) {
          watchController?.dispose()
          watchController = undefined
        }
      } else controller?.dispose()
      mount.remove()
    }
  })
}
