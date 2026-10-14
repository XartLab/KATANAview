import { createRoot } from 'react-dom/client'
import { installAgentBridge, type ConnectedAgent } from '../../src/agent/bridge'
import { createBrowserLedger } from '../../src/ledger/browser'
import { ShellDialogs } from '../../src/shell/ShellDialogs'
import { createConsoleController } from '../../src/workspace/store'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/500.css'
import '../../src/styles/tokens.css'
import '../../src/styles/base.css'
import '../../src/ui/ui.css'
import '../../src/styles/shell.css'
import '../../src/styles/panel.css'
import '../../src/styles/symbol.css'

// Agent 权限设置的浏览器测试页：真的「连接」窗（含 Agent 权限一节）、真的控制器和 window.katana。
// 工作区存档与偏好放内存；窗口一直开着，测试直接点里面的控件。
const memory = new Map<string, string>()
const { ledger } = createBrowserLedger()
const controller = createConsoleController(
  { getItem: (key) => memory.get(key) ?? null, setItem: (key, value) => void memory.set(key, value) },
  ledger,
)
installAgentBridge(controller)
Object.assign(window, { agentsHarness: { controller } })

createRoot(document.getElementById('root')!).render(
  <ShellDialogs dialog={{ type: 'connections' }} controller={controller} onClose={() => {}} onOpen={() => {}} />,
)

declare global {
  interface Window {
    /** bot / widgetId 由测试填：扮演 Agent 的句柄，和它要改的面板。 */
    agentsHarness: { controller: typeof controller; bot?: ConnectedAgent; widgetId?: string }
  }
}
