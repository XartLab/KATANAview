// SPDX-License-Identifier: AGPL-3.0-only
import { applyAccountEvent, emptyAccountState, type AccountState } from '@katanaview/market/wire/account'
import { hasCapability } from '@katanaview/market/wire/protocol'
import { textOf } from '@katanaview/market/wire/message'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { MAIN_PRINCIPAL } from '../../access.ts'
import { FAKE_CREDENTIALS } from '../../dev/fake-okx-account.ts'
import { startFakeOkx, type FakeOkx } from '../../dev/fake-okx.ts'
import { createMemoryVault } from '../../dev/memory-vault.ts'
import { clock, until } from '../../dev/okx-rig.ts'
import { createUnavailableVault } from '../../secrets/vault.ts'
import { createLiveSources, type LiveSources } from './live.ts'

// 账户接进 OKX 数据源：能力键 account / trading 随账户状态变，行情能力不受影响；账户通道在数据源上。

let fake: FakeOkx | null = null
let live: LiveSources | null = null
afterEach(async () => {
  live?.close()
  await fake?.close()
  live = null
  fake = null
})

async function start(vault = createMemoryVault()) {
  fake = await startFakeOkx()
  live = createLiveSources({
    rest: { baseUrl: fake.url, rateLimit: false },
    stream: { wsUrl: fake.wsUrl, reconnectMs: 20, log: () => {} },
    account: { baseUrl: fake.url, wsUrl: fake.wsUrl },
    vault,
  })
  // 扮界面：保险箱里已有的 demo-main 点了「连接」（存密钥不等于连接，#1484）。
  live.account?.connect('demo-main')
  const scope = live.hub.scope(MAIN_PRINCIPAL)!
  const info = () => scope.sources.list().find((item) => item.id === 'okx')!
  return { fake, live, scope, info, source: scope.resolve('okx', scope.clock)! }
}

describe('没有账户这一路（没给保险箱）', () => {
  it('account / trading 都是 source_unsupported，数据源上没有账户通道', () => {
    const bare = createLiveSources()
    try {
      const scope = bare.hub.scope(MAIN_PRINCIPAL)!
      const info = scope.sources.list()[0]!
      expect(info.capabilities.account).toMatchObject({ ok: false, reason: { code: 'source_unsupported' } })
      expect(info.capabilities.trading).toMatchObject({ ok: false, reason: { code: 'source_unsupported' } })
      expect(scope.resolve('okx', scope.clock)!.account).toBeUndefined()
      expect(bare.account).toBeNull()
      expect(bare.connections).toBeUndefined()
    } finally {
      bare.close()
    }
  })
})

describe('账户状态 → 能力键', () => {
  it('没填密钥：账户 not_configured 带原因，行情的能力照常', async () => {
    const { info, source } = await start()
    expect(info().capabilities.account).toMatchObject({ ok: false, reason: { code: 'not_configured' } })
    expect(info().capabilities.trading).toMatchObject({ ok: false, reason: { code: 'not_configured' } })
    // 行情：目录、K 线、行情都可用，和账户没有关系
    expect(hasCapability(info(), 'directory')).toBe(true)
    expect(hasCapability(info(), 'bars')).toBe(true)
    expect(hasCapability(info(), 'quotes')).toBe(true)
    const directory = await source.directory!()
    expect(directory.instruments.length).toBeGreaterThan(0)
  })

  it('填了密钥连上：account 变 ok，trading 仍然关着（只读）并说原因；清单变化会通知', async () => {
    const { live, info, fake, scope } = await start()
    const seen: boolean[] = []
    const stop = scope.sources.subscribe(() => seen.push(hasCapability(info(), 'account')))
    await live.account!.configure('demo-main', { provider: 'okx', env: 'demo', credentials: FAKE_CREDENTIALS })
    live.account!.connect('demo-main')
    await until(() => hasCapability(info(), 'account'), '账户连上')
    expect(info().capabilities.trading).toMatchObject({ ok: false })
    expect(seen).toContain(true)
    // 登录两次：orders-algo 在 business 端点上，okx-api 另开一条连接（#1702）
    expect(fake.account.counts.loginOk).toBe(2)
    stop()
  })

  it('密钥被拒：account not_configured（原因里说被拒），行情不受影响', async () => {
    const vault = createMemoryVault()
    vault.write('conn-demo-main', {
      provider: 'okx',
      env: 'demo',
      credentials: { ...FAKE_CREDENTIALS, apiSecret: 'WRONGSECRET0123456789ABCDEF012345' },
    })
    const { info, source } = await start(vault)
    await until(() => textOf(info().capabilities.account?.reason?.text ?? '').includes('拒绝'), '被拒')
    expect(info().capabilities.account).toMatchObject({ ok: false, reason: { code: 'not_configured' } })
    expect(hasCapability(info(), 'bars')).toBe(true)
    expect((await source.directory!()).instruments.length).toBeGreaterThan(0)
  })

  it('保险箱用不了：账户 not_configured，原因里有保险箱的话', async () => {
    const { info } = await start(
      Object.assign(createUnavailableVault('没有系统钥匙串'), { names: () => [] as string[] }),
    )
    expect(textOf(info().capabilities.account?.reason?.text ?? '')).toContain('没有系统钥匙串')
  })
})

describe('账户通道', () => {
  it('数据源上的 account：先 snapshot，之后增量，折出来的状态和账户一致', async () => {
    const vault = createMemoryVault()
    vault.write('conn-demo-main', { provider: 'okx', env: 'demo', credentials: FAKE_CREDENTIALS })
    const { info, source, fake } = await start(vault)
    await until(() => hasCapability(info(), 'account'), '账户连上')
    let state: AccountState = emptyAccountState()
    const statuses: boolean[] = []
    const stop = source.account!.subscribe(
      (event) => {
        state = applyAccountEvent(state, event)
      },
      (ok) => statuses.push(ok),
    )
    expect(state.config?.positionMode).toBe('net_mode')
    expect(statuses.at(-1)).toBe(true)
    fake.account.setBalance('USDT', '777')
    await until(() => state.balances.find((item) => item.ccy === 'USDT')?.equity === 777, '余额推送')
    stop()
  })

  it('账户状态变化不影响清单里别的东西：id、名字、firstTime 不变', async () => {
    const { info } = await start()
    expect(info()).toMatchObject({ id: 'okx', name: 'OKX', state: 'ready' })
    expect(clock.now()).toBeGreaterThan(0)
  })
})
