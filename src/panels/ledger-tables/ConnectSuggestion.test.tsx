// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { createStore } from '@tanstack/react-store'
import { renderToString } from 'react-dom/server'
import { beforeAll, beforeEach, expect, it } from 'vite-plus/test'
import { newConnection, type Connection } from '../../connections/connect/connection'
import { requestDetected, resetDetected, type Detected } from '../../connections/sources/detected'
import { activateLocale, i18n } from '../../i18n/i18n'
import { NoAccountsHint } from './LedgerFrame'
import { ConnectSuggestion } from '../kit/market/ConnectSuggestion'
import { PanelHostContext, type PanelHost } from '../kit/host'

// 空态里的就地建议（决策记录 0062）：探到了写「发现 … · 连接」，没探到指向表单，连着的不出。

beforeAll(() => activateLocale('zh-CN'))
beforeEach(() => resetDetected())

const endpoint = { url: 'http://127.0.0.1:9', token: 't' }
const detect = (found: Detected[]) =>
  requestDetected(
    endpoint,
    (async () => new Response(JSON.stringify({ detected: found }))) as unknown as typeof fetch,
    0,
  )

const host = (connections: Connection[] = []) =>
  ({
    store: createStore({ prefs: { connections } }),
    execution: { store: createStore({ connected: false, ledgerSynced: false }) },
  }) as unknown as PanelHost

const ctx = { openDialog: () => {} }
const render = (node: React.ReactNode, connections: Connection[] = []) =>
  renderToString(
    <I18nProvider i18n={i18n}>
      <PanelHostContext.Provider value={host(connections)}>{node}</PanelHostContext.Provider>
    </I18nProvider>,
  ).replaceAll('<!-- -->', '')

it('探到 QMT：台账空态里一行「发现 QMT 账户 880001 · 连接」', async () => {
  await detect([{ provider: 'qmt', summary: '880001', fields: { command: 'qmtcli' } }])
  const html = render(<NoAccountsHint ctx={ctx} />)
  expect(html).toContain('还没有账户')
  expect(html).toContain('发现 QMT 账户 880001')
  expect(html).toMatch(/<button[^>]*>连接<\/button>/)
})

it('探到 k-atana：「发现 k-atana 引擎 · 连接」，旁边有「为什么」（决策记录 0063：提议要可解释）', async () => {
  await detect([{ provider: 'engine', summary: '/code/k-atana', fields: { folder: '/code/k-atana' } }])
  const html = render(<ConnectSuggestion provider="engine" ctx={ctx} />)
  expect(html).toContain('发现 k-atana 引擎')
  expect(html).toContain('aria-label="为什么出现这一行"')
  expect(html).toMatch(/aria-label="不再提示"/)
})

it('没探到：一行「没发现 QMT · 去连接」', async () => {
  await detect([])
  expect(render(<ConnectSuggestion provider="qmt" ctx={ctx} />)).toMatch(/没发现 QMT.*去连接/)
})

it('已经连着、或没给 ctx 的台账面板：不出建议', async () => {
  await detect([{ provider: 'qmt', summary: '880001', fields: { command: 'qmtcli' } }])
  const on = { ...newConnection({ id: 'q1', provider: 'qmt' }), on: true }
  expect(render(<ConnectSuggestion provider="qmt" ctx={ctx} />, [on])).toBe('')
  expect(render(<NoAccountsHint />)).not.toContain('kc-suggest')
})
