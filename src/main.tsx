import { RouterProvider } from '@tanstack/react-router'
import { createRoot } from 'react-dom/client'
import { installAgentBridge } from './agent/bridge'
import { createConsoleRouter } from './router'
import { WORKSPACE_STORAGE_KEY, type StoragePort } from './workspace/model'
import { createConsoleController, TEMPLATE_STORAGE_KEY } from './workspace/store'
import './styles/tokens.css'
import './styles/base.css'
import './ui/ui.css'
import './styles/shell.css'
import './styles/panel.css'
import './styles/symbol.css'

const root = document.getElementById('root')
if (!root) throw new Error('Console root missing')

let storage: StoragePort
try {
  storage = window.localStorage
  storage.getItem(WORKSPACE_STORAGE_KEY)
} catch {
  const memory = new Map<string, string>()
  storage = { getItem: (key) => memory.get(key) ?? null, setItem: (key, value) => { memory.set(key, value) } }
}

const controller = createConsoleController(storage)
// 多窗口：另一个窗口改了存档，这里跟着更新。
const syncWindow = (event: StorageEvent) => {
  if (event.key === WORKSPACE_STORAGE_KEY) controller.receiveArchive(event.newValue)
  if (event.key === TEMPLATE_STORAGE_KEY) controller.receiveTemplates()
}
window.addEventListener('storage', syncWindow)
import.meta.hot?.dispose(() => window.removeEventListener('storage', syncWindow))

installAgentBridge(controller)
createRoot(root).render(<RouterProvider router={createConsoleRouter(controller)} />)
