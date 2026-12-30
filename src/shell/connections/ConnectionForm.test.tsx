// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import type { Account } from '@katanaview/ledger'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, expect, it } from 'vite-plus/test'
import { bitKeys, newConnection } from '../../connections/connect/connection'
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
        rows={[]}
        onDone={() => {}}
      />
    </I18nProvider>,
  )

it('OKX 绑定：三个密钥框、粘贴自动填、只说一句 Key 存在哪；改设置时密钥先收着', () => {
  const adding = form({ kind: 'add', provider: 'okx' })
  expect(adding.match(/type="password"/g)).toHaveLength(3)
  expect(adding).toContain('粘贴自动填')
  expect(adding).toContain('Key 只存在这台电脑')
  expect(adding).toContain('这是模拟账户的 Key')
  expect(adding).not.toContain('提现')
  const keyed = form({ kind: 'edit', connection: newConnection({ id: 'c1', provider: 'okx' }) })
  expect(keyed).not.toContain('type="password"')
  expect(keyed).toContain('更换密钥')
})

it('在这台电脑上找到的 QMT：命令已经填好，还是要人自己说登录的是不是模拟账户', () => {
  const found = form({ kind: 'add', provider: 'qmt', prefill: { command: 'C:/tools/qmtcli.exe' } })
  expect(found).toContain('value="C:/tools/qmtcli.exe"')
  expect(found).toContain('登录的是模拟账户')
})

it('BIT 添加默认显示证券三项密钥及明文跟踪列表，编辑 UTA 密钥先收着、只有两项', () => {
  const adding = form({ kind: 'add', provider: 'bit' })
  expect(adding).toContain('App Key')
  expect(adding).toContain('App Secret')
  expect(adding).toContain('Access Token')
  expect(adding.match(/type="password"/g)).toHaveLength(3)
  expect(adding).toContain('AAPL.US,MSFT.US')
  expect(adding).toContain('不可下单')
  const connection = newConnection({ id: 'c1', provider: 'bit', fields: { bitApi: 'uta', symbols: 'MSFT.US' } })
  const editing = form({ kind: 'edit', connection })
  expect(editing).toContain('更换密钥')
  expect(editing).not.toContain('type="password"')
  expect(bitKeys('uta').map((field) => field.label())).toEqual(['Access Key', 'Secret Key'])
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
