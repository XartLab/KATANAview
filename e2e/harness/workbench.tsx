// SPDX-License-Identifier: AGPL-3.0-only
// 组件工作台（pnpm dev:workbench）：图表左边的绘图栏、指标图例、交易布局右边的面板，各自单独挂在一页上，用夹具或本机服务的模拟行情。
// 改哪个组件，Vite 只热替换那一个模块，不用重载整个应用；只在开发服务器里有，正式构建（根目录 vite.config.ts）不打它。
// 这个入口只挂根节点，不导出组件：它不是热替换的边界，改组件时不会再跑一次 createRoot。
import { I18nProvider } from '@lingui/react'
import { createRoot } from 'react-dom/client'
import { i18n } from '../../src/i18n/i18n'
import { applyAppearance, DEFAULT_APPEARANCE } from '../../src/styles/appearance'
import { Workbench } from './workbench/workbench-app'
import '@fontsource-variable/inter'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/500.css'
import '@katana-ui/tokens/tokens.css'
import '../../src/styles/base.css'
import '../../src/ui/ui.css'
import '../../src/styles/shell.css'
import '../../src/styles/panel.css'
import '../../src/styles/symbol.css'
import '@katana-ui/react/ui.css'
import './workbench/workbench.css'

applyAppearance(document.documentElement, DEFAULT_APPEARANCE, false)
createRoot(document.getElementById('root')!).render(
  <I18nProvider i18n={i18n}>
    <Workbench />
  </I18nProvider>,
)
