// SPDX-License-Identifier: AGPL-3.0-only
import { applyAlertAction, decodeAlerts } from '@katanaview/alerts'
import { I18nProvider } from '@lingui/react'
import { renderToString } from 'react-dom/server'
import { afterEach, beforeAll, describe, expect, it } from 'vite-plus/test'
import { alertMirror, initialAlertMirror } from '../../connections/service/alerts-mirror'
import type { MonitorView } from '../../connections/service/monitor'
import { activateLocale, i18n } from '../../i18n/i18n'
import { PanelHostContext, type PanelHost } from '../kit/host'
import { AlertRouting } from './AlertRouting'

beforeAll(async () => {
  await activateLocale('zh-CN')
})
afterEach(() => alertMirror.store.setState(() => initialAlertMirror()))

const view = {
  at: 1_000,
  engine: null,
  components: [],
  instances: [],
  events: [],
  alerts: { rules: [], silences: [], destinations: [], deliveries: [] },
} as unknown as MonitorView

const book = applyAlertAction(
  decodeAlerts(null),
  { type: 'create', symbol: 'BTCUSDT.OKX', condition: 'above', price: 70_000, repeat: 'once' },
  1_000,
  () => 'a1',
).book

const render = (onNewAlert?: () => void) =>
  renderToString(
    <I18nProvider i18n={i18n}>
      <PanelHostContext.Provider value={{} as PanelHost}>
        <AlertRouting view={view} refresh={() => {}} onNewAlert={onNewAlert} />
      </PanelHostContext.Provider>
    </I18nProvider>,
  )

describe('告警规则里的价格提醒（#732）', () => {
  it('在线：读镜像里的列表，建提醒只有「新建提醒…」一个入口，没有页面里的迷你表单', () => {
    alertMirror.store.setState(() => ({ ...initialAlertMirror(), book, link: 'online' }))
    const html = render(() => {})
    expect(html).toContain('BTCUSDT.OKX')
    expect(html).toContain('新建提醒…')
    expect(html).not.toContain('设提醒')
  })

  it('连不上本机服务：写「连不上」，不拿最后一次读到的旧列表冒充现在的', () => {
    alertMirror.store.setState(() => ({ ...initialAlertMirror(), book, link: 'offline' }))
    const html = render(() => {})
    expect(html).toContain('告警由本机服务判断，现在连不上')
    expect(html).not.toContain('BTCUSDT.OKX')
  })

  it('还没读到过：写正在读取，不当成「没有提醒」', () => {
    const html = render()
    expect(html).toContain('正在读取提醒…')
    expect(html).not.toContain('还没有价格提醒')
  })

  it('没给打开窗口的办法就不摆「新建提醒…」', () => {
    alertMirror.store.setState(() => ({ ...initialAlertMirror(), book, link: 'online' }))
    expect(render()).not.toContain('新建提醒…')
  })
})
