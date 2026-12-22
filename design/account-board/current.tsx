// SPDX-License-Identifier: AGPL-3.0-only
import { createStore, useSelector } from '@tanstack/react-store'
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
import { createBook } from './book'
import { AccountPanel } from './AccountPanel'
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
const views = ['account', 'journal', 'chart', 'orderBook'] as const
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
const demo = createBook().then(isolated)
const market = isolated(createLedger({ open: async () => createMemoryPort() }))
import.meta.hot?.dispose(async () => {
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
// 白板上是独立的 React 根。账户选择只同步至演示日志的账户筛选，绝不更改下单账户。
const accountSelection = createStore({ id: '' })
const selectAccount = (id: string) => accountSelection.setState(() => ({ id }))

function CurrentPanel({ controller, account }: { controller: ConsoleController; account: boolean }) {
  const workspace = useSelector(controller.store, (s) => s.workspace.workspaces[0])
  return (
    <I18nProvider i18n={i18n}>
      <PaintContext value={paint}>
        <FlowContext value={flow}>
          <LogoSources>
            <PanelHostContext value={controller}>
              {account ? (
                <AccountPanel onAccount={selectAccount} />
              ) : (
                <WorkspaceCanvas
                  embedded
                  controller={controller}
                  workspace={workspace}
                  openDialog={() => {}}
                  onOpenWorkspace={() => {}}
                />
              )}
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
    let controller: ConsoleController | undefined
    let stopFollowing: (() => void) | undefined
    const quotes = id === 'chart' || id === 'orderBook'
    void Promise.all([ready, quotes ? market : demo])
      .then(([, { ledger, execution }]) => {
        if (disposed) return
        const initial = emptyWorkspaceState()
        const ws = initial.activeWorkspaceId
        const memory = new Map([[WORKSPACE_STORAGE_KEY, serializeWorkspaceState(isolatePane(initial, ws, 'p1'))]])
        // 交易客户端只持有未连接的独立链路，画布只用内存工作区，绝不打开用户存档。
        controller = createConsoleController(
          { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, v) },
          ledger,
          execution,
        )
        controller.receiveConnections(
          ['binance', 'okx'].map((provider) => ({ ...newConnection({ id: provider, provider }), on: true })),
        )
        if (id !== 'account') {
          const widget = controller.addWidget(ws, 'p1', id)
          if (!widget) throw new Error('无法载入现用面板 ' + id)
          if (id === 'journal') {
            const follow = () => {
              const value = accountSelection.state.id
              if (value) controller?.panelAction(widget, { type: 'set', key: 'account', value })
            }
            const sub = accountSelection.subscribe(follow)
            stopFollowing = () => sub.unsubscribe()
            follow()
          }
          if (quotes) {
            const choice = controller.panelAction(widget, { type: 'symbol', symbol: 'BTCUSDT-PERP.BINANCE' })
            if (!choice.ok) throw new Error(choice.message)
          }
        }
        app.render(<CurrentPanel controller={controller} account={id === 'account'} />)
      })
      .catch((error) => {
        mount.textContent = String(error)
        console.error(error)
      })
    return () => {
      disposed = true
      stopFollowing?.()
      app.unmount()
      controller?.dispose()
      mount.remove()
    }
  })
}
