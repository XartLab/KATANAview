// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { createStore } from '@tanstack/react-store'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../../i18n/i18n'
import { emptyConfig } from '../config'
import { PanelHostContext, type PanelHost } from '../host'
import type { FieldSpec, PanelContext, PanelSpec } from '../types'
import { settingsObjects } from './settings-model'
import { SettingsContent } from './SettingsContent'

const textFields: FieldSpec[] = [
  { key: 'defaultBound', label: '默认上限', tab: 'view', type: 'text', default: '' },
  { key: 'fixedBound', label: '固定上限', tab: 'view', type: 'text', default: '', maxLength: 64 },
  { key: 'unboundedNull', label: '不限空值', tab: 'view', type: 'text', default: '', maxLength: null },
  { key: 'unboundedInf', label: '不限无穷', tab: 'view', type: 'text', default: '', maxLength: Infinity },
]
const textSpec: PanelSpec = {
  kind: 'text-test',
  tabs: [['view', '视图']],
  fields: textFields,
  Body: () => null,
}

function renderTextSettings() {
  const config = emptyConfig()
  const settings = Object.fromEntries(textFields.map((field) => [field.key, field.default]))
  const ctx = {
    spec: textSpec,
    settings,
    instance: { id: 'e1', symbol: null, config },
    dispatch: () => ({ ok: true }),
  } as unknown as PanelContext
  const [panel] = settingsObjects(textSpec, config, () => '')
  const tab = panel.tabs[0]!
  const store = createStore({ prefs: { connections: [] } })
  return renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <PanelHostContext value={{ store } as unknown as PanelHost}>
        <SettingsContent ctx={ctx} object={panel} tab={tab} onTarget={() => {}} />
      </PanelHostContext>
    </I18nProvider>,
  )
}

const inputTag = (html: string, label: string) => {
  const match = new RegExp(`<input[^>]*aria-label="${label}"[^>]*>`).exec(html)
  expect(match).not.toBeNull()
  return match![0]
}

beforeAll(() => activateLocale('zh-CN'))

describe('设置页文本框 maxLength 渲染', () => {
  it('有限上限写入 maxlength，null 与 Infinity 不渲染非法 maxlength 属性', () => {
    const html = renderTextSettings()
    expect(inputTag(html, '默认上限')).toMatch(/\bmaxlength="200"/i)
    expect(inputTag(html, '固定上限')).toMatch(/\bmaxlength="64"/i)
    expect(inputTag(html, '不限空值')).not.toMatch(/\bmaxlength=/i)
    expect(inputTag(html, '不限无穷')).not.toMatch(/\bmaxlength=/i)
  })
})
