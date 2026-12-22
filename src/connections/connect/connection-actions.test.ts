// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { applyConnectionAction, newConnectionId } from './connection-actions'
import { newConnection, type Connection } from './connection'

const okx = newConnection({ id: 'c1', provider: 'okx', env: 'demo', name: 'OKX 模拟盘' })
const open = { ...newConnection({ id: 'pub', provider: 'binance' }), on: true }
const live: Connection = { ...okx, id: 'live1', env: 'live', autoConnect: true }

describe('连接列表的动作', () => {
  it('添加：存好的行默认是断开的，名字去掉首尾空格', () => {
    const result = applyConnectionAction([open], { type: 'add', connection: { ...okx, name: '  我的 OKX ', on: true } })
    expect(result).toMatchObject({ ok: true })
    if (!result.ok) return
    expect(result.connections.map((item) => item.id)).toEqual(['pub', 'c1'])
    expect(result.connections[1]).toMatchObject({ name: '我的 OKX', on: false, manual: false })
  })

  it('添加：id 重复、名字空都不收', () => {
    expect(applyConnectionAction([okx], { type: 'add', connection: okx })).toMatchObject({ ok: false })
    expect(applyConnectionAction([], { type: 'add', connection: { ...okx, name: '  ' } })).toMatchObject({ ok: false })
  })

  it('连接 / 断开：断开记为手动，再连清掉手动', () => {
    const off = applyConnectionAction([okx], { type: 'setOn', id: 'c1', on: true })
    expect(off).toMatchObject({ ok: true, connections: [{ on: true, manual: false }] })
    if (!off.ok) return
    const down = applyConnectionAction(off.connections, { type: 'setOn', id: 'c1', on: false })
    expect(down).toMatchObject({ ok: true, connections: [{ on: false, manual: true }] })
  })

  it('实盘连接能连、能勾自动连', () => {
    const result = applyConnectionAction([live], { type: 'setOn', id: 'live1', on: true })
    expect(result).toMatchObject({ ok: true, connections: [{ on: true }] })
    const added = applyConnectionAction([], { type: 'add', connection: live })
    expect(added).toMatchObject({ ok: true, connections: [{ autoConnect: true }] })
    const updated = applyConnectionAction([live], { type: 'update', id: 'live1', patch: { autoConnect: false } })
    expect(updated).toMatchObject({ ok: true, connections: [{ autoConnect: false }] })
  })

  it('设置：改名字和自动连接；没有这个连接就说没有', () => {
    expect(
      applyConnectionAction([okx], { type: 'update', id: 'c1', patch: { name: '主力', autoConnect: false } }),
    ).toMatchObject({
      ok: true,
      connections: [{ name: '主力', autoConnect: false }],
    })
    expect(applyConnectionAction([okx], { type: 'update', id: 'zzz', patch: {} })).toMatchObject({ ok: false })
  })

  it('删除', () => {
    expect(applyConnectionAction([okx, open], { type: 'remove', id: 'c1' })).toMatchObject({
      ok: true,
      connections: [{ id: 'pub' }],
    })
    expect(applyConnectionAction([open], { type: 'remove', id: 'c1' })).toMatchObject({ ok: false })
  })

  it('新 id 符合连接 id 的规则', () => {
    expect(newConnectionId((bytes) => bytes.fill(171))).toBe('cababababab')
    expect(newConnectionId()).toMatch(/^c[0-9a-f]{10}$/)
  })
})

it('BIT 编辑只存接口和跟踪列表，混入其他键也不写入连接元数据', () => {
  const original = newConnection({ id: 'bit1', provider: 'bit' })
  const bit = {
    bitApi: 'uta' as const,
    symbols: 'MSFT.US',
    apiKey: 'forbidden',
    apiSecret: 'forbidden',
    passphrase: 'forbidden',
  }
  const result = applyConnectionAction([original], { type: 'update', id: original.id, patch: { bit } })
  if (!result.ok) throw new Error(result.message)
  expect(result.connections[0]?.fields).toEqual({ bitApi: 'uta', symbols: 'MSFT.US' })
  expect(JSON.stringify(result)).not.toContain('forbidden')
})
