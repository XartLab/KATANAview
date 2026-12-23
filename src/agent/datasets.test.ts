// SPDX-License-Identifier: AGPL-3.0-only
import { CAPABILITY_IDS, type SourceInfo } from '@katanaview/market/wire/protocol'
import { CN_INDICES } from '@katanaview/market/wire/cn/market'
import { CN_NEWS } from '@katanaview/market/wire/cn/attention'
import {
  datasetSpecSchema,
  describeDataset,
  type DatasetDefinition,
  type DatasetSpec,
  type DatasetRow,
  type DatasetTable,
} from '@katanaview/market/wire/dataset'
import { createLedger, createMemoryPort } from '@katanaview/ledger'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import '../i18n/test-locale'
import { serviceSources } from '../connections/sources/service-sources'
import { WORKSPACE_STORAGE_KEY, emptyWorkspaceState, serializeWorkspaceState } from '../workspace/model'
import { createConsoleController } from '../workspace/store'
import { listDatasets, readDataset } from './datasets'
import { MAX_RESULT_CHARS, rowsThatFit } from './result-limit'

afterEach(() => {
  serviceSources.set([])
  vi.restoreAllMocks()
})

async function controller() {
  const ledger = createLedger({ open: () => Promise.resolve(createMemoryPort()) })
  await ledger.ready
  const data = new Map([[WORKSPACE_STORAGE_KEY, serializeWorkspaceState(emptyWorkspaceState())]])
  return createConsoleController(
    { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) },
    ledger,
  )
}

const describe0 = (definition: DatasetDefinition) =>
  describeDataset(definition, { refresh: { kind: 'once' }, origin: { provider: 'x', official: false, note: '' } })

function info(datasets: SourceInfo['datasets']): SourceInfo {
  const capabilities: SourceInfo['capabilities'] = {}
  for (const capability of CAPABILITY_IDS) capabilities[capability] = { ok: true }
  return {
    id: 'x',
    venues: ['XSHG'],
    name: 'x',
    scope: '',
    note: '',
    firstTime: 0,
    state: 'ready',
    capabilities,
    datasets,
  }
}

// 决策记录 0058：Agent 列数据集时看到形状与能画它的组件，提工具从里面挑。
describe('Agent 列数据集', () => {
  it('每个数据集带形状和能画它的组件', () => {
    serviceSources.set([info([describe0(CN_INDICES), describe0(CN_NEWS)])])
    const byId = Object.fromEntries(listDatasets().map((item) => [item.id, item]))
    expect(byId['cn.indices']).toMatchObject({ shape: 'table' })
    expect(byId['cn.indices'].views).toContain('Treemap')
    expect(byId['cn.news']).toMatchObject({
      shape: 'event',
      views: ['Table', 'Feed', 'Timeline', 'Calendar', 'CnEvents', 'KeyNews'],
    })
  })

  it('自定义扩展表（ext.*，#3034）不用另配就在清单里：带字段单位与来源；只有代码列、数值的算平台数据，有名称这类文字的算外部内容', () => {
    const ext = (id: string, fields: DatasetSpec['fields']) =>
      datasetSpecSchema.parse({
        id,
        name: '每日因子',
        params: {},
        fields,
        refresh: { kind: 'interval', seconds: 60 },
        origin: { provider: 'my-feed', official: false, note: '我的因子（按配置接，非官方）' },
      })
    const code = { name: 'symbol', label: '代码', type: 'text', role: 'key' } as const
    const score = { name: 'score', label: '综合分', type: 'number', role: 'value', unit: '分' } as const
    const name = { name: 'name', label: '名称', type: 'text', role: 'label' } as const
    serviceSources.set([info([ext('ext.myFeed.factors', [code, score]), ext('ext.myFeed.named', [code, name])])])
    const byId = Object.fromEntries(listDatasets().map((item) => [item.id, item]))
    expect(byId['ext.myFeed.factors']).toMatchObject({
      trust: 'platform',
      shape: 'table',
      fields: [code, score],
      origin: { provider: 'my-feed', official: false, note: '我的因子（按配置接，非官方）' },
    })
    expect(byId['ext.myFeed.named'].trust).toBe('external')
  })

  it('没写形状的（按配置接的源、运行器）当表格', () => {
    const { shape: _omitted, ...bare } = describe0(CN_INDICES)
    serviceSources.set([info([bare])])
    expect(listDatasets()[0]).toMatchObject({ shape: 'table' })
  })
})

/** 只提供表格的数据源（没有 K 线，不用在连接窗里开着就算能取）；query 换成固定的表。 */
function provide(table: Partial<DatasetTable> & { rows: DatasetRow[] }, spec = describe0(CN_INDICES)) {
  const capabilities: SourceInfo['capabilities'] = {}
  for (const capability of CAPABILITY_IDS)
    capabilities[capability] =
      capability === 'query' ? { ok: true } : { ok: false, reason: { code: 'source_unsupported', text: '-' } }
  serviceSources.set([{ ...info([spec]), capabilities }])
  const query = vi.fn(() =>
    Promise.resolve({
      dataset: spec.id,
      asOf: Date.UTC(2026, 10, 26, 7),
      availableAt: Date.UTC(2026, 10, 26, 7, 5),
      source: { provider: 'eastmoney', fallback: false as const },
      ...table,
    }),
  )
  vi.spyOn(serviceSources, 'query').mockReturnValue(query as never)
  return query
}

// 通用的数据集读（#2378）：每次返回带数据集编号、来源、数据时刻；行太多时在行与行之间截断并写明还有多少行；取不到回原因，不回空表。
// 「功能不在就会失败」：把 readDataset 里的 rowsThatFit 换成全收，截断那条立刻红；把 meta 里的 origin 去掉，出处那条红。
describe('Agent 读数据集：出处与截断', () => {
  it('带数据集编号、名字、来源、数据时刻和行数；列表里带来源说明', async () => {
    const query = provide({ rows: [{ code: '000001', name: '上证指数' }] })
    const read = await readDataset(await controller(), 'cn.indices', { date: '2026-11-26' })
    expect(read).toMatchObject({
      ok: true,
      trust: 'platform',
      dataset: 'cn.indices',
      name: 'A-share major indices',
      source: { provider: 'eastmoney', fallback: false },
      origin: { provider: 'x', official: false },
      asOf: Date.UTC(2026, 10, 26, 7),
      availableAt: Date.UTC(2026, 10, 26, 7, 5),
      rowCount: 1,
      totalRows: 1,
      rows: [{ code: '000001', name: '上证指数' }],
    })
    expect(read).not.toHaveProperty('truncated')
    expect(typeof (read as { zone: unknown }).zone).toBe('string')
    expect(query).toHaveBeenCalledWith('cn.indices', { date: '2026-11-26' }, expect.anything())
    expect(listDatasets()[0]).toMatchObject({ id: 'cn.indices', origin: { provider: 'x' } })
  })

  it('超长截断：只给放得下的前几行，写明后面还有多少行；整个结果仍是合法 JSON 且在预算内', async () => {
    const rows = Array.from({ length: 5000 }, (_, index) => ({
      code: String(index).padStart(6, '0'),
      name: 'x'.repeat(100),
    }))
    provide({ rows })
    const read = await readDataset(await controller(), 'cn.indices')
    if (!read.ok || read.trust !== 'platform') throw new Error('应该读到平台数据')
    expect(read.rows.length).toBeGreaterThan(0)
    expect(read.rows.length).toBeLessThan(5000)
    expect(read.rows[0]).toEqual(rows[0])
    expect(read.rowCount).toBe(read.rows.length)
    expect(read.totalRows).toBe(5000)
    expect(read.truncated?.omittedRows).toBe(5000 - read.rows.length)
    expect(read.truncated?.note).toContain(`${5000 - read.rows.length} rows are left out`)
    const text = JSON.stringify(read)
    expect(text.length).toBeLessThanOrEqual(MAX_RESULT_CHARS)
    expect(JSON.parse(text)).toMatchObject({ totalRows: 5000 })
  })

  it('外部内容也在行与行之间截断：整个结果序列化后的长度不超预算，结束分隔还在，写明少了几行', async () => {
    const spec = describe0({ ...CN_NEWS, id: 'cn.news' })
    // 行里带引号：拼成 content 字符串再序列化时每个引号都要转义，比行自己的 JSON 长（只按行字数算预算会超）。
    const rows = Array.from({ length: 4000 }, (_, index) => ({
      code: `00${index}`,
      title: `快讯 "${index}" 涨停 "${'x'.repeat(60)}"`,
      pct: 10.01,
    }))
    provide({ rows }, spec)
    const read = await readDataset(await controller(), 'cn.news')
    if (!read.ok || read.trust !== 'external') throw new Error('应该读到外部内容')
    // 前提：只按行字数估的话放得下的行数比最终放得下的多（没有这一步的核对，序列化后会超 MAX_RESULT_CHARS）。
    expect(rowsThatFit(rows)).toBeGreaterThan(read.rowCount)
    // 交出去的是整个结果的 JSON：量它，不是量 content。
    const text = JSON.stringify(read)
    expect(text.length).toBeLessThanOrEqual(MAX_RESULT_CHARS)
    // 没有被 builtin-tools 的兜底切掉：解出来的 content 以结束分隔收尾。
    const parsed = JSON.parse(text) as { content: string }
    expect(parsed.content).toMatch(/<<<KATANA 外部内容 \w+ 结束>>>$/)
    expect(read.truncated?.omittedRows).toBe(4000 - read.rowCount)
    expect(read.rowCount).toBeGreaterThan(0)
    expect(read.rowCount).toBeLessThan(4000)
    // 不跳着取：给的是前 rowCount 行，下一行没有。
    expect(parsed.content).toContain(`"code":"00${read.rowCount - 1}"`)
    expect(parsed.content).not.toContain(`"code":"00${read.rowCount}"`)
  })

  it('没有连接提供、取不到：回原因，不回空表冒充', async () => {
    expect(await readDataset(await controller(), 'cn.nothing')).toMatchObject({
      ok: false,
      message: expect.stringContaining('cn.nothing'),
    })
    const query = provide({ rows: [] })
    query.mockRejectedValueOnce(new Error('上游 502'))
    expect(await readDataset(await controller(), 'cn.indices')).toEqual({ ok: false, message: '上游 502' })
  })
})
