// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { newConnection, openSourceIds, type Connection } from '../connect/connection'
import { describeConnection, type ConnectionContext } from '../connect/connection-state'
import { describeServiceStatus } from '../connect/connection-view'
import { summarizeConnections } from '../connect/connection-summary'
import { createCustomSourceStore, probeCustomSource } from './custom-source-state'
import type { CustomSourcesClient, CustomSourceSummary } from './custom-sources'

beforeAll(() => activateLocale('zh-CN'))

// 自定义 API 作为连接列表里的一行（#1658）：行情灯看试取结果，账户与能否下单是「不适用」，进药丸的汇总。

const SUMMARY: CustomSourceSummary = {
  id: 'mine',
  name: 'Mine',
  text: 'id: mine',
  datasets: ['cn.limitUp'],
  auth: 'none',
  tokenStored: false,
}
const custom = (patch: Partial<Connection> = {}): Connection => ({
  ...newConnection({ id: 'c1', provider: 'custom', name: 'Mine', fields: { source: 'mine' } }),
  on: true,
  ...patch,
})
const context = (patch: Partial<ConnectionContext> = {}): ConnectionContext => ({
  service: { status: 'connected', version: '1', latencyMs: 1 },
  link: { status: 'retrying', message: 'x' },
  info: null,
  custom: { summary: SUMMARY, probe: { kind: 'ok', at: 1, rows: 3 } },
  ...patch,
})

describe('自定义 API 连接的状态', () => {
  it('试取成功：行情灯绿，账户与能否下单是「不适用」；行情通道断了也不牵连它', () => {
    const channels = describeConnection(custom(), context())
    expect(channels.market).toMatchObject({ led: 'ok', text: '已连接' })
    expect(channels.account.text).toBe('不适用')
    expect(channels.trading.text).toBe('不适用')
  })

  it('灯随试取结果变：试取中是验证、失败是出错并带原因、缺 token 是未配置', () => {
    const probe = (value: NonNullable<ConnectionContext['custom']>['probe']) =>
      describeConnection(custom(), context({ custom: { summary: SUMMARY, probe: value } })).market
    expect(probe({ kind: 'testing' }).text).toBe('正在验证')
    expect(probe(undefined).text).toBe('正在验证')
    expect(probe({ kind: 'fail', message: '上游回了 500' })).toMatchObject({ led: 'danger', detail: '上游回了 500' })
    const needsToken = { ...SUMMARY, auth: 'bearer' as const }
    expect(
      describeConnection(custom(), context({ custom: { summary: needsToken, probe: undefined } })).market.text,
    ).toBe('未配置')
    expect(describeConnection(custom(), context({ custom: { summary: null, probe: undefined } })).market.text).toBe(
      '不可用',
    )
  })

  it('没连着就是未连接，不看试取结果', () => {
    const off = describeConnection(custom({ on: false }), context())
    expect(off.market.text).toBe('未连接')
    expect(off.account.text).toBe('不适用')
    expect(off.trading.text).toBe('不适用')
  })

  it('进药丸的汇总：数进连接数，出错算最差', () => {
    const connection = custom()
    const rows = (probe: NonNullable<ConnectionContext['custom']>['probe']) =>
      new Map([[connection.id, describeConnection(connection, context({ custom: { summary: SUMMARY, probe } }))]])
    const service = describeServiceStatus(
      { status: 'connected', version: '1', latencyMs: 1 },
      { status: 'up', version: '1' },
    )
    expect(summarizeConnections([connection], rows({ kind: 'ok', at: 1, rows: 1 }), service).label).toBe(
      '1 个连接 · 全部已连接',
    )
    expect(summarizeConnections([connection], rows({ kind: 'fail', message: 'x' }), service).label).toBe(
      '1 个连接 · 1 个出错',
    )
  })

  it('开着的数据源：连着才有它在服务里的那个源，断开就没有', () => {
    expect(openSourceIds([custom()])).toEqual(['service:mine'])
    expect(openSourceIds([custom({ on: false })])).toEqual([])
  })
})

describe('试取', () => {
  const clientWith = (preview: CustomSourcesClient['preview']): CustomSourcesClient =>
    ({ preview }) as unknown as CustomSourcesClient

  it('取配置里第一个数据集，成功记 ok；同一个源正在试取不重复发', async () => {
    const store = createCustomSourceStore()
    store.setSummaries([SUMMARY])
    let calls = 0
    const client = clientWith(async (input) => {
      calls++
      expect('dataset' in input && input.dataset).toBe('cn.limitUp')
      return { ok: true, value: { columns: [], rows: [], total: 7 } }
    })
    const first = probeCustomSource(client, SUMMARY, store, () => 5)
    const second = await probeCustomSource(client, SUMMARY, store, () => 5)
    expect(second.kind).toBe('testing')
    expect(await first).toEqual({ kind: 'ok', at: 5, rows: 7 })
    expect(calls).toBe(1)
    expect(store.probe('mine')?.kind).toBe('ok')
  })

  it('失败记原因；配置或 token 变了，旧结果作废', async () => {
    const store = createCustomSourceStore()
    store.setSummaries([SUMMARY])
    await probeCustomSource(
      clientWith(async () => ({ ok: false, error: 'source_error', message: '502' })),
      SUMMARY,
      store,
    )
    expect(store.probe('mine')).toEqual({ kind: 'fail', message: '502' })
    store.setSummaries([{ ...SUMMARY, tokenStored: true }])
    expect(store.probe('mine')).toBeUndefined()
  })

  it('只接记录型 schema 的源没有表格可试取：登记时的一致性检查过了就是连着，没过就是失败，不去打不存在的数据集', async () => {
    const store = createCustomSourceStore()
    let calls = 0
    const client = clientWith(async () => {
      calls++
      return { ok: false, error: 'other', message: 'should not be asked' }
    })
    const records: CustomSourceSummary = {
      ...SUMMARY,
      datasets: [],
      schemas: [{ schema: 'ohlcv-1m', history: true, file: null, poll: 5 }],
      admission: { ok: true, at: 9, schemas: [], failures: [], notes: [] },
    }
    expect(await probeCustomSource(client, records, store)).toEqual({ kind: 'ok', at: 9, rows: 0 })
    expect(
      await probeCustomSource(client, { ...records, admission: { ...records.admission!, ok: false } }, store),
    ).toMatchObject({ kind: 'fail' })
    expect(calls).toBe(0)
  })
})
