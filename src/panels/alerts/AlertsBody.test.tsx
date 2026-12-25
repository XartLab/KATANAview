// SPDX-License-Identifier: AGPL-3.0-only
import { applyAlertAction, decodeAlerts } from '@katanaview/alerts'
import { I18nProvider } from '@lingui/react'
import { createStore } from '@tanstack/react-store'
import { renderToString } from 'react-dom/server'
import { afterEach, beforeAll, expect, it } from 'vite-plus/test'
import { alertMirror, initialAlertMirror } from '../../connections/service/alerts-mirror'
import { activateLocale, i18n } from '../../i18n/i18n'
import { PanelHostContext, type PanelHost } from '../kit/host'
import type { PanelContext } from '../kit/types'
import { AlertsBody } from './AlertsBody'

beforeAll(() => activateLocale('zh-CN'))
afterEach(() => alertMirror.store.setState(() => initialAlertMirror()))

it('价格提醒用交互表读服务镜像，保留联动、操作和未判定提示，断开隐藏旧行', () => {
  const book = applyAlertAction(
    decodeAlerts(null),
    { type: 'create', symbol: 'SIM1USDT-PERP.SIM', condition: 'above', price: 70000, repeat: 'once' },
    1000,
    () => 'price-1',
  ).book
  const host = {
    store: createStore({ prefs: { connections: [] }, workspace: { workspaces: [] } }),
  } as unknown as PanelHost
  const ctx = { settings: {}, instance: { group: null, symbol: null } } as unknown as PanelContext
  const render = () =>
    renderToString(
      <I18nProvider i18n={i18n}>
        <PanelHostContext.Provider value={host}>
          <AlertsBody ctx={ctx} />
        </PanelHostContext.Provider>
      </I18nProvider>,
    )
  alertMirror.store.setState(() => ({ ...initialAlertMirror(), book, link: 'online', unjudged: ['price-1'] }))
  const html = render()
  expect(html).toContain('role="grid"')
  expect(html).toContain('data-row="price-1"')
  expect(html).toContain('在联动的图上打开 SIM1USDT-PERP.SIM')
  expect(html).toContain('暂时没法判断')
  for (const operation of ['停止', '编辑', '删除']) expect(html).toContain(`${operation}：SIM1`)
  alertMirror.store.setState((state) => ({ ...state, link: 'offline' }))
  expect(render()).not.toContain('price-1')
})
