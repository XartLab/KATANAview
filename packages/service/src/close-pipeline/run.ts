// SPDX-License-Identifier: AGPL-3.0-only
// 盘后管道的一次运行（#2998，TSP I07）：取数 → 校验 → 重算增强表，每阶段记状态、进度、计数与说明。
// 阶段与「部分阶段失败」的做法参考 tick-stock-panel（MIT）提交 2fcd397 的 backend/app/jobs/daily_pipeline.py run_now（2026-12-22 读），
// 按我们的架构重写，没有搬代码。跟它不同：
// - TSP 任一阶段软失败整次记 failed（PipelineStageError），看不出哪部分能用；这里每阶段各记 done / partial / failed / skipped，
//   整次是三档：成功、部分成功（增强表照写，写清缺了什么）、失败（后面的阶段跳过）。
// - 校验用「数据 › 体检」同一套日 K 判据（market 包 data-health.ts 的 dailyRowChecks，口径也是 TSP 的），坏行剔出、不进增强表。
// 取数走研究工作流的两个口（research/universe.ts）：A 股公开数据读全市场日线存档，模拟行情读品种目录加 K 线；不另开取数的路。
// 说明（notes）只放代码与数，界面按代码翻译；上游给的原因原样放 detail（服务这边的报错文案不进界面的翻译，同 research/）。

import { gzipSync } from 'node:zlib'
import { mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  adjustToLatest,
  ENRICH_COLUMNS,
  enrichLast,
  LONGEST_WINDOW,
  type RawDayBar,
} from '@katanaview/market/cn-close-enrich'
import { dailyRowChecks } from '@katanaview/market/data-health'
import { CN_DRAGON_TIGER } from '@katanaview/market/wire/cn/dragon-tiger'
import { CN_LIMIT_UP_REASONS } from '@katanaview/market/wire/cn/pools'
import { beijingDate } from '../exchanges/ashare/periods.ts'
import { KEEP_DAYS as DAY_BARS_KEEP } from '../exchanges/ashare/day-bars.ts'
import { runInBackground } from '../priority.ts'
import type { ResearchSource, ScanBar, ScanMember } from '../research/market-data.ts'
import { DEFAULT_FETCH_CONCURRENCY } from '../research/scan-set.ts'
import { loaderFor, resolveUniverse } from '../research/universe.ts'

export type StageId = 'fetch' | 'validate' | 'compute'
export const STAGES: readonly StageId[] = ['fetch', 'validate', 'compute']
export type StageState = 'pending' | 'running' | 'done' | 'partial' | 'failed' | 'skipped'

/**
 * 一条说明：code 给界面翻译；count 是涉及几只（或几行），samples 是前几只的代码；detail 是上游或系统给的原话。
 * - no_source：范围里没有 A 股数据源；universe：列不出那天的股票（detail 是原因）；not_ready：日线存档还没存到这一天（detail 是存到的最后一天）；not_on_date：日线的最后一天不是这一天（停牌、没上市）；
 * - load_failed：取不到日线（detail 是第一只的原因）；dataset_failed：那天的数据集没读到（dataset 是编号）；
 * - bad_rows：日 K 体检判据命中的坏行（剔出）；gaps：日线中间缺日（复权只用缺日之后的那段）；short：不够 61 根（长窗口的列是空值）；
 * - write_failed：增强表写不进去；interrupted：没跑完服务就关了；error：代码出错。
 */
export type Note = {
  code:
    | 'no_source'
    | 'universe'
    | 'not_ready'
    | 'not_on_date'
    | 'load_failed'
    | 'dataset_failed'
    | 'bad_rows'
    | 'gaps'
    | 'short'
    | 'write_failed'
    | 'interrupted'
    | 'error'
  level: 'info' | 'warn' | 'error'
  count?: number
  samples?: string[]
  dataset?: string
  detail?: string
}

export type Stage = {
  id: StageId
  state: StageState
  /** 已处理 / 要处理的只数（进度条）；还没开始是 0 / 0。 */
  done: number
  total: number
  /** 开始与结束时刻：范围的时钟（测试车道的手动时钟拨到哪就是哪）。 */
  startedAt: number | null
  endedAt: number | null
  /** 用了多少毫秒：真实时间量的（测试车道拨时钟不影响它，同 tasks/runs.ts 的 RunStep.ms）；没跑完是 null。 */
  tookMs: number | null
  /** 这一阶段的计数：fetch 的 members / loaded / 各数据集的行数（dataset:<编号>），validate 的 usable，compute 的 rows。 */
  counts: Record<string, number>
  notes: Note[]
}

/** refill：那天先按存档里残缺的历史算过（首次安装存档还在往回补），存档补齐后自动重算的那一次。 */
export type RunVia = 'schedule' | 'catchUp' | 'manual' | 'refill'
export type RunStatus = 'running' | 'done' | 'partial' | 'failed'

export type PipelineRun = {
  id: string
  /** 哪个交易日的盘后（北京时间 'YYYY-MM-DD'）。 */
  date: string
  via: RunVia
  /** 用的数据源编号；没有 A 股数据源是 null。 */
  source: string | null
  status: RunStatus
  startedAt: number
  endedAt: number | null
  /** 整次用了多少毫秒（真实时间）；没跑完是 null。 */
  tookMs: number | null
  /** 算增强表时手上最长的一段日线有几根（≤ BAR_LIMIT）：存档还在回补时它短，补齐后据它判要不要重算。没到计算阶段是 null。 */
  history: number | null
  stages: Stage[]
}

/** 那天读哪些数据集的行数（取数阶段顺带经存档读一遍，同 15:05 的存档 daily.ts，漏存的这里补上）。 */
export const DAY_DATASETS = [
  'cn.limitUp',
  'cn.broken',
  'cn.limitDown',
  CN_LIMIT_UP_REASONS.id,
  CN_DRAGON_TIGER.id,
] as const

/** 每只票取几根日线：全市场日线存档只存这么多个交易日（day-bars.ts 的 KEEP_DAYS）；EMA 类从第一根起递推，取全了才最接近长期值。 */
export const BAR_LIMIT = DAY_BARS_KEEP
/** 说明里最多列几只的代码。 */
const MAX_SAMPLES = 20
/**
 * 取数、计算阶段每处理这么多只让一次事件循环（setImmediate）：数据源的日线常是同步算完再给（模拟行情的 Rust、本机存档的矩阵），
 * 一串 await 只走微任务，不让的话整段跑完前服务的 HTTP 与 WebSocket 都在干等（2026-12-22 开发入口实测：五千只的取数 7 秒、计算 10–14 秒，
 * 期间界面报「本机服务已断开」）。实测每只 1.4–2.8 毫秒，25 只一让，每段占住主线程约 35–70 毫秒。
 */
const YIELD_EVERY = 25

/** 增强表文件：一行 [代码, 简称, ...列]；版本变了旧文件不读（不写迁移）。 */
export const ENRICHED_VERSION = 1
export type EnrichedFile = {
  version: typeof ENRICHED_VERSION
  date: string
  source: string
  columns: readonly string[]
  rows: (string | number | null)[][]
}

export type RunDeps = {
  now: () => number
  /** 量耗时用的真实时钟（毫秒）；不给用 performance.now。 */
  wall?: () => number
  /** 取 A 股数据源：null 是范围里没有（或已经没了）。 */
  source: () => { id: string; source: ResearchSource } | null
  /** 增强表写到哪（目录）；不给只在内存里。 */
  folder?: string
  memory: Map<string, EnrichedFile>
  /** 阶段有变化时调（服务记下、界面轮询时看到进度）。 */
  changed: () => void
  signal?: AbortSignal
}

const newStage = (id: StageId): Stage => ({
  id,
  state: 'pending',
  done: 0,
  total: 0,
  startedAt: null,
  endedAt: null,
  tookMs: null,
  counts: {},
  notes: [],
})

export function newRun(id: string, date: string, via: RunVia, at: number): PipelineRun {
  return {
    id,
    date,
    via,
    source: null,
    status: 'running',
    startedAt: at,
    endedAt: null,
    tookMs: null,
    history: null,
    stages: STAGES.map(newStage),
  }
}

const textOf = (error: unknown) => (error instanceof Error ? error.message : String(error))
const tick = () => new Promise<void>((resolve) => setImmediate(resolve))

/** 每只取到的日线（只留到这一天为止的）。 */
type Loaded = { member: ScanMember; bars: readonly ScanBar[] }

/** 把一组按原因归类：count 与前几只的代码。 */
function grouped(map: Map<string, string[]>, code: Note['code'], level: Note['level'], details?: Map<string, string>) {
  return [...map].map(([key, symbols]): Note => {
    const detail = details?.get(key)
    return {
      code,
      level,
      count: symbols.length,
      samples: symbols.slice(0, MAX_SAMPLES),
      ...(detail ? { detail } : {}),
    }
  })
}

/** 研究口的 K 线 → 复权要的不复权日线：数据源不给昨收（模拟行情的 K 线）就当没有除权，拿上一根的收盘顶；给了但是空（存档缺值）照实传 null，复权在那里截断。 */
export function rawBarsOf(bars: readonly ScanBar[]): RawDayBar[] {
  return bars.map((bar, i) => ({
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    volume: bar.volume,
    prevClose: bar.prevClose === undefined ? (i > 0 ? bars[i - 1]!.close : null) : bar.prevClose,
    ...(bar.gapBefore ? { gapBefore: true } : {}),
  }))
}

/** 跑一次：就地改 run（服务每次变化后记下），返回同一个对象。 */
export async function runPipeline(run: PipelineRun, deps: RunDeps): Promise<PipelineRun> {
  const [fetchStage, validateStage, computeStage] = run.stages as [Stage, Stage, Stage]
  const wall = deps.wall ?? (() => performance.now())
  const runFrom = wall()
  let stageFrom = runFrom
  const begin = (stage: Stage) => {
    stage.state = 'running'
    stage.startedAt = deps.now()
    stageFrom = wall()
    deps.changed()
  }
  const end = (stage: Stage, state: StageState) => {
    stage.state = state
    stage.endedAt = deps.now()
    stage.tookMs = Math.round(wall() - stageFrom)
    deps.changed()
  }
  const finish = () => {
    run.endedAt = deps.now()
    run.tookMs = Math.round(wall() - runFrom)
  }
  const fail = (stage: Stage, note: Note) => {
    stage.notes.push(note)
    end(stage, 'failed')
    for (const later of run.stages) if (later.state === 'pending') later.state = 'skipped'
    run.status = 'failed'
    finish()
    deps.changed()
    return run
  }
  const signal = deps.signal ?? new AbortController().signal

  // ---- 取数
  begin(fetchStage)
  let picked: ReturnType<RunDeps['source']>
  try {
    picked = deps.source()
  } catch (error) {
    return fail(fetchStage, { code: 'error', level: 'error', detail: textOf(error) })
  }
  if (!picked) return fail(fetchStage, { code: 'no_source', level: 'error' })
  run.source = picked.id
  const { source } = picked
  const universe = await resolveUniverse(source, { kind: 'all', asset: 'stock', asOf: run.date }, signal)
  if (!universe.ok) return fail(fetchStage, { code: 'universe', level: 'error', detail: universe.message })
  // 存档的 universe(asOf) 给的是 asOf 以前最近存下的那天：不是这一天就是这一天还没存（没就绪），不拿前一天顶。
  if (universe.asOf !== null && universe.asOf !== run.date)
    return fail(fetchStage, { code: 'not_ready', level: 'error', detail: universe.asOf })
  const members = universe.members
  fetchStage.total = members.length
  fetchStage.counts.members = members.length
  fetchStage.counts.loaded = 0
  const load = loaderFor(source, { interval: 'D', asOf: run.date, limit: BAR_LIMIT })
  const loaded: Loaded[] = []
  const failures = new Map<string, string[]>()
  const failureDetail = new Map<string, string>()
  let next = 0
  const worker = async () => {
    while (next < members.length) {
      const member = members[next++]!
      try {
        const result = await load(member, signal)
        if (result.ok) {
          loaded.push({ member, bars: result.bars })
          fetchStage.counts.loaded = loaded.length
        } else {
          const list = failures.get(result.error) ?? []
          list.push(member.symbol)
          failures.set(result.error, list)
          if (result.message && !failureDetail.has(result.error)) failureDetail.set(result.error, result.message)
        }
      } catch (error) {
        const list = failures.get('error') ?? []
        list.push(member.symbol)
        failures.set('error', list)
        if (!failureDetail.has('error')) failureDetail.set('error', textOf(error))
      }
      fetchStage.done++
      if (fetchStage.done % YIELD_EVERY === 0) {
        deps.changed()
        await tick()
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(DEFAULT_FETCH_CONCURRENCY, members.length) }, worker))
  fetchStage.counts.loaded = loaded.length
  fetchStage.notes.push(...grouped(failures, 'load_failed', 'warn', failureDetail))
  let datasetMissing = false
  const query = source.query
  for (const dataset of DAY_DATASETS) {
    if (!query) break
    try {
      // 经数据集接口读：定了的日子先读本机存档、没有再问上游并存下（archive.ts）；这是后台的事，不挤前台请求（priority.ts）。
      const table = await runInBackground(() => query(dataset, { date: run.date }, signal))
      fetchStage.counts[`dataset:${dataset}`] = table.rows.length
    } catch (error) {
      datasetMissing = true
      fetchStage.notes.push({ code: 'dataset_failed', level: 'warn', dataset, detail: textOf(error) })
    }
  }
  // 读那天的数据集只是顺带对账，模拟行情的源可能不全；源根本没有数据集接口时不算缺。
  if (loaded.length === 0) return fail(fetchStage, { code: 'load_failed', level: 'error', count: members.length })
  end(fetchStage, failures.size > 0 || datasetMissing ? 'partial' : 'done')

  // ---- 校验
  begin(validateStage)
  validateStage.total = loaded.length
  const usable: Loaded[] = []
  const notOnDate: string[] = []
  const badRows = new Map<string, string[]>()
  const gaps: string[] = []
  const short: string[] = []
  for (const item of loaded) {
    validateStage.done++
    const last = item.bars[item.bars.length - 1]
    if (!last || beijingDate(last.time) !== run.date) {
      notOnDate.push(item.member.symbol)
      continue
    }
    const hits = dailyRowChecks(
      {
        symbol: item.member.symbol,
        date: beijingDate(last.time),
        open: last.open,
        high: last.high,
        low: last.low,
        close: last.close,
        volume: last.volume,
        ...(last.amount !== null ? { amount: last.amount } : {}),
      },
      { day: run.date, calendar: 'cn' },
    )
    if (hits.length > 0) {
      const key = hits.map((hit) => hit.check).join(',')
      const list = badRows.get(key) ?? []
      list.push(item.member.symbol)
      badRows.set(key, list)
      continue
    }
    if (item.bars.some((bar) => bar.gapBefore)) gaps.push(item.member.symbol)
    if (item.bars.length < LONGEST_WINDOW) short.push(item.member.symbol)
    usable.push(item)
  }
  validateStage.counts.usable = usable.length
  if (notOnDate.length > 0)
    validateStage.notes.push({
      code: 'not_on_date',
      level: 'info',
      count: notOnDate.length,
      samples: notOnDate.slice(0, MAX_SAMPLES),
    })
  for (const [checks, symbols] of badRows)
    validateStage.notes.push({
      code: 'bad_rows',
      level: 'warn',
      count: symbols.length,
      samples: symbols.slice(0, MAX_SAMPLES),
      detail: checks,
    })
  if (gaps.length > 0)
    validateStage.notes.push({ code: 'gaps', level: 'info', count: gaps.length, samples: gaps.slice(0, MAX_SAMPLES) })
  if (short.length > 0)
    validateStage.notes.push({
      code: 'short',
      level: 'info',
      count: short.length,
      samples: short.slice(0, MAX_SAMPLES),
    })
  if (usable.length === 0) return fail(validateStage, { code: 'bad_rows', level: 'error', count: loaded.length })
  end(validateStage, badRows.size > 0 ? 'partial' : 'done')

  // ---- 重算增强表
  begin(computeStage)
  computeStage.total = usable.length
  run.history = usable.reduce((longest, item) => Math.max(longest, item.bars.length), 0)
  const rows: (string | number | null)[][] = []
  try {
    for (const item of usable) {
      const row = enrichLast(adjustToLatest(rawBarsOf(item.bars)))
      if (row) rows.push([item.member.symbol, item.member.name, ...ENRICH_COLUMNS.map((column) => row[column])])
      computeStage.done++
      if (computeStage.done % YIELD_EVERY === 0) {
        deps.changed()
        await tick()
      }
    }
  } catch (error) {
    return fail(computeStage, { code: 'error', level: 'error', detail: textOf(error) })
  }
  computeStage.counts.rows = rows.length
  const file: EnrichedFile = {
    version: ENRICHED_VERSION,
    date: run.date,
    source: picked.id,
    columns: ['symbol', 'name', ...ENRICH_COLUMNS],
    rows,
  }
  try {
    await writeEnriched(deps, file)
  } catch (error) {
    return fail(computeStage, { code: 'write_failed', level: 'error', detail: textOf(error) })
  }
  end(computeStage, 'done')

  run.status = run.stages.some((stage) => stage.state === 'partial') ? 'partial' : 'done'
  finish()
  deps.changed()
  return run
}

async function writeEnriched(deps: RunDeps, file: EnrichedFile) {
  deps.memory.set(file.date, file)
  if (!deps.folder) return
  await mkdir(deps.folder, { recursive: true })
  const path = join(deps.folder, `${file.date}.json.gz`)
  await writeFile(`${path}.tmp`, gzipSync(JSON.stringify(file)))
  await rename(`${path}.tmp`, path)
}

/** 删掉比 keepFrom 早的增强表（内存与文件）。 */
export async function pruneEnriched(deps: Pick<RunDeps, 'folder' | 'memory'>, keepFrom: string) {
  for (const date of deps.memory.keys()) if (date < keepFrom) deps.memory.delete(date)
  if (!deps.folder) return
  let names: string[]
  try {
    names = await readdir(deps.folder)
  } catch {
    return
  }
  for (const name of names) {
    const date = name.slice(0, 10)
    if (/^\d{4}-\d{2}-\d{2}\.json\.gz$/.test(name) && date < keepFrom)
      await rm(join(deps.folder, name), { force: true })
  }
}
