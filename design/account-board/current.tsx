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
import { createConsoleController, type ConsoleController } from '../../src/workspace/store'
import {
  emptyWorkspaceState,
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
import { EntryAudit } from './EntryAudit'
import { AccountPlan } from './AccountPlan'
import { WatchPlan } from './WatchPlan'
import { BoardMargin } from './BoardMargin'
import { PaperTicket } from './PaperTicket'
import { createBook } from './book'
import { ComponentInventory } from './ComponentInventory'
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
const views = [
  'audit',
  'account-plan',
  'watch-plan',
  'account',
  'chart',
  'orderBook',
  'depthChart',
  'watchlist',
  'ticket',
  'inventory',
  'atas',
] as const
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
function CurrentPanel({ controller, onAdd }: { controller: ConsoleController; onAdd?: () => void }) {
  const workspace = useSelector(controller.store, (s) => s.workspace.workspaces[0])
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
                    if (dialog.type === 'instruments') onAdd?.()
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

for (const id of views) {
  taste.setup(id, (root) => {
    const slot = document.createElement('slot')
    root.append(slot)
    const mount = document.createElement('div')
    mount.className = 'kc-app'
    root.host.append(mount)
    const app = createRoot(mount)
    let disposed = false
    if (id === 'audit') {
      void ready.then(() => {
        if (!disposed)
          app.render(
            <I18nProvider i18n={i18n}>
              <EntryAudit />
            </I18nProvider>,
          )
      })
      return () => {
        disposed = true
        app.unmount()
        mount.remove()
      }
    }
    if (id === 'inventory' || id === 'atas') {
      app.render(<ComponentInventory atas={id === 'atas'} />)
      return () => {
        app.unmount()
        mount.remove()
      }
    }
    if (id === 'ticket') {
      void paper
        .then((book) => {
          if (!disposed) app.render(<PaperTicket book={book} />)
        })
        .catch((error) => {
          mount.textContent = String(error)
        })
      return () => {
        disposed = true
        app.unmount()
        mount.remove()
      }
    }
    let stop: (() => void) | undefined
    let controller: ConsoleController | undefined
    let baseline: ConsoleController | undefined
    const quotes = id !== 'account' && id !== 'account-plan'
    void Promise.all([ready, quotes ? market : demo])
      .then(([, { ledger, execution }]) => {
        if (disposed) return
        const initial = emptyWorkspaceState()
        const ws = initial.activeWorkspaceId
        const createPreview = () => {
          const memory = new Map([[WORKSPACE_STORAGE_KEY, serializeWorkspaceState(isolatePane(initial, ws, 'p1'))]])
          // 交易客户端只持有未连接的独立链路，画布只用内存工作区，绝不打开用户存档。
          const viewController = createConsoleController(
            { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, v) },
            ledger,
            execution,
          )
          viewController.receiveConnections(
            ['binance', 'okx'].map((provider) => ({ ...newConnection({ id: provider, provider }), on: true })),
          )
          return viewController
        }
        controller = createPreview()
        const widget = controller.addWidget(ws, 'p1', !quotes ? 'accounts' : id === 'watch-plan' ? 'multiMinute' : id)
        if (!widget) throw new Error('无法载入现用面板 ' + id)
        if (id === 'account-plan') controller.panelAction(widget, { type: 'set', key: 'accountTab', value: 'fills' })
        if (id === 'watchlist') {
          const result = controller.watchlistAction({
            type: 'add',
            list: controller.store.state.prefs.watchlists[0].id,
            symbols: ['BTCUSDT-PERP.BINANCE', 'ETHUSDT-PERP.BINANCE', 'SOLUSDT-PERP.BINANCE'],
          })
          if (!result.ok) throw new Error(result.message)
          const view = controller.panelAction(widget, { type: 'set', key: 'miniK', value: true })
          if (!view.ok) throw new Error(view.message)
        }
        if (quotes && id !== 'watch-plan') {
          const choice = controller.panelAction(widget, { type: 'symbol', symbol: 'BTCUSDT-PERP.BINANCE' })
          if (!choice.ok) throw new Error(choice.message)
        }
        if (id === 'account') {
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
          void paper.then((book) => {
            if (!disposed)
              app.render(
                <I18nProvider i18n={i18n}>
                  <AccountPlan controller={preview} book={book}>
                    <CurrentPanel controller={preview} />
                  </AccountPlan>
                </I18nProvider>,
              )
          })
        } else if (id === 'watch-plan') {
          baseline = createPreview()
          baseline.addWidget(ws, 'p1', 'multiMinute')
          app.render(
            <I18nProvider i18n={i18n}>
              <WatchPlan
                controller={preview}
                before={<CurrentPanel controller={baseline} />}
                render={(onAdd) => <CurrentPanel controller={preview} onAdd={onAdd} />}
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
      baseline?.dispose()
      controller?.dispose()
      mount.remove()
    }
  })
}
