// SPDX-License-Identifier: AGPL-3.0-only
import type { EngineSnapshot } from '@katanaview/market/wire/engine'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import { RELAX_RULES } from '../trading/ops.ts'
import {
  accountsFile,
  engineAccounts,
  engineCheckOrder,
  reducesOnly,
  tradedByEngine,
  withReleases,
} from './manual-check.ts'
import type { ManualOrder } from './manual-check.ts'
import { createEngineBridge } from './nautilus-bridge.ts'

const snapshot = (engine: object, instances: object[] = []) =>
  ({
    engine: { exec: 'okx-demo', venue: 'OKX', ...engine },
    instances,
    instruments: [{ instrumentId: 'BTC-USDT-SWAP.OKX', multiplier: '0.01' }],
  }) as unknown as EngineSnapshot
const okx = (uid: string, env = 'demo') => ({ id: `a-${uid}`, name: uid, external: { ref: `okx:${uid}:${env}` } })
const order: ManualOrder = {
  account: okx('u1'),
  instrument: 'BTCUSDT-PERP.OKX',
  side: 'sell',
  qty: '0.03',
  price: null,
  stopPrice: null,
  reduceOnly: true,
}

describe('手动单归不归引擎管', () => {
  it('快照带 uid 就按它认；没带时同环境的 OKX 账户都算', () => {
    expect(tradedByEngine(snapshot({ accountUid: 'u1' }), okx('u1'))).toBe(true)
    expect(tradedByEngine(snapshot({ accountUid: 'u1' }), okx('u2'))).toBe(false)
    expect(tradedByEngine(snapshot({}), okx('u2'))).toBe(true)
    expect(tradedByEngine(snapshot({}), okx('u2', 'live'))).toBe(false)
  })

  it('本机撮合和回放不碰交易所账户；实例点名的账户算', () => {
    expect(tradedByEngine(snapshot({ exec: 'sandbox' }), okx('u1'))).toBe(false)
    const paper = { id: 'p1', name: '模拟', external: null }
    expect(tradedByEngine(snapshot({}), paper)).toBe(false)
    expect(tradedByEngine(snapshot({}, [{ account: '模拟' }]), paper)).toBe(true)
  })
})

describe('换成引擎的写法', () => {
  it('品种换成引擎的 id，数量换成张，只减仓标记带上', () => {
    expect(engineCheckOrder(snapshot({}), order)).toEqual({
      instrument: 'BTC-USDT-SWAP.OKX',
      side: 'SELL',
      quantity: '3',
      price: null,
      trigger_price: null,
      reduce_only: false,
    })
  })

  it('引擎没装的品种换不了', () => {
    expect(engineCheckOrder(snapshot({}), { ...order, instrument: 'ETHUSDT-PERP.OKX' })).toBeNull()
  })
})

describe('只减仓与认账户的存盘', () => {
  it('带只减仓的单和 A 股卖单不问引擎；别的都问', () => {
    expect(reducesOnly(order)).toBe(true)
    expect(reducesOnly({ ...order, reduceOnly: false })).toBe(false)
    expect(reducesOnly({ ...order, reduceOnly: false, instrument: '600000.XSHG' })).toBe(true)
    expect(reducesOnly({ ...order, reduceOnly: false, instrument: '600000.XSHG', side: 'buy' })).toBe(false)
  })

  it('存下来的几项够认账户；没存过、读坏了当没连上过；清掉后读回 null', () => {
    const dir = mkdtempSync(join(tmpdir(), 'engine-accounts-'))
    const file = accountsFile(join(dir, 'engine-accounts.json'))
    expect(file.load()).toBeNull()
    file.save(engineAccounts(snapshot({ accountUid: 'u1' })))
    expect(tradedByEngine(file.load()!, okx('u1'))).toBe(true)
    expect(tradedByEngine(file.load()!, okx('u2'))).toBe(false)
    file.save(null)
    expect(file.load()).toBeNull()
    writeFileSync(join(dir, 'engine-accounts.json'), '{broken')
    expect(file.load()).toBeNull()
    rmSync(dir, { recursive: true, force: true })
  })
})

describe('服务重启、引擎连不上', () => {
  it('存过的引擎账户加仓拒、只减仓放；别的账户和从没连过引擎的照旧放', async () => {
    let saved: ReturnType<typeof engineAccounts> | null = engineAccounts(snapshot({ accountUid: 'u1' }))
    const bridge = createEngineBridge({
      url: 'ws://127.0.0.1:1',
      relax: RELAX_RULES,
      accounts: { load: () => saved, save: (next) => void (saved = next) },
    })
    const add = { ...order, reduceOnly: false }
    expect(await bridge.checkOrder(add)).toMatchObject({ ok: false })
    expect(await bridge.checkOrder(order)).toEqual({ ok: true })
    expect(await bridge.checkOrder({ ...add, account: okx('u2') })).toEqual({ ok: true })
    bridge.forgetAccounts()
    expect(await bridge.checkOrder(add)).toEqual({ ok: true })
    expect(saved).toBeNull()
    bridge.close()
  })
})

describe('人解除「归引擎管」', () => {
  it('解除后加仓放行、别的账户照拒，重启还记得；引擎又在管就作废', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'engine-release-'))
    const file = accountsFile(join(dir, 'engine-accounts.json'))
    // 没带 account_uid：同环境的 OKX 账户都归它管
    file.save(engineAccounts(snapshot({})))
    const start = () => createEngineBridge({ url: 'ws://127.0.0.1:1', relax: RELAX_RULES, accounts: file })
    const add = { ...order, reduceOnly: false }
    const other = { ...add, account: { ...okx('u2'), id: 'other' } }
    const first = start()
    expect(await first.checkOrder(add)).toMatchObject({ ok: false, releasable: true })
    expect(first.releaseAccount(add.account)).toBe(true)
    expect(await first.checkOrder(add)).toEqual({ ok: true })
    expect(await first.checkOrder(other)).toMatchObject({ ok: false })
    first.close()
    const second = start()
    expect(await second.checkOrder(add)).toEqual({ ok: true })
    expect(await second.checkOrder(other)).toMatchObject({ ok: false })
    second.close()
    const saved = file.load()!
    // 新快照里管的是别的子账户：解除留着；又管到它：作废
    expect(withReleases(engineAccounts(snapshot({ accountUid: 'zz' })), saved).released).toHaveLength(1)
    expect(withReleases(engineAccounts(snapshot({})), saved).released).toBeUndefined()
    rmSync(dir, { recursive: true, force: true })
  })
})
