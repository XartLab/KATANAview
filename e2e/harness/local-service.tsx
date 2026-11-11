// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { createRoot } from 'react-dom/client'
import { createLocalServiceMonitor } from '../../src/connections/local-service'
import { i18n } from '../../src/i18n/i18n'
import { LocalServiceStatus } from '../../src/shell/LocalServiceStatus'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/500.css'
import '../../src/styles/tokens.css'
import '../../src/styles/base.css'
import '../../src/ui/ui.css'
import '../../src/styles/shell.css'
import '../../src/styles/panel.css'
import '../../src/styles/symbol.css'
import '../../src/styles/connections.css'
// 新组件层的样式（#1774）排在别的样式后面：Tailwind 的类要压得过没分层的旧样式。
import '../../src/ui/shadcn.css'

// 本机服务的浏览器测试页：真的顶栏状态与它的弹出层、真的找服务与健康检查（走开发服务器的 /__katana/service
// 和独立起的服务进程），只是检查间隔缩短到 300 毫秒，测试不用等三秒。
const monitor = createLocalServiceMonitor({ intervalMs: 300, timeoutMs: 1000 })
Object.assign(window, { localServiceHarness: { monitor } })

createRoot(document.getElementById('root')!).render(
  <I18nProvider i18n={i18n}>
    <header className="kc-topbar" style={{ flex: 'none' }}>
      <LocalServiceStatus monitor={monitor} onOpen={() => {}} />
    </header>
  </I18nProvider>,
)

declare global {
  interface Window {
    localServiceHarness: { monitor: typeof monitor }
  }
}
