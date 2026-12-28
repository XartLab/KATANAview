// SPDX-License-Identifier: AGPL-3.0-only
import { applyAlertAction, decodeAlerts } from '@katanaview/alerts'
import { I18nProvider } from '@lingui/react'
import { createStore } from '@tanstack/react-store'
import { renderToString } from 'react-dom/server'
import { afterEach, beforeAll, expect, it } from 'vite-plus/test'
import { alertMirror, initialAlertMirror } from '../../connections/service/alerts-mirror'
import { lotsAbsent } from '../../connections/service/lots-absent'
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
  expect(html).toContain('看图 SIM1USDT-PERP.SIM')
  expect(html).toContain('没在监控')
  for (const operation of ['停止', '编辑', '删除']) expect(html).toContain(`${operation}：SIM1`)
  alertMirror.store.setState((state) => ({ ...state, link: 'offline' }))
  expect(render()).not.toContain('price-1')
})

it('持仓提醒：台账里没有这笔买入照常生效并说明；行情停了写停在几点', () => {
  const tag = { account: 'a', trade: 't', role: 'stop', cost: 10, day: '2026-09-28' } as const
  const book = applyAlertAction(
    decodeAlerts(null),
    {
      type: 'create',
      symbol: '600519.XSHG',
      condition: 'atMost',
      price: 9.5,
      repeat: 'once',
      lot: { ...tag, setting: { targetPct: 0, stopPct: 5, due: null, leadDays: 1 } },
    },
    1000,
    () => 'lot-1',
  ).book
  const host = {
    store: createStore({ prefs: { connections: [] }, workspace: { workspaces: [] } }),
  } as unknown as PanelHost
  const ctx = { settings: {}, instance: { group: null, symbol: null } } as unknown as PanelContext
  lotsAbsent.setState(() => ({ keys: new Set(['a\nt']) }))
  alertMirror.store.setState(() => ({
    ...initialAlertMirror(),
    book,
    link: 'online',
    unjudged: ['lot-1'],
    faults: { 'lot-1': { code: 'stalled', since: Date.now() } },
  }))
  const html = renderToString(
    <I18nProvider i18n={i18n}>
      <PanelHostContext.Provider value={host}>
        <AlertsBody ctx={ctx} />
      </PanelHostContext.Provider>
    </I18nProvider>,
  )
  lotsAbsent.setState(() => ({ keys: new Set<string>() }))
  expect(html).toContain('这本台账里没有这笔买入，提醒照常在盯；不要了就删掉')
  expect(html).toMatch(/行情停在 \d\d:\d\d，现在没在盯/)
})
