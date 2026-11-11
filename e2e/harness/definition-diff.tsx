// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { createRoot } from 'react-dom/client'
import { i18n } from '../../src/i18n/i18n'
import { DefinitionDiff } from '../../src/ui/DefinitionDiff'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/500.css'
import '../../src/styles/tokens.css'
import '../../src/styles/base.css'
import '../../src/ui/ui.css'
// 新组件层的样式（#1774）排在别的样式后面：Tailwind 的类要压得过没分层的旧样式。
import '../../src/ui/shadcn.css'

// 差异视图 DefinitionDiff（#1070）的浏览器测试页：只画夹具，不接数据、不接面板。
// 第一块：一份工具定义改了两行（描述与 limit 的上限），期望 +2 −2；
// 第二块：一份 500 行的脚本改了中间一行，期望折叠出两段「展开 N 行」。
// 加 ?theme=graphite 切到石墨主题。
const theme = new URLSearchParams(location.search).get('theme')
if (theme) document.documentElement.dataset.theme = theme

const beforeTool = {
  name: 'place_order',
  description: 'Place an order through the execution gateway',
  parameters: {
    symbol: { type: 'string' },
    side: { enum: ['buy', 'sell'] },
    limit: { type: 'number', maximum: 10 },
    timeInForce: { enum: ['GTC', 'IOC'] },
  },
}
const afterTool = {
  ...beforeTool,
  description: 'Place an order through the execution gateway; rejected while the trade lock is on',
  parameters: { ...beforeTool.parameters, limit: { type: 'number', maximum: 20 } },
}
const script = (changed: boolean) =>
  Array.from({ length: 500 }, (_, i) =>
    changed && i === 250
      ? '  let size = base * 2 // ' + 'a long comment that runs well past the right edge of the diff area, '.repeat(3)
      : `  step(${i})`,
  ).join('\n')

createRoot(document.getElementById('root')!).render(
  <I18nProvider i18n={i18n}>
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 16, padding: 16, width: 640 }}>
      <div data-testid="tool">
        <DefinitionDiff name="place_order.json" before={beforeTool} after={afterTool} />
      </div>
      <div data-testid="script" style={{ maxHeight: 360, overflow: 'auto' }}>
        <DefinitionDiff name="entry.ks" before={script(false)} after={script(true)} language="katana-script" />
      </div>
    </div>
  </I18nProvider>,
)
