// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { isTradingDay } from '@katanaview/market/rules'
import type { DatasetTable } from '@katanaview/market/wire/dataset'
import { MAIN_PRINCIPAL } from '../access.ts'
import { createManualClock, type ManualClock } from '../dev/manual-clock.ts'
import type { DailyArchive, ResearchSource, ScanBar } from '../research/market-data.ts'
import type { SourceHub } from '../sources.ts'
import { createService } from '../server.ts'
import { goodHeaders, send } from '../test-support.ts'
import { createClosePipelineService, runAfter, type ClosePipelineService, type PipelineScope } from './service.ts'

const DAY = 86_400_000
/** 2026-12-15 星期二，交易日。 */
const D = '2026-12-15'
const at = (date: string, clock: string) => Date.parse(`${date}T${clock}:00+08:00`)

/** 从 end 往前数 n 个交易日（含 end），从早到晚。 */
function tradingDays(end: string, n: number): string[] {
  const days: string[] = []
  for (let t = Date.parse(`${end}T00:00:00Z`); days.length < n; t -= DAY) {
    const date = new Date(t).toISOString().slice(0, 10)
    if (isTradingDay(date, 'cn')) days.unshift(date)
  }
  return days
}

type Fake = {
  /** 存档里有哪些日子。 */
  stored: Set<string>
  /** 取日线会失败的票。 */
  failing: Set<string>
  /** 目标日那根是坏行（高低反了）的票。 */
  bad: Set<string>
  queries: string[]
  /** 存档里每只票到目标日有几个交易日的日线（模拟首次安装时存档还在往回补）。 */
  history: number
  /** 前几次读日线照常给，之后 failing 才生效（模拟「看该不该跑时还在，正式取数时上游断了」）；不给是一直生效。 */
  failAfter?: number
  reads: number
}

function fakeSource(fake: Fake, symbols: string[]): ResearchSource {
  const archive: DailyArchive = {
    async universe(asOf) {
      const date = asOf ?? [...fake.stored].sort().at(-1)!
      if (!fake.stored.has(date)) {
        const before = [...fake.stored].filter((day) => day < date).sort()
        if (before.length === 0) return { ok: false, error: 'no_day', message: `没有 ${date}` }
        return { ok: true, asOf: before.at(-1)!, members: symbols.map((symbol) => ({ symbol, name: symbol })) }
      }
      return { ok: true, asOf: date, members: symbols.map((symbol) => ({ symbol, name: `名${symbol}` })) }
    },
    async bars(symbol, asOf, limit) {
      fake.reads++
      if (fake.failing.has(symbol) && fake.reads > (fake.failAfter ?? 0))
        return { ok: false, error: 'invalid_bar', message: `${symbol} 那天的日线不可用` }
      const days = tradingDays(asOf!, Math.min(limit, fake.history))
      const bars: ScanBar[] = days.map((date, i) => {
        const close = 10 + Math.sin(i / 3) + i * 0.01
        const broken = i === days.length - 1 && fake.bad.has(symbol)
        return {
          time: Date.parse(`${date}T00:00:00Z`),
          open: close,
          high: broken ? close - 1 : close + 0.2,
          low: broken ? close + 1 : close - 0.2,
          close,
          volume: 1000 + i,
          amount: 10_000,
          prevClose: i === 0 ? null : 10 + Math.sin((i - 1) / 3) + (i - 1) * 0.01,
        }
      })
      return { ok: true, asOf: asOf!, bars, prevClose: bars.at(-1)!.prevClose ?? null, gaps: 0 }
    },
  }
  return {
    id: 'ashare',
    dailyArchive: archive,
    async query(dataset: string, params: Record<string, unknown>): Promise<DatasetTable> {
      fake.queries.push(`${dataset}@${String(params.date)}`)
      if (dataset === 'cn.dragonTiger') throw new Error('龙虎榜上游超时')
      return {
        dataset,
        asOf: 0,
        availableAt: 0,
        source: { provider: 'test' },
        rows: [{ symbol: 'x' }],
      } as unknown as DatasetTable
    },
  } as unknown as ResearchSource
}

function hubOf(clock: ManualClock, source: ResearchSource | null): SourceHub & { gone: boolean } {
  const hub = {
    gone: false,
    scope: () =>
      hub.gone
        ? null
        : ({
            clock,
            resolve: (id: string) => (id === 'ashare' ? source : null),
          } as never),
  }
  return hub
}

/** 等后台的调度与运行走完（取数、让出事件循环、写文件都是异步的）：连着两次看到不在跑才算完，最多等 5 秒。 */
async function settle(scope: PipelineScope) {
  const deadline = Date.now() + 5000
  let idle = 0
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 2))
    idle = scope.state().running ? 0 : idle + 1
    if (idle >= 3) return
  }
  throw new Error('管道没跑完')
}

const symbols = ['600001.XSHG', '000002.XSHE', '300003.XSHE']
let services: ClosePipelineService[] = []
let dirs: string[] = []
afterEach(async () => {
  for (const service of services) await service.close()
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
  services = []
  dirs = []
})

function setup(options: { now: number; stored?: string[]; dataDir?: string; source?: boolean; history?: number }) {
  const fake: Fake = {
    stored: new Set(options.stored ?? [D]),
    failing: new Set(),
    bad: new Set(),
    queries: [],
    history: options.history ?? 80,
    reads: 0,
  }
  const clock = createManualClock(options.now)
  const hub = hubOf(clock, options.source === false ? null : fakeSource(fake, symbols))
  const service = createClosePipelineService({ hub, ...(options.dataDir ? { dataDir: options.dataDir } : {}) })
  services.push(service)
  return { fake, clock, hub, service }
}

describe('盘后管道：什么时候跑', () => {
  it('15:35 之前不跑，写明在等收盘；拨过 15:35 就跑那天', async () => {
    const { service, clock } = setup({ now: at(D, '15:20') })
    const scope = service.of(MAIN_PRINCIPAL)!
    await settle(scope)
    expect(scope.state().runs).toEqual([])
    expect(scope.state().waiting).toEqual({ date: D, reason: 'close' })
    clock.set(runAfter(D))
    await settle(scope)
    const [run] = scope.state().runs
    expect(run).toMatchObject({ date: D, via: 'schedule', source: 'ashare' })
  })

  it('日线还没存到这一天：不记运行，写明在等数据与存到哪天', async () => {
    const before = tradingDays(D, 2)[0]!
    const { service } = setup({ now: at(D, '16:00'), stored: [before] })
    const scope = service.of(MAIN_PRINCIPAL)!
    await settle(scope)
    // 前一天有数，补跑了它；这一天在等
    expect(scope.state().runs.map((run) => [run.date, run.via])).toEqual([[before, 'catchUp']])
    expect(scope.state().waiting).toEqual({ date: D, reason: 'data', detail: before })
  })

  it('休市日不跑（周六）', async () => {
    const { service } = setup({ now: at('2026-12-19', '16:00'), stored: ['2026-12-19'] })
    const scope = service.of(MAIN_PRINCIPAL)!
    await settle(scope)
    expect(scope.state().runs.some((run) => run.date === '2026-12-19')).toBe(false)
  })

  it('没有 A 股数据源：写明，不记运行', async () => {
    const { service } = setup({ now: at(D, '16:00'), source: false })
    const scope = service.of(MAIN_PRINCIPAL)!
    await settle(scope)
    expect(scope.state()).toMatchObject({ source: null, runs: [], waiting: { date: D, reason: 'source' } })
  })
})

describe('盘后管道：一次运行', () => {
  it('三个阶段都成功：计数、增强表那一行、读了那天的数据集', async () => {
    const { service, fake } = setup({ now: at(D, '16:00') })
    fake.queries.length = 0
    const scope = service.of(MAIN_PRINCIPAL)!
    await settle(scope)
    const run = scope.state().runs.find((item) => item.date === D)!
    // 龙虎榜读不到 → 取数阶段部分成功，整次部分成功；别的阶段成功
    expect(run.status).toBe('partial')
    expect(run.stages.map((stage) => [stage.id, stage.state])).toEqual([
      ['fetch', 'partial'],
      ['validate', 'done'],
      ['compute', 'done'],
    ])
    const [fetch, validate, compute] = run.stages
    expect(fetch!.counts).toMatchObject({ members: 3, loaded: 3, 'dataset:cn.limitUp': 1 })
    expect(fetch!.notes).toEqual([
      { code: 'dataset_failed', level: 'warn', dataset: 'cn.dragonTiger', detail: '龙虎榜上游超时' },
    ])
    expect(fake.queries).toContain(`cn.limitUp@${D}`)
    expect(validate!.counts.usable).toBe(3)
    expect(compute).toMatchObject({ done: 3, total: 3, counts: { rows: 3 } })
    const file = scope.enriched(D)!
    expect(file.columns.slice(0, 3)).toEqual(['symbol', 'name', 'amplitude'])
    const row = file.rows.find((item) => item[0] === '600001.XSHG')!
    const ma5 = row[file.columns.indexOf('ma5')] as number
    expect(ma5).toBeGreaterThan(9)
    expect(scope.state().lastSuccess).toMatchObject({ date: D, status: 'partial' })
  })

  it('15:35 之前手动也不跑这一天', async () => {
    const { service } = setup({ now: at(D, '15:00') })
    const scope = service.of(MAIN_PRINCIPAL)!
    await settle(scope)
    expect(scope.start(D)).toEqual({ ok: false, error: 'invalid_date' })
  })

  it('取不到的票与坏行剔出、写清；增强表照写（部分成功）', async () => {
    const { service, fake } = setup({ now: at(D, '16:00') })
    fake.failing.add('000002.XSHE')
    fake.bad.add('300003.XSHE')
    const scope = service.of(MAIN_PRINCIPAL)!
    await settle(scope)
    const run = scope.state().runs.find((item) => item.date === D)!
    expect(run.status).toBe('partial')
    const [fetch, validate, compute] = run.stages
    expect(fetch!.notes[0]).toEqual({
      code: 'load_failed',
      level: 'warn',
      count: 1,
      samples: ['000002.XSHE'],
      detail: '000002.XSHE 那天的日线不可用',
    })
    expect(validate!.state).toBe('partial')
    expect(validate!.notes).toEqual([
      { code: 'bad_rows', level: 'warn', count: 1, samples: ['300003.XSHE'], detail: 'high-below,low-above' },
    ])
    expect(compute!.counts.rows).toBe(1)
    expect(scope.enriched(D)!.rows.map((row) => row[0])).toEqual(['600001.XSHG'])
  })

  it('看的时候日线在、正式取数时一只都取不到：取数失败，后面的阶段跳过，不写增强表', async () => {
    const { service, fake } = setup({ now: at(D, '16:00') })
    for (const symbol of symbols) fake.failing.add(symbol)
    fake.failAfter = symbols.length // 看该不该跑时每只读一次
    const scope = service.of(MAIN_PRINCIPAL)!
    await settle(scope)
    const run = scope.state().runs.find((item) => item.date === D)!
    expect(run.status).toBe('failed')
    expect(run.stages.map((stage) => stage.state)).toEqual(['failed', 'skipped', 'skipped'])
    expect(scope.enriched(D)).toBeNull()
    expect(scope.state().lastSuccess).toBeNull()
  })

  it('一只的日线都读不到：不跑，写明在等那天的日线', async () => {
    const { service, fake } = setup({ now: at(D, '16:00') })
    for (const symbol of symbols) fake.failing.add(symbol)
    const scope = service.of(MAIN_PRINCIPAL)!
    await settle(scope)
    expect(scope.state().runs).toEqual([])
    expect(scope.state().waiting).toMatchObject({ date: D, reason: 'data' })
  })
})

describe('盘后管道：补跑、幂等与手动', () => {
  it('开机补 30 天内没跑过的交易日（新的先跑），跑过的不再自动跑', async () => {
    const days = tradingDays(D, 25).filter(
      (day) => day >= new Date(Date.parse(`${D}T00:00:00Z`) - 29 * DAY).toISOString().slice(0, 10),
    )
    const { service, clock } = setup({ now: at(D, '16:00'), stored: days })
    const scope = service.of(MAIN_PRINCIPAL)!
    for (let i = 0; i < 40 && scope.state().runs.length < days.length; i++) await settle(scope)
    const runs = scope.state().runs
    // 按交易日排、新的在前：最上面是当天（收盘后），往下都是补跑
    expect(runs.map((run) => run.date)).toEqual([...days].reverse())
    expect(runs[0]).toMatchObject({ date: D, via: 'schedule' })
    expect(runs.slice(1).every((run) => run.via === 'catchUp')).toBe(true)
    // 最后一次成功写最新的交易日，不是最后跑完的（最后跑完的是最老的那天）
    expect(scope.state().lastSuccess?.date).toBe(D)
    clock.set(at(D, '16:05'))
    await settle(scope)
    expect(scope.state().runs).toHaveLength(days.length)
  })

  it('手动跑：有在跑的回 busy；超出 30 天、休市日回 invalid_date；跑完多一条 manual', async () => {
    const { service } = setup({ now: at(D, '16:00') })
    const scope = service.of(MAIN_PRINCIPAL)!
    expect(scope.start()).toEqual({ ok: false, error: 'busy' }) // 开机那一轮正在看 / 在跑
    await settle(scope)
    expect(scope.start('2026-12-19')).toEqual({ ok: false, error: 'invalid_date' })
    expect(scope.start('2026-10-15')).toEqual({ ok: false, error: 'invalid_date' })
    const started = scope.start()
    expect(started).toMatchObject({ ok: true, run: { date: D, via: 'manual' } })
    await settle(scope)
    expect(scope.state().runs[0]).toMatchObject({ via: 'manual', status: 'partial' })
  })

  it('范围没了（车道删了）就停，of 回 null', async () => {
    const { service, hub } = setup({ now: at(D, '16:00') })
    const scope = service.of(MAIN_PRINCIPAL)!
    await settle(scope)
    hub.gone = true
    expect(service.of(MAIN_PRINCIPAL)).toBeNull()
  })
})

describe('盘后管道：落盘', () => {
  it('主范围的记录与增强表写进 ashare/close/；重开读回来，没跑完的记成中断', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'close-pipeline-'))
    dirs.push(dataDir)
    const first = setup({ now: at(D, '16:00'), dataDir })
    const scope = first.service.of(MAIN_PRINCIPAL)!
    await settle(scope)
    await first.service.close()
    const saved = JSON.parse(readFileSync(join(dataDir, 'ashare', 'close', 'runs.json'), 'utf8')) as {
      runs: { status: string; stages: { state: string }[] }[]
    }
    expect(saved.runs[0]!.status).toBe('partial')
    // 伪造一条没跑完的
    saved.runs[0]!.status = 'running'
    saved.runs[0]!.stages[2]!.state = 'running'
    mkdirSync(join(dataDir, 'ashare', 'close'), { recursive: true })
    writeFileSync(join(dataDir, 'ashare', 'close', 'runs.json'), JSON.stringify(saved))
    const second = setup({ now: at(D, '16:00'), dataDir })
    const reopened = second.service.of(MAIN_PRINCIPAL)!
    await settle(reopened)
    const run = reopened.state().runs.find((item) => item.date === D)!
    expect(run.status).toBe('failed')
    expect(run.stages[2]).toMatchObject({ state: 'failed', notes: [{ code: 'interrupted', level: 'error' }] })
    // 增强表从文件读回来
    expect(reopened.enriched(D)!.rows).toHaveLength(3)
    // 中断的是自动跑的：那天不再自动跑
    expect(reopened.state().runs.filter((item) => item.date === D)).toHaveLength(1)
  })
})

describe('盘后管道：HTTP 接口', () => {
  it('GET 状态、POST 手动跑、GET 增强表一行；参数不对 400，没有的 404（busy 见上面的手动跑）', async () => {
    const { service, hub } = setup({ now: at(D, '16:00') })
    const token = 't'.repeat(32)
    const origin = 'http://127.0.0.1:5173'
    const server = createService({ token, allowedOrigins: [origin], version: '0', hub, closePipeline: service })
    const port = await server.listen(0)
    try {
      const call = async (method: string, path: string, body?: unknown) => {
        const reply = await send({
          port,
          path,
          method,
          headers: {
            ...goodHeaders(port, origin, token),
            ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        })
        return { status: reply.status, body: JSON.parse(reply.body) as Record<string, unknown> }
      }
      const first = await call('GET', '/close-pipeline')
      expect(first.status).toBe(200)
      expect(first.body).toHaveProperty('source', 'ashare')
      await settle(service.of(MAIN_PRINCIPAL)!)
      expect(await call('POST', '/close-pipeline/run', { date: 'bad' })).toMatchObject({ status: 400 })
      expect(await call('POST', '/close-pipeline/run', { date: '2026-12-19' })).toMatchObject({
        status: 400,
        body: { error: 'invalid_date' },
      })
      const started = await call('POST', '/close-pipeline/run', {})
      expect(started).toMatchObject({ status: 200, body: { run: { date: D, via: 'manual' } } })
      await settle(service.of(MAIN_PRINCIPAL)!)
      const row = await call('GET', `/close-pipeline/enriched?date=${D}&symbol=600001.XSHG`)
      expect(row.status).toBe(200)
      expect((row.body.row as unknown[])[0]).toBe('600001.XSHG')
      expect(await call('GET', `/close-pipeline/enriched?date=${D}&symbol=688888.XSHG`)).toMatchObject({ status: 404 })
      expect(await call('GET', '/close-pipeline/enriched?date=2026-12-01&symbol=600001.XSHG')).toMatchObject({
        status: 404,
      })
      hub.gone = true
      expect(await call('GET', '/close-pipeline')).toMatchObject({ status: 404 })
    } finally {
      await server.close()
    }
  })
})

describe('盘后管道：日线存档的历史还在回补（首次安装）', () => {
  it('目标日有了但历史不够 61 天：不跑，写明在等存档补齐（已到几天 / 需几天）', async () => {
    const { service } = setup({ now: at(D, '16:00'), history: 30 })
    const scope = service.of(MAIN_PRINCIPAL)!
    await settle(scope)
    expect(scope.state().runs).toEqual([])
    expect(scope.state().waiting).toEqual({ date: D, reason: 'history', have: 30, need: 61 })
  })

  it('够 61 天就跑并记下用了几天；存档补满 260 天后，按残缺历史算过的那天自动重算一次，之后不再重算', async () => {
    const { service, fake, clock } = setup({ now: at(D, '16:00'), history: 61 })
    const scope = service.of(MAIN_PRINCIPAL)!
    await settle(scope)
    expect(scope.state().runs.map((run) => [run.date, run.via, run.history])).toEqual([[D, 'schedule', 61]])
    fake.history = 260
    clock.set(at(D, '16:01'))
    await settle(scope)
    expect(scope.state().runs.map((run) => [run.date, run.via, run.history])).toEqual([
      [D, 'refill', 260],
      [D, 'schedule', 61],
    ])
    clock.set(at(D, '16:02'))
    await settle(scope)
    expect(scope.state().runs).toHaveLength(2)
  })
})
