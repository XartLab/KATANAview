// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { datasetsGolden, goldenScope, goldenSnapshot } from '../test-support.ts'
import { createDatasetSourcesStore, createServiceTools, parseDatasetSources } from './service-tools.ts'

// 无人值守运行里服务直接执行的四个只读数据集工具（#3035，决策记录 0064）：
// 输出与页面版逐字相同（金样例，页面那边是 src/agent/datasets-golden.test.ts）；按页面同步的来源选择取数，没同步过按服务默认；
// 被拒了「读界面状态」的交回页面；同步的选择带版本号落盘。

const golden = datasetsGolden

const AGENT = 'fixture/fixture-1'
const textOf = async (tools: ReturnType<typeof createServiceTools>, tool: string, args: unknown[]) => {
  const plan = tools.plan(tool, AGENT)
  if (!plan) throw new Error(`${tool} 没有由服务执行`)
  return plan.run({ args })
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('服务版对金样例', () => {
  it('同一组数据源、表与（同步过来的）选择：每次调用交给模型的字跟页面版逐字相同', async () => {
    vi.spyOn(crypto, 'randomUUID').mockReturnValue(golden.uuid as never)
    const store = createDatasetSourcesStore()
    store.set(parseDatasetSources(goldenSnapshot())!, 1)
    const tools = createServiceTools(() => goldenScope(), store)
    for (const [index, call] of golden.calls.entries()) {
      const result = await textOf(tools, call.tool, call.args)
      expect(result.isError, call.tool).toBe(false)
      const expected = golden.expected[index]!
      if ('value' in expected) expect(result.text, call.tool).toBe(JSON.stringify(expected.value))
      else
        expect({ length: result.text.length, sha256: createHash('sha256').update(result.text).digest('hex') }).toEqual(
          expected,
        )
    }
  })
})

describe('来源选择', () => {
  const readIndices = async (tools: ReturnType<typeof createServiceTools>) =>
    JSON.parse((await textOf(tools, 'datasets_read', ['cn.indices'])).text) as { rows: { name: string }[] }

  it('同步了：按页面选的来源取（选的不是服务顺序里的第一个），依据写同步的时刻；换了选择再同步就按新的取', async () => {
    const store = createDatasetSourcesStore()
    const tools = createServiceTools(() => goldenScope(), store)
    store.set(goldenSnapshot(), 1_000)
    expect(tools.plan('datasets_read', AGENT)?.basis).toEqual({ kind: 'page', syncedAt: 1_000 })
    expect((await readIndices(tools)).rows[0]?.name).toBe('上证指数')
    store.set(goldenSnapshot({ choices: { 'cn.indices': 'service:mkt' } }), 2_000)
    expect(tools.plan('datasets_read', AGENT)?.basis).toEqual({ kind: 'page', syncedAt: 2_000 })
    expect((await readIndices(tools)).rows[0]?.name).toBe('上证指数（行情源）')
    // 选的来源页面那边没开着：取不到，不悄悄换成别的
    store.set(goldenSnapshot({ open: [], choices: { 'cn.indices': 'service:mkt' } }), 3_000)
    expect(JSON.parse((await textOf(tools, 'datasets_read', ['cn.indices'])).text)).toEqual({
      ok: false,
      message: '没有连接提供数据集 cn.indices',
    })
  })

  it('从没同步过：按服务默认（服务顺序里第一个能供数的源），依据写默认；可信度一律按外部内容', async () => {
    const tools = createServiceTools(() => goldenScope(), createDatasetSourcesStore())
    expect(tools.plan('datasets_read', AGENT)?.basis).toEqual({ kind: 'default' })
    const read = JSON.parse((await textOf(tools, 'datasets_read', ['cn.indices'])).text) as {
      trust: string
      content: string
    }
    expect(read.trust).toBe('external')
    expect(read.content).toContain('上证指数（行情源）')
  })

  it('只有四个只读数据集工具由服务执行；「读界面状态」被拒的自带助手交回页面；没有数据源（范围没了）也交回页面', () => {
    const store = createDatasetSourcesStore()
    store.set(goldenSnapshot({ denied: ['other/model'] }), 1)
    const tools = createServiceTools(() => goldenScope(), store)
    for (const name of ['datasets_list', 'datasets_read', 'datasets_lookup', 'datasets_health'])
      expect(tools.plan(name, AGENT), name).not.toBeNull()
    for (const name of ['watchlist', 'ledger_status', 'addPanel', 'execution_submit', 'datasets'])
      expect(tools.plan(name, AGENT), name).toBeNull()
    expect(tools.plan('datasets_read', 'other/model')).toBeNull()
    expect(createServiceTools(() => null, store).plan('datasets_read', AGENT)).toBeNull()
  })
})

describe('同步的选择', () => {
  it('形状不对整份不收', () => {
    const good = goldenSnapshot()
    expect(parseDatasetSources(good)).toEqual(good)
    expect(parseDatasetSources({ ...good, zone: '' })).toBeNull()
    expect(parseDatasetSources({ ...good, trust: { 'cn.indices': 'trusted' } })).toBeNull()
    expect(parseDatasetSources({ ...good, choices: { 'cn.indices': 'ashare' } })).toBeNull()
    expect(parseDatasetSources({ ...good, views: { donut: ['Pie'] } })).toBeNull()
    expect(parseDatasetSources({ ...good, open: 'service:mkt' })).toBeNull()
    expect(parseDatasetSources(null)).toBeNull()
  })

  it('带版本号落盘，重开服务读回来；版本不对的当没同步过', () => {
    const dir = mkdtempSync(join(tmpdir(), 'katana-dataset-sources-'))
    try {
      const path = join(dir, 'dataset-sources.json')
      createDatasetSourcesStore(path).set(goldenSnapshot(), 42)
      expect(JSON.parse(readFileSync(path, 'utf8'))).toMatchObject({ version: 1, synced: { syncedAt: 42 } })
      expect(createDatasetSourcesStore(path).get()).toEqual({ ...goldenSnapshot(), syncedAt: 42 })
      const other = join(dir, 'other.json')
      createDatasetSourcesStore(other).set(goldenSnapshot(), 1)
      const raw = JSON.parse(readFileSync(other, 'utf8')) as { version: number }
      raw.version = 0
      writeFileSync(other, JSON.stringify(raw))
      expect(createDatasetSourcesStore(other).get()).toBeNull()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
