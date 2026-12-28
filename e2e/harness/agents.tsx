// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { createRoot } from 'react-dom/client'
import { installAgentBridge, type ConnectedAgent } from '../../src/agent/bridge'
import { localService } from '../../src/connections/service/local-service'
import { customSourcesClient } from '../../src/connections/sources/custom-sources'
import { startServiceFeeds } from '../../src/connections/sources/service-feeds'
import { serviceSources } from '../../src/connections/sources/service-sources'
import { tasksClient } from '../../src/connections/sources/tasks'
import { i18n } from '../../src/i18n/i18n'
import { createBrowserLedger } from '../../src/ledger/browser'
import { scriptPanel } from '../../src/workspace/script-panel'
import { PanelHostContext } from '../../src/panels/kit/host'
import type { ConnectionsPage } from '../../src/panels/kit/types'
import { LocalServiceStatus } from '../../src/shell/connections/LocalServiceStatus'
import { PendingQueue } from '../../src/shell/agents/PendingQueue'
import { ShellDialogs } from '../../src/shell/ShellDialogs'
import { followAppearance } from '../../src/workspace/follow/follow-appearance'
import { followLanguage } from '../../src/workspace/follow/follow-language'
import { announceConnected } from '../../src/shell/connections/connected-notice'
import { followConnections } from '../../src/workspace/monitors/connection-sync'
import { createConsoleController } from '../../src/workspace/store'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/500.css'
import '@katana-ui/tokens/tokens.css'
import '../../src/styles/base.css'
import '../../src/ui/ui.css'
import '../../src/styles/shell.css'
import '../../src/styles/panel.css'
import '../../src/styles/symbol.css'
import '../../src/styles/connections.css'
import '../../src/styles/graphite.css'
import '@katana-ui/react/ui.css'

// Agent 与连接窗的浏览器测试页：真的「连接」窗（加 ?connections 才打开，&page=connections|agent 选先开哪一块）、顶栏的本机服务状态
// 与「待确认」入口、真的控制器和 window.katana。工作区存档与偏好放内存；窗口一直开着，测试直接点里面的控件。
// 加 ?service 才找本机服务、接行情链路（跟应用一样 startServiceFeeds；找服务的桥由测试放进 window.katanaDesktop，交出测试车道的地址），
// 不加就是没有服务；window.agentsHarness.serviceSources 能直接塞数据源清单（多张卡、搜索用）。
// 加 ?alert=<品种> 打开该品种的建告警窗（#472：价格填 0 的读屏提示）。
// 加 ?settings=<页 id> 打开设置窗口的那一页（#2925 的「导入与备份」）；window.agentsHarness.tasks 是页面用的任务客户端，测试经它放、删车道里的任务；
// customSources() 是自定义数据源的客户端（#3015）。
// 加 ?appearance 打开设置窗口的「外观」页（#370 的主题与减少透明度、#382 的界面语言），外观跟应用一样经 followAppearance 套到根节点。
const memory = new Map<string, string>()
const { ledger } = createBrowserLedger()
const controller = createConsoleController(
  { getItem: (key) => memory.get(key) ?? null, setItem: (key, value) => void memory.set(key, value) },
  ledger,
)
installAgentBridge(controller)
followAppearance(controller)
// 界面语言跟应用一样经 followLanguage 切（#382）；浏览器语言由 Playwright 固定成 zh-CN。
await followLanguage(controller).ready
/** 页面用的自定义数据源客户端（#3015 的 e2e 经它在车道里放、删、读按配置接的数据源）；服务没连上是 null。 */
const customSources = () => {
  const endpoint = localService.endpoint()
  return endpoint ? customSourcesClient(endpoint) : null
}
Object.assign(window, { agentsHarness: { controller, serviceSources, tasks: tasksClient, customSources } })
if (new URLSearchParams(location.search).has('service')) {
  startServiceFeeds(localService)
  // 跟应用一样：连接列表在本机服务里，界面读它、经它改（#1688）。
  followConnections(controller, { notify: announceConnected })
}

const connections = new URLSearchParams(location.search).has('connections')
const connectionsPage = (new URLSearchParams(location.search).get('page') ?? undefined) as ConnectionsPage | undefined
// &add 或 &add=<提供方>：打开连接窗就进「添加」表单（品种搜索的「添加连接」「无数据源」来的），后者预选提供方。
const addParam = new URLSearchParams(location.search).get('add')
const appearance = new URLSearchParams(location.search).has('appearance')
const alertSymbol = new URLSearchParams(location.search).get('alert')
const settingsPage = new URLSearchParams(location.search).get('settings')
createRoot(document.getElementById('root')!).render(
  <I18nProvider i18n={i18n}>
    <PanelHostContext value={{ ...controller, showScriptPanel: scriptPanel(controller) }}>
      <header style={{ display: 'flex', alignItems: 'center', padding: 8 }}>
        <LocalServiceStatus onOpen={() => {}} />
        <PendingQueue controller={controller} />
      </header>
      {connections && (
        <ShellDialogs
          dialog={{
            type: 'connections',
            page: connectionsPage,
            add: addParam === null ? undefined : { provider: addParam || undefined },
          }}
          controller={controller}
          onClose={() => {}}
          onOpen={() => {}}
        />
      )}
      {alertSymbol && (
        <ShellDialogs
          dialog={{ type: 'alert', symbol: alertSymbol }}
          controller={controller}
          onClose={() => {}}
          onOpen={() => {}}
        />
      )}
      {settingsPage && (
        <ShellDialogs
          dialog={{ type: 'settings', page: settingsPage }}
          controller={controller}
          onClose={() => {}}
          onOpen={() => {}}
        />
      )}
      {appearance && (
        <ShellDialogs
          dialog={{ type: 'settings', page: 'appearance' }}
          controller={controller}
          onClose={() => {}}
          onOpen={() => {}}
        />
      )}
    </PanelHostContext>
  </I18nProvider>,
)

declare global {
  interface Window {
    /** bot / widgetId 由测试填：扮演 Agent 的句柄，和它要改的面板。 */
    agentsHarness: {
      controller: typeof controller
      serviceSources: typeof serviceSources
      tasks: typeof tasksClient
      customSources: typeof customSources
      bot?: ConnectedAgent
      widgetId?: string
    }
  }
}
