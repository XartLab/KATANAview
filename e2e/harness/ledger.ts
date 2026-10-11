import { installAgentBridge } from '../../src/agent/bridge'
import { createBrowserLedger } from '../../src/ledger/browser'
import { createConsoleController } from '../../src/workspace/store'
import type { ConsoleController } from '../../src/workspace/store'

// 台账的浏览器测试页：真的 IndexedDB、真的 BroadcastChannel、真的 window.katana；工作区存档放内存（台账测试不看它）。
// window.ledgerHarness.controller 给测试扮演「人」：Agent 的补录要人工接受，接受走界面用的 controller.ledgerAction。
const memory = new Map<string, string>()
const { ledger } = createBrowserLedger()
const controller = createConsoleController(
  { getItem: (key) => memory.get(key) ?? null, setItem: (key, value) => void memory.set(key, value) },
  ledger,
)
installAgentBridge(controller)
Object.assign(window, { ledgerHarness: { controller } })

declare global {
  interface Window {
    ledgerHarness: { controller: ConsoleController }
  }
}
