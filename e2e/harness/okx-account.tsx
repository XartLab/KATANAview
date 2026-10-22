// SPDX-License-Identifier: AGPL-3.0-only
import { createRoot } from 'react-dom/client'
import { createLocalServiceMonitor, type ServiceEndpoint } from '../../src/connections/local-service'
import { startServiceFeeds } from '../../src/connections/service-feeds'
import { AlertToasts } from '../../src/shell/AlertToasts'
import { OkxAccountConnections } from '../../src/shell/OkxAccountConnections'
import { createConsoleController } from '../../src/workspace/store'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/500.css'
import '../../src/styles/tokens.css'
import '../../src/styles/base.css'
import '../../src/ui/ui.css'
import '../../src/styles/shell.css'
import '../../src/styles/panel.css'
import '../../src/styles/symbol.css'

// OKX 模拟盘账户的浏览器测试页（#405）：真的连接窗里的 OKX 一节、真的「外部下单」弹出提示、真的找服务 / 换票据 / WebSocket；
// 服务是测试起的真进程（KATANA_OKX=fake，连测试进程里的假 OKX），地址经 window.katanaDiscover 交出，检查间隔缩短到 300 毫秒。
const memory = new Map<string, string>()
const controller = createConsoleController({
  getItem: (key) => memory.get(key) ?? null,
  setItem: (key, value) => void memory.set(key, value),
})
const monitor = createLocalServiceMonitor({
  intervalMs: 300,
  timeoutMs: 1000,
  available: () => true,
  discover: async () => (await (window as DiscoverWindow).katanaDiscover?.()) ?? null,
})
startServiceFeeds(monitor)
Object.assign(window, { okxAccountHarness: { monitor } })

createRoot(document.getElementById('root')!).render(
  <>
    <OkxAccountConnections monitor={monitor} />
    <AlertToasts controller={controller} />
  </>,
)

type DiscoverWindow = Window & { katanaDiscover?: () => Promise<ServiceEndpoint | null> }

declare global {
  interface Window {
    okxAccountHarness: { monitor: typeof monitor }
  }
}
