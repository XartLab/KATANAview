// SPDX-License-Identifier: AGPL-3.0-only
import { useSelector } from '@tanstack/react-store'
import { I18nProvider } from '@lingui/react'
import { applyRendering, installThemeRestyle, readRendering } from '@katana-ui/react'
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
import { Fragment } from 'react'
import { katanaUIVersion } from './board-version'
import { views, panels, pieceKey } from './pieces'
import { AccountParts } from './AccountParts'
import { ChartParts } from './ChartParts'
import { AccountPlan } from './AccountPlan'
import { WatchPlan } from './WatchPlan'
import { BoardMargin } from './BoardMargin'
import { TradingParts } from './TradingParts'
import { TradeExamples, tradeExamples } from './TradeExamples'
import { createBook } from './book'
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
const market = isolated(createLedger({ open: async () => createMemoryPort() }))
import.meta.hot?.dispose(async () => {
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
}: {
  controller: ConsoleController
  onAdd?: (id?: string) => void
  ws?: string
}) {
  const workspace = useSelector(
    controller.store,
    (s) => s.workspace.workspaces.find((w) => w.id === ws) ?? s.workspace.workspaces[0],
  )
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
    root.host.append(mount)
    const app = createRoot(mount)
    let disposed = false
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
        <a href="https://www.tradingview.com/charting-library-docs/latest/trading_terminal/order-ticket/"
          target="_blank" rel="noreferrer" title="打开 TradingView 官方订单面板文档">
          <img width="315" height="737" referrerPolicy="no-referrer" draggable="false"
            alt="TradingView 官方 Order Ticket 图，点击查看官方文档"
            src="https://www.tradingview.com/charting-library-docs/assets/images/order-ticket-panel-0ca1a0cb71b54f3d3b2dc23b071cabda.png" />
        </a>
      )
      return () => {
        app.unmount()
        mount.remove()
      }
    }
    let stop: (() => void) | undefined
    let controller: ConsoleController | undefined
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
    void Promise.all([ready, accountCard ? accountCards : quotes ? market : demo])
      .then(([, { ledger, execution }]) => {
        if (disposed) return
        const initial = emptyWorkspaceState()
        const ws = isWatch ? 'board-' + id : initial.activeWorkspaceId
        const createPreview = () => {
          const state = isWatch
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
        if (isWatch) {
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
          'p1',
          detail || id === 'account' || id === 'account-plan'
            ? 'accounts'
            : id === 'watch-plan'
              ? 'watchlist'
              : (panel?.kind ?? id),
          id === 'watch-plan'
            ? { miniK: false, density: 'compact', layout: 'table', summary: false }
            : id === 'watchlist'
              ? { miniK: true }
              : panel?.tool
                ? { tool: panel.tool }
                : {},
        )
        if (!widget) throw new Error('无法载入现用面板 ' + id)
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
        if (id === 'account-plan') {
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
      if (isWatch && controller) {
        if (--owners === 0) {
          watchController?.dispose()
          watchController = undefined
        }
      } else controller?.dispose()
      mount.remove()
    }
  })
}
