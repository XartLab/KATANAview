// SPDX-License-Identifier: AGPL-3.0-only
import { CAPABILITY_IDS, type SourceInfo } from '@katanaview/market/wire/protocol'
import { CN_BOARDS } from '@katanaview/market/wire/cn/boards'
import { CN_ADJUST_FACTORS } from '@katanaview/market/wire/cn/market'
import { CN_NEWS } from '@katanaview/market/wire/cn/attention'
import { CN_DRAGON_TIGER_SEATS } from '@katanaview/market/wire/cn/dragon-tiger'
import { CN_CHANGES } from '@katanaview/market/wire/cn/changes'
import { CN_INTRADAY } from '@katanaview/market/wire/cn/intraday'
import { CN_LIMIT_UP } from '@katanaview/market/wire/cn/pools'
import { CN_SENTIMENT } from '@katanaview/market/wire/cn/derived'
import {
  datasetSpecSchema,
  describeDataset,
  type DatasetDefinition,
  type DatasetRow,
  type DatasetSpec,
} from '@katanaview/market/wire/dataset'
import { createLedger, createMemoryPort } from '@katanaview/ledger'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import '../i18n/test-locale'
import { serviceSources } from '../connections/sources/service-sources'
import { WORKSPACE_STORAGE_KEY, emptyWorkspaceState, serializeWorkspaceState } from '../workspace/model'
import { createConsoleController } from '../workspace/store'
import { LOOKUP_ROWS_PER_TABLE, datasetHealth, lookupSymbol } from './dataset-lookup'
import { MAX_RESULT_CHARS } from './result-limit'

// 按品种查遍数据集与数据集的健康（#2773，TSP H02 / H07）。
// 「功能不在就会失败」：把 cellHas 里的 cnRefOf 换成原样相等，表里写法不同的（北交所、类别列）两条红；把 capRows 换成全收，截断那条红；
// 把 cnTradingDaysBehind 换成按日历天数，健康那条（周五的数在周一早上算 0）红。

afterEach(() => {
  serviceSources.set([])
  vi.restoreAllMocks()
  vi.useRealTimers()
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

const spec = (definition: DatasetDefinition) =>
  describeDataset(definition, {
    refresh: { kind: 'interval', seconds: 60 },
    origin: { provider: 'eastmoney', official: false, note: '' },
  })

/** 周五 2026-11-27 收盘的数。 */
const FRIDAY_CLOSE = Date.parse('2026-11-27T15:00:00+08:00')

/** 只提供表格的数据源，按数据集编号给表；tables 里没有的编号取数出错。 */
function provide(
  tables: Record<string, DatasetRow[] | Error>,
  definitions: DatasetDefinition[],
  /** 不是标准定义的（按配置接的自定义扩展表，#3034）：直接给能力声明里的那一项。 */
  specs: DatasetSpec[] = [],
) {
  const capabilities: SourceInfo['capabilities'] = {}
  for (const capability of CAPABILITY_IDS)
    capabilities[capability] =
      capability === 'query' ? { ok: true } : { ok: false, reason: { code: 'source_unsupported', text: '-' } }
  serviceSources.set([
    {
      id: 'ashare',
      venues: ['XSHG', 'XSHE', 'BJSE'],
      name: 'A 股',
      scope: '',
      note: '',
      firstTime: 0,
      state: 'ready',
      capabilities,
      datasets: [...definitions.map(spec), ...specs],
    },
  ])
  const query = vi.fn((id: string) => {
    const rows = tables[id]
    if (rows === undefined || rows instanceof Error) return Promise.reject(rows ?? new Error(`no table ${id}`))
    return Promise.resolve({
      dataset: id,
      asOf: FRIDAY_CLOSE,
      availableAt: FRIDAY_CLOSE + 300_000,
      source: { provider: 'eastmoney', fallback: false as const },
      rows,
    })
  })
  vi.spyOn(serviceSources, 'query').mockReturnValue(query as never)
  return query
}

const pool = (symbol: string, name: string) => ({ symbol, name, streak: 2, industry: '白酒' })

/** 按配置接的自定义扩展表（#3034）在能力声明里的样子：编号 ext.<连接>.<表名>，可以不写形状（当 table）。 */
const extSpec = (id: string, fields: DatasetSpec['fields']): DatasetSpec =>
  datasetSpecSchema.parse({
    id,
    name: '每日因子',
    params: { type: 'object', properties: { date: { type: 'string' }, symbol: { type: 'string' } } },
    fields,
    refresh: { kind: 'interval', seconds: 60 },
    origin: { provider: 'my-feed', official: false, note: '我的因子（按配置接，非官方）' },
  })
const CODE = { name: 'symbol', label: '代码', type: 'text', role: 'key' } as const
const SCORE = { name: 'score', label: '综合分', type: 'number', role: 'value', unit: '分' } as const

describe('datasets.lookup 扫自定义扩展表（#3034）', () => {
  it('有代码列、没有别的文本列的扩展表：不用另配，按品种扫得到，来源是那个连接', async () => {
    provide(
      {
        'ext.myFeed.factors': [
          { symbol: '600519.XSHG', score: 91 },
          { symbol: '920992.BJSE', score: 60 },
        ],
      },
      [],
      [extSpec('ext.myFeed.factors', [CODE, SCORE])],
    )
    const result = await lookupSymbol(await controller(), '920992')
    expect(result).toMatchObject({
      ok: true,
      symbol: '920992.BJSE',
      skipped: [],
      tables: [
        {
          dataset: 'ext.myFeed.factors',
          origin: { provider: 'my-feed', official: false },
          rows: [{ symbol: '920992.BJSE', score: 60 }],
        },
      ],
    })
  })

  it('扩展表带名称这类上游写的文字：按外部内容算，不扫、写明原因（要读走 datasets_read）', async () => {
    const named = extSpec('ext.myFeed.named', [CODE, { name: 'name', label: '名称', type: 'text', role: 'label' }])
    provide({ 'ext.myFeed.named': [{ symbol: '600519.XSHG', name: '贵州茅台' }] }, [], [named])
    const result = await lookupSymbol(await controller(), '600519')
    expect(result).toMatchObject({ ok: true, tables: [], skipped: [{ dataset: 'ext.myFeed.named', why: 'external' }] })
  })
})

describe('datasets.lookup：按品种查遍数据集', () => {
  it.each(['600519', 'sh600519', 'SH600519', '600519.SH', '600519.XSHG'])(
    '%s 都认成 600519.XSHG，查到涨停池那一行，带数据集编号、来源、数据时刻',
    async (input) => {
      provide({ 'cn.limitUp': [pool('600519.XSHG', '贵州茅台'), pool('000001.XSHE', '平安银行')] }, [CN_LIMIT_UP])
      const result = await lookupSymbol(await controller(), input)
      expect(result).toMatchObject({
        ok: true,
        symbol: '600519.XSHG',
        input,
        scanned: 1,
        skipped: [],
        tables: [
          {
            dataset: 'cn.limitUp',
            source: { provider: 'eastmoney' },
            origin: { provider: 'eastmoney' },
            asOf: FRIDAY_CLOSE,
            rowCount: 1,
            totalRows: 1,
            rows: [{ symbol: '600519.XSHG', name: '贵州茅台' }],
          },
        ],
      })
    },
  )

  it('北交所旧代码与 920 段、深市 0/3 开头：表里写法不同也认得', async () => {
    provide(
      {
        'cn.limitUp': [
          pool('830799', '北交旧码'),
          pool('bj920799', '北交新码'),
          pool('SZ300750', '*ST模拟超长简称退市整理股份'),
        ],
      },
      [CN_LIMIT_UP],
    )
    const c = await controller()
    for (const [input, name] of [
      ['830799.BJ', '北交旧码'],
      ['920799', '北交新码'],
      ['300750', '*ST模拟超长简称退市整理股份'],
    ]) {
      const result = await lookupSymbol(c, input)
      expect(result.ok && result.tables[0].rows[0].name).toBe(name)
    }
  })

  it('类别列一格写几只（新闻的 symbols 那种）也拆开认；不是代码的格子（行业、板块代码）不会误中', async () => {
    provide(
      {
        'cn.limitUp': [{ symbol: '000001.XSHE', name: 'x', industry: '600519' }],
        'cn.boards': [{ code: 'BK0477', name: '白酒' }],
      },
      [CN_LIMIT_UP, CN_BOARDS],
    )
    // industry 是类别列：格子里写成 600519 也算中（按值认，不按列名猜）；这里证明的是按角色挑列、按值比对。
    const result = await lookupSymbol(await controller(), '600519')
    expect(result.ok && result.tables.map((table) => table.dataset)).toEqual(['cn.limitUp'])
    // cn.boards 要参数 type 才能取，没扫，列在 skipped 里。
    expect(result.ok && result.skipped).toEqual([
      { dataset: 'cn.boards', name: CN_BOARDS.name, why: 'needs-params', detail: 'type' },
    ])
  })

  it('没扫的表都列出来：外部内容、没有代码列、要参数、取数出错，不悄悄跳过', async () => {
    provide({ 'cn.limitUp': new Error('上游 502'), 'cn.sentiment': [{ date: '2026-11-27', emotionLabel: '冰点' }] }, [
      CN_LIMIT_UP,
      CN_NEWS,
      CN_SENTIMENT,
      CN_BOARDS,
      CN_ADJUST_FACTORS,
    ])
    const result = await lookupSymbol(await controller(), '600519')
    // 情绪是按日期一行的序列：键是日期、类别是情绪档位，有文本列所以扫了（没中），不在 skipped 里。
    expect(result.ok && result.scanned).toBe(1)
    expect(result.ok && result.tables).toEqual([])
    expect(result.ok && Object.fromEntries(result.skipped.map((item) => [item.dataset, item.why]))).toEqual({
      'cn.limitUp': 'failed',
      'cn.news': 'external',
      'cn.adjustFactors': 'no-code-column',
      'cn.boards': 'needs-params',
    })
    expect(result.ok && result.skipped.find((item) => item.why === 'failed')?.detail).toBe('上游 502')
  })

  it('参数里要品种的（龙虎榜席位、分时）按这只票取；分时超过每表上限时交最近的行并写明截了几行', async () => {
    const minutes = Array.from({ length: 241 }, (_, index) => ({
      symbol: '600519.XSHG',
      clock: String(index),
      price: index,
    }))
    const query = provide(
      {
        'cn.dragonTigerSeats': [{ symbol: '600519.XSHG', side: 'buy', seat: '机构专用' }],
        'cn.intraday': minutes,
      },
      [CN_DRAGON_TIGER_SEATS, CN_INTRADAY],
    )
    const result = await lookupSymbol(await controller(), 'sh600519')
    expect(query).toHaveBeenCalledWith('cn.dragonTigerSeats', { symbol: '600519.XSHG' }, expect.anything())
    expect(query).toHaveBeenCalledWith('cn.intraday', { symbol: '600519.XSHG' }, expect.anything())
    const intraday = result.ok ? result.tables.find((table) => table.dataset === 'cn.intraday') : undefined
    expect(intraday).toMatchObject({
      rowCount: LOOKUP_ROWS_PER_TABLE,
      totalRows: 241,
      truncated: { omittedRows: 241 - LOOKUP_ROWS_PER_TABLE },
    })
    expect(intraday?.rows.at(-1)).toMatchObject({ price: 240 })
    expect(intraday?.truncated?.note).toContain(`${241 - LOOKUP_ROWS_PER_TABLE} rows are left out`)
  })

  // #2775 评审（Codex P2）：东方财富的盘口异动是时间倒序（packages/service/src/exchanges/ashare/changes.test.ts 的真接口样例），
  // 取尾部会丢掉最新的异动。「功能不在就会失败」：capRows 改回 slice(-cap)，这条红。
  it('事件表按时间角色的字段取最近的行，不按数组次序：上游时间倒序时保留最新的', async () => {
    const close = Date.parse('2026-11-27T15:00:00+08:00')
    // 45 条异动，第 0 条最新（15:00），往后每条早一分钟。
    const rows = Array.from({ length: 45 }, (_, index) => ({
      symbol: '600519.XSHG',
      type: 'rocket',
      time: close - index * 60_000,
    }))
    provide({ 'cn.changes': rows }, [CN_CHANGES])
    const result = await lookupSymbol(await controller(), '600519')
    const table = result.ok ? result.tables[0] : undefined
    expect(table).toMatchObject({ rowCount: 30, totalRows: 45, truncated: { omittedRows: 15 } })
    const times = table!.rows.map((row) => row.time as number)
    expect(Math.max(...times)).toBe(close)
    expect(Math.min(...times)).toBe(close - 29 * 60_000)
    // 挑出来的行保持上游原来的次序
    expect(times).toEqual([...times].sort((a, b) => b - a))
  })

  // #2775 评审（Codex P2）：每表行数减到 0 时 slice(-0) 等于全部。「功能不在就会失败」：改回 cap 为 0 时 slice(-cap)（去掉 cap <= 0 那一支、尾部写成 slice(-cap)），这条红。
  it('一行都放不下预算时每表交 0 行，截断写明，整个结果仍是预算内的完整 JSON', async () => {
    const huge = 'x'.repeat(MAX_RESULT_CHARS)
    // 分时的行没有时刻（走取尾部那一支，原来就是 slice(-cap)）；事件表按时刻挑的那一支另外也要交 0 行。
    const minutes = [0, 1].map((index) => ({ symbol: '600519.XSHG', clock: String(index), note: huge }))
    provide({ 'cn.intraday': minutes }, [CN_INTRADAY])
    const result = await lookupSymbol(await controller(), '600519')
    expect(result.ok && result.tables[0]).toMatchObject({
      rowCount: 0,
      totalRows: 2,
      rows: [],
      truncated: { omittedRows: 2 },
    })
    const text = JSON.stringify(result)
    expect(text.length).toBeLessThanOrEqual(MAX_RESULT_CHARS)
    expect(JSON.parse(text)).toMatchObject({ ok: true })
    const events = [0, 1].map((index) => ({ symbol: '600519.XSHG', type: 'rocket', time: index, note: huge }))
    provide({ 'cn.changes': events }, [CN_CHANGES])
    const timed = await lookupSymbol(await controller(), '600519')
    expect(timed.ok && timed.tables[0]).toMatchObject({ rowCount: 0, rows: [] })
  })

  it('表格超过上限交前面的行，说明里写截了几行', async () => {
    const rows = Array.from({ length: 45 }, (_, index) => ({ symbol: '600519.XSHG', name: String(index) }))
    provide({ 'cn.limitUp': rows }, [CN_LIMIT_UP])
    const result = await lookupSymbol(await controller(), '600519')
    expect(result.ok && result.tables[0]).toMatchObject({ rowCount: 30, totalRows: 45, truncated: { omittedRows: 15 } })
    expect(result.ok && result.tables[0].rows[0]).toMatchObject({ name: '0' })
  })

  it('认不出的代码回原因，不扫', async () => {
    const query = provide({}, [CN_LIMIT_UP])
    expect(await lookupSymbol(await controller(), 'BTCUSDT')).toMatchObject({ ok: false })
    expect(query).not.toHaveBeenCalled()
  })
})

describe('datasets.health：数据集的健康', () => {
  it('数据时刻、落后几个 A 股交易日（周五的数在周一早上是 0）、行数、来源；取不到的写原因，排在前面', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.parse('2026-11-30T09:00:00+08:00'))
    provide({ 'cn.limitUp': [pool('600519.XSHG', 'x')], 'cn.sentiment': new Error('上游超时') }, [
      CN_LIMIT_UP,
      CN_SENTIMENT,
      CN_BOARDS,
    ])
    const health = await datasetHealth(await controller())
    expect(health.latestClosedTradingDay).toBe('2026-11-27')
    expect(health.datasets.map((item) => item.dataset)).toEqual(['cn.sentiment', 'cn.limitUp', 'cn.boards'])
    expect(health.datasets[0]).toMatchObject({ ok: false, why: 'failed', reason: '上游超时' })
    expect(health.datasets[1]).toMatchObject({
      ok: true,
      asOf: FRIDAY_CLOSE,
      rows: 1,
      behindTradingDays: 0,
      source: { provider: 'eastmoney' },
      origin: { provider: 'eastmoney' },
      refresh: { kind: 'interval', seconds: 60 },
    })
    expect(health.datasets[2]).toMatchObject({ ok: false, why: 'needs-params' })
  })

  it('周三的数到周五收盘后落后 2 个交易日', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.parse('2026-12-04T16:00:00+08:00'))
    provide({ 'cn.limitUp': [] }, [CN_LIMIT_UP])
    vi.spyOn(serviceSources, 'query').mockReturnValue((() =>
      Promise.resolve({
        dataset: 'cn.limitUp',
        asOf: Date.parse('2026-12-02T15:00:00+08:00'),
        availableAt: 0,
        source: { provider: 'eastmoney', fallback: false },
        rows: [],
      })) as never)
    const [item] = (await datasetHealth(await controller())).datasets
    expect(item).toMatchObject({ ok: true, behindTradingDays: 2, rows: 0 })
  })

  it('没有开着的连接提供时写服务报的候选与现状', async () => {
    provide({}, [CN_LIMIT_UP])
    vi.spyOn(serviceSources, 'query').mockReturnValue(null)
    const [item] = (await datasetHealth(await controller())).datasets
    expect(item).toMatchObject({ ok: false, why: 'no-provider' })
    expect(item.ok === false && item.reason).toContain('A 股')
  })
})
