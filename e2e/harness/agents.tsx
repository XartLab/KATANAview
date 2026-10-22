import { createRoot } from 'react-dom/client'
import { installAgentBridge, type ConnectedAgent } from '../../src/agent/bridge'
import { createBrowserLedger } from '../../src/ledger/browser'
import { PanelHostContext } from '../../src/panels/kit/host'
import { PendingQueue } from '../../src/shell/PendingQueue'
import { ShellDialogs } from '../../src/shell/ShellDialogs'
import { followAppearance } from '../../src/workspace/follow-appearance'
import { createConsoleController } from '../../src/workspace/store'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/500.css'
import '../../src/styles/tokens.css'
import '../../src/styles/base.css'
import '../../src/ui/ui.css'
import '../../src/styles/shell.css'
import '../../src/styles/panel.css'
import '../../src/styles/symbol.css'
import '../../src/styles/graphite.css'

// Agent 的浏览器测试页：真的「连接」窗（含 Agent 权限一节，加 ?connections 才打开）、顶栏的「待确认」入口、
// 真的控制器和 window.katana。工作区存档与偏好放内存；窗口一直开着，测试直接点里面的控件。
// 加 ?appearance 打开设置窗口的「外观」页（#370 的主题与减少透明度），外观跟应用一样经 followAppearance 套到根节点。
const memory = new Map<string, string>()
const { ledger } = createBrowserLedger()
const controller = createConsoleController(
  { getItem: (key) => memory.get(key) ?? null, setItem: (key, value) => void memory.set(key, value) },
  ledger,
)
installAgentBridge(controller)
followAppearance(controller)
Object.assign(window, { agentsHarness: { controller } })

const connections = new URLSearchParams(location.search).has('connections')
const appearance = new URLSearchParams(location.search).has('appearance')
createRoot(document.getElementById('root')!).render(
  <PanelHostContext value={controller}>
    <header style={{ display: 'flex', padding: 8 }}>
      <PendingQueue controller={controller} />
    </header>
    {connections && (
      <ShellDialogs dialog={{ type: 'connections' }} controller={controller} onClose={() => {}} onOpen={() => {}} />
    )}
    {appearance && (
      <ShellDialogs
        dialog={{ type: 'settings', page: 'appearance' }}
        controller={controller}
        onClose={() => {}}
        onOpen={() => {}}
      />
    )}
  </PanelHostContext>,
)

declare global {
  interface Window {
    /** bot / widgetId 由测试填：扮演 Agent 的句柄，和它要改的面板。 */
    agentsHarness: { controller: typeof controller; bot?: ConnectedAgent; widgetId?: string }
  }
}
