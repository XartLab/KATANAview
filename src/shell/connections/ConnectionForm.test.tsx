// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import type { Account } from '@katanaview/ledger'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, expect, it } from 'vite-plus/test'
import { newConnection, newPublicConnection } from '../../connections/connect/connection'
import { activateLocale, i18n } from '../../i18n/i18n'
import { createConsoleController } from '../../workspace/store'
import { ConnectionForm, type FormMode } from './ConnectionForm'

beforeAll(() => activateLocale('zh-CN'))

const controller = () => createConsoleController({ getItem: () => null, setItem: () => {} })
const form = (mode: FormMode) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <ConnectionForm
        mode={mode}
        providers={[]}
        controller={controller()}
        vault={{ state: 'ready' }}
        onCancel={() => {}}
        onDone={() => {}}
        onAddAccount={() => {}}
      />
    </I18nProvider>,
  )

it('OKX 公开行情的设置不给填密钥，引到新建带密钥的连接；带密钥的 OKX 照常能换密钥', () => {
  const open = form({ kind: 'edit', connection: newPublicConnection('okx')! })
  expect(open).not.toContain('type="password"')
  expect(open).toContain('新建带密钥的连接')
  expect(open).toContain('公开')
  const keyed = form({ kind: 'edit', connection: newConnection({ id: 'c1', provider: 'okx' }) })
  expect(keyed.match(/type="password"/g)).toHaveLength(3)
  expect(keyed).not.toContain('新建带密钥的连接')
})

it('BIT 添加默认显示证券三项密钥及明文跟踪列表，编辑 UTA 只显示两项密钥', () => {
  const adding = form({ kind: 'add', provider: 'bit' })
  expect(adding).toContain('BIT 美股')
  expect(adding).toContain('App Key')
  expect(adding).toContain('App Secret')
  expect(adding).toContain('Access Token')
  expect(adding.match(/type="password"/g)).toHaveLength(3)
  expect(adding).toContain('AAPL.US,MSFT.US')
  expect(adding).toContain('不可下单')
  const connection = newConnection({ id: 'c1', provider: 'bit', fields: { bitApi: 'uta', symbols: 'MSFT.US' } })
  const editing = form({ kind: 'edit', connection })
  expect(editing).toContain('Access Key')
  expect(editing).toContain('Secret Key')
  expect(editing.match(/type="password"/g)).toHaveLength(2)
  expect(editing).not.toContain('Access Token')
  expect(editing).toContain('value="MSFT.US"')
  expect(editing).toContain('Alpaca')
})

it('即便实盘场所可用，正在同步的 BIT 账户也不能借用它下单或改单', () => {
  const { execution } = controller()
  execution.store.setState((state) => ({
    ...state,
    venues: [{ id: 'okx', source: 'live', amend: true, tifs: ['GTC', 'IOC'], state: 'ready' }],
  }))
  const bit: Account = {
    id: 'bit',
    name: 'BIT',
    source: 'live',
    currency: 'USD',
    positionMode: 'netting',
    costMethod: 'average',
    external: { provider: 'bit', ref: 'bit:uid:live' },
    venue: { link: 'connected', linkAt: 1, baselined: true, hedge: false, mismatch: [] },
    archivedAt: null,
    createdAt: 1,
    deletedAt: null,
    rev: 1,
  }
  const okx = { ...bit, id: 'okx', external: { provider: 'okx', ref: 'okx:uid:live' } }
  expect(execution.tradable(okx)).toBe(true)
  expect(execution.canAmend(okx)).toBe(true)
  expect(execution.tradable(bit)).toBe(false)
  expect(execution.canAmend(bit)).toBe(false)
})
