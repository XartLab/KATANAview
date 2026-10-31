// SPDX-License-Identifier: AGPL-3.0-only
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { i18n } from '../i18n/i18n'
import { describe, expect, it } from 'vite-plus/test'
import type { StoragePort } from '../workspace/model'
import { createConsoleController } from '../workspace/store'
import { SoundToggle } from './SoundToggle'

// 渲染用到 useLingui 的组件要包 I18nProvider（见 settings-pages.test.tsx）。
const renderToStaticMarkup = (node: ReactNode) => renderMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)

const memory = (): StoragePort => {
  const data = new Map<string, string>()
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value)
    },
  }
}

describe('顶栏的提示音开关', () => {
  it('开着时没按下、写着音量；静音或音量为 0 时按下、换成静音图标并说怎么打开', () => {
    const controller = createConsoleController(memory())
    const render = () => renderToStaticMarkup(<SoundToggle controller={controller} onSettings={() => {}} />)
    expect(render()).toContain('aria-pressed="false"')
    expect(render()).toContain('提示音 70%：点一下静音，右键调音量')
    controller.setSound({ muted: true })
    expect(render()).toContain('aria-pressed="true"')
    expect(render()).toContain('class="kc-sound-toggle is-off"')
    controller.setSound({ muted: false, volume: 0 })
    expect(render()).toContain('提示音关着：点一下打开，右键调音量')
  })
})
