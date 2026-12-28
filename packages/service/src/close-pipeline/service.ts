// SPDX-License-Identifier: AGPL-3.0-only
// 盘后管道的调度与运行记录（#2998，TSP I07）。口径写在 issue #2998，这里是实现：
// - 什么时候跑：上海交易日（沪深休市日历，isTradingDay），不早于 15:35，且那天的全市场日线已在数据源里（probe）。
//   15:35 照 tick-stock-panel（MIT）2fcd397 的 backend/app/services/preferences.py get_pipeline_schedule：科创板、创业板盘后固定价
//   15:30 才结束，量与额此前还会变，留 5 分钟（2026-12-22 读）。TSP 到点就拉；我们的真实日线来自通达信盘后包（17 点前后发布，
//   day-bars.ts 17:30 起取），所以一般 17:30 后第一分钟取到当天包就跑，没就绪就等、写清在等什么。
// - 服务开着每分钟看一次（同 daily.ts，用范围的时钟：测试车道的手动时钟拨到哪算到哪），一次只跑一个（单飞，同 TSP _run_tracked）。
// - 历史够了才跑：到那天为止存档里要有增强表最长回看窗口那么多天（NEED_HISTORY = 61），不够就等、界面写已到几天 / 要几天。
//   首次安装时全市场日线存档从新往旧补，当天先到、历史后到；按残缺历史算的长窗口列是空的、EMA 起点也不对（#3000 Codex P2）。
//   存档补满（最近一个收了盘的交易日存够 BAR_LIMIT 根）以后，按不满 BAR_LIMIT 根算过、且现在能拿到更多的日子各自动重算一次（via refill）。
// - 补跑：最近 30 个自然日里没跑过的交易日（daily.ts 的 KEEP_DAYS：上游四池只留约 30 天，再早的取数阶段读不到），新的先跑。
//   TSP 错过一小时（misfire_grace_time=3600）就不补。
// - 幂等：跑成功或部分成功的日子不再自动跑；自动跑失败的不自动重试（数据没就绪不算失败，是在等），人点「重跑」。手动跑失败不挡自动。
// - 运行记录留 50 条（TSP pipeline_jobs.py 的 max_jobs=50）；增强表与「哪天跑过」都只留 30 天的窗口。
// 只有主范围落盘（<数据目录>/ashare/close/）；测试车道与没给数据目录的只在内存里。范围没了（车道删了）就停。

import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { isTradingDay } from '@katanaview/market/rules'
import type { ServiceClock } from '@katanaview/market/wire/clock'
import { MAIN_PRINCIPAL, type Principal } from '../access.ts'
import { KEEP_DAYS, recentTradingDays } from '../exchanges/ashare/daily.ts'
import { beijingDate } from '../exchanges/ashare/periods.ts'
import { LONGEST_WINDOW } from '@katanaview/market/cn-close-enrich'
import type { ResearchSource } from '../research/market-data.ts'
import { loaderFor, resolveUniverse } from '../research/universe.ts'
import type { SourceHub } from '../sources.ts'
import {
  BAR_LIMIT,
  ENRICHED_VERSION,
  newRun,
  pruneEnriched,
  runPipeline,
  type EnrichedFile,
  type PipelineRun,
  type RunDeps,
  type RunVia,
} from './run.ts'

const MINUTE = 60_000
const DAY = 86_400_000
const BEIJING = 8 * 3_600_000
/** 不早于北京时间 15:35（见文件头）。 */
export const RUN_AFTER_MINUTE = 15 * 60 + 35
/** 运行记录留几条（TSP max_jobs=50）。 */
export const KEEP_RUNS = 50
/** 先找哪个数据源：A 股公开数据，没有（开发与测试车道关了它）用模拟行情。 */
export const SOURCE_IDS = ['ashare', 'sim'] as const
/** 运行记录文件的版本：形状变了就加一，旧文件不读（不写迁移，见 AGENTS.md「不保留兼容层」）。 */
/** 2：运行加了 history、已跑过的日子记用了几根（#2998 Codex P2）。 */
const STATE_VERSION = 2

/** 那天北京时间 15:35 的毫秒 epoch。 */
export const runAfter = (date: string): number => Date.parse(`${date}T00:00:00Z`) - BEIJING + RUN_AFTER_MINUTE * MINUTE

/**
 * 现在在等什么：close 是那天还没到 15:35；data 是那天的日线还没在数据源里（detail 是原因）；source 是没有 A 股数据源；
 * history 是那天有了、但存档里到那天的日线还不够增强表最长的回看窗口（have 已到几天，need 要几天；首次安装时存档从新往旧回补）。
 */
export type Waiting =
  | { date: string; reason: 'close' | 'data' | 'source'; detail?: string }
  | { date: string; reason: 'history'; have: number; need: number }

export type PipelineState = {
  /** 管道用的数据源；没有是 null。 */
  source: string | null
  running: PipelineRun | null
  /** 成功或部分成功过的最新那个交易日（同一天取最后跑的那次）：增强表最新到哪天。 */
  lastSuccess: { date: string; endedAt: number; status: 'done' | 'partial' } | null
  waiting: Waiting | null
  /** 正在看该不该跑（问数据源那天的日线就绪没有）：界面这时也要勤读，看完可能马上就起一次补跑。 */
  checking: boolean
  /** 按交易日排，新的在前；同一天后跑的在前。 */
  runs: PipelineRun[]
}

export type StartReply = { ok: true; run: PipelineRun } | { ok: false; error: 'busy' | 'invalid_date' | 'closed' }

export type PipelineScope = {
  state(): PipelineState
  /** 手动跑一次；date 不给是最近一个过了 15:35 的交易日。 */
  start(date?: string): StartReply
  /** 等当前这一轮检查看完（不等运行跑完）。 */
  ready(): Promise<void>
  /** 手上的检查和那次运行都收尾了。 */
  idle(): Promise<void>
  /** 那天的增强表（内存里有就给，没有再读文件）；没跑过是 null。 */
  enriched(date: string): EnrichedFile | null
  stop(): void
}

export type ClosePipelineService = {
  /** 这个人的范围；范围没了（车道删了）是 null。第一次用到时起调度。 */
  of(principal: Principal): PipelineScope | null
  /** 叫停并等手上的查询和写盘收尾（最多 3 秒）：先关数据湖的话，没收尾的查询会一直占着库文件。 */
  close(): Promise<void>
}

/** 跑过的日子：history 是那次用了几根日线（自动重算看它）。 */
type Settled = Record<string, { status: 'done' | 'partial' | 'failed'; via: RunVia; history?: number }>

/**
 * 跑之前要的历史：增强表最长的回看窗口（cn-close-enrich.ts 的 LONGEST_WINDOW：60 日均线、60 日高低与 60 日动量要 61 根）。
 * 不够就等：首次安装时全市场日线存档从最新一天往回补（day-bars.ts，约一小时），当天先到、历史后到，这时算出来长窗口的列全是空的。
 */
export const NEED_HISTORY = LONGEST_WINDOW
/**
 * 看几只票的历史取最长的：新股、长期停牌的票本来就短，多看几只不被它带偏；存档按天整体回补，在市的票历史一样长。
 * 5 是起步值（没有实测，待定）：真实存档里一只票一次读，五只不到毫秒。
 */
const HISTORY_SAMPLE = 5

/** 最近一个过了 15:35 的交易日（往前最多找 30 天）。 */
export function latestClosedDay(now: number): string | null {
  for (let at = now; at > now - KEEP_DAYS * DAY; at -= DAY) {
    const date = beijingDate(at)
    if (isTradingDay(date, 'cn') && now >= runAfter(date)) return date
  }
  return null
}

/**
 * 那天能不能跑：日线在不在数据源里（存档看 universe(date) 是不是这一天；模拟行情看目录与 K 线），
 * 再看到那天为止存了几天的日线（取前几只里最长的，最多 BAR_LIMIT 根）。
 */
export type Probe =
  | { state: 'ready'; have: number }
  | { state: 'data'; detail: string }
  | { state: 'history'; have: number }

export async function probeDay(source: ResearchSource, date: string, signal: AbortSignal): Promise<Probe> {
  const universe = await resolveUniverse(source, { kind: 'all', asset: 'stock', asOf: date }, signal)
  if (!universe.ok) return { state: 'data', detail: universe.message }
  if (universe.asOf !== null && universe.asOf !== date) return { state: 'data', detail: universe.asOf }
  const load = loaderFor(source, { interval: 'D', asOf: date, limit: BAR_LIMIT })
  let have = 0
  let detail = ''
  for (const member of universe.members.slice(0, HISTORY_SAMPLE)) {
    const bars = await load(member, signal)
    if (bars.ok) have = Math.max(have, bars.bars.length)
    else detail ||= bars.message ?? bars.error
  }
  if (have === 0) return { state: 'data', detail }
  return have >= NEED_HISTORY ? { state: 'ready', have } : { state: 'history', have }
}

export function createClosePipelineService(options: {
  hub: SourceHub
  /** 主范围的记录与增强表放 <dataDir>/ashare/close/；不给只在内存里。 */
  dataDir?: string
  log?: (message: string, error?: unknown) => void
}): ClosePipelineService {
  const scopes = new Map<Principal, { clock: ServiceClock; scope: PipelineScope }>()

  function open(principal: Principal, clock: ServiceClock): PipelineScope {
    const folder =
      principal === MAIN_PRINCIPAL && options.dataDir ? join(options.dataDir, 'ashare', 'close') : undefined
    const statePath = folder ? join(folder, 'runs.json') : undefined
    let runs: PipelineRun[] = []
    let settled: Settled = {}
    if (statePath && existsSync(statePath)) {
      try {
        const parsed = JSON.parse(readFileSync(statePath, 'utf8')) as {
          version?: number
          runs?: PipelineRun[]
          settled?: Settled
        }
        if (parsed.version === STATE_VERSION) {
          runs = parsed.runs ?? []
          settled = parsed.settled ?? {}
        }
      } catch (error) {
        options.log?.('盘后管道：runs.json 读不出来，从空开始', error)
      }
    }
    // 上次没跑完就关了服务：记成失败（中断），那天按自动失败处理，等人点重跑。
    for (const run of runs)
      if (run.status === 'running') {
        run.status = 'failed'
        run.endedAt = run.endedAt ?? run.startedAt
        for (const stage of run.stages) {
          if (stage.state === 'running') {
            stage.state = 'failed'
            stage.notes.push({ code: 'interrupted', level: 'error' })
          } else if (stage.state === 'pending') stage.state = 'skipped'
        }
        if (run.via !== 'manual') settled[run.date] = { status: 'failed', via: run.via }
      }
    const memory = new Map<string, EnrichedFile>()
    let running: PipelineRun | null = null
    let waiting: Waiting | null = null
    let probing = false
    /** 最近一轮「该不该跑」的检查（GET 等它看完再回，第一次打开时就看得到补跑已经起来了）。 */
    let checked: Promise<void> = Promise.resolve()
    let working: Promise<unknown> = Promise.resolve()
    let stopped = false
    const controller = new AbortController()

    const save = () => {
      if (!statePath || !folder) return
      try {
        mkdirSync(folder, { recursive: true })
        const tmp = `${statePath}.tmp`
        writeFileSync(tmp, JSON.stringify({ version: STATE_VERSION, runs, settled }), 'utf8')
        renameSync(tmp, statePath)
      } catch (error) {
        options.log?.('盘后管道：运行记录写不进去', error)
      }
    }

    const pick = (): { id: string; source: ResearchSource } | null => {
      const scope = options.hub.scope(principal)
      if (!scope) return null
      for (const id of SOURCE_IDS) {
        const source = scope.resolve(id, scope.clock) as ResearchSource | null
        if (source) return { id, source }
      }
      return null
    }

    const autoDone = (date: string) => {
      const entry = settled[date]
      return !!entry && (entry.status !== 'failed' || entry.via !== 'manual')
    }

    function launch(date: string, via: RunVia): PipelineRun {
      const run = newRun(randomUUID(), date, via, clock.now())
      running = run
      runs.unshift(run)
      if (runs.length > KEEP_RUNS) runs.length = KEEP_RUNS
      save()
      const deps: RunDeps = {
        now: () => clock.now(),
        source: pick,
        ...(folder ? { folder } : {}),
        memory,
        changed: () => {},
        signal: controller.signal,
      }
      // 阶段换了才落盘（进度只在内存里，界面轮询时看到）。
      let lastStates = ''
      deps.changed = () => {
        const states = run.stages.map((stage) => stage.state).join()
        if (states !== lastStates) {
          lastStates = states
          save()
        }
      }
      working = runPipeline(run, deps)
        .catch((error: unknown) => {
          run.status = 'failed'
          run.endedAt = clock.now()
          for (const stage of run.stages)
            if (stage.state === 'running' || stage.state === 'pending') {
              stage.state = stage.state === 'running' ? 'failed' : 'skipped'
              if (stage.state === 'failed')
                stage.notes.push({ code: 'error', level: 'error', detail: error instanceof Error ? error.message : '' })
            }
          options.log?.(`盘后管道：${date} 这次出错`, error)
        })
        .finally(async () => {
          // 手动跑失败不盖掉那天已有的结果（不然自动会把跑成功过的日子再跑一遍）。
          const keepOld = run.via === 'manual' && run.status === 'failed' && settled[date]
          if (run.status !== 'running' && !keepOld)
            settled[date] = {
              status: run.status as 'done' | 'partial' | 'failed',
              via: run.via,
              ...(run.history !== null ? { history: run.history } : {}),
            }
          running = null
          const keepFrom = beijingDate(clock.now() - (KEEP_DAYS - 1) * DAY)
          for (const key of Object.keys(settled)) if (key < keepFrom) delete settled[key]
          save()
          await pruneEnriched({ ...(folder ? { folder } : {}), memory }, keepFrom).catch((error: unknown) =>
            options.log?.('盘后管道：删旧的增强表出错', error),
          )
          // 跑完一个接着看下一个（补跑几天时不用每天等一分钟）。
          if (!stopped) kick()
        })
      return run
    }

    async function tick() {
      if (running || probing || stopped) return
      const live = options.hub.scope(principal)
      if (!live || live.clock !== clock) {
        stopScope()
        return
      }
      probing = true
      try {
        const now = clock.now()
        const days = recentTradingDays(beijingDate(now)).reverse()
        // 界面上的「在等什么」只写最新那个没跑的日子：补跑的老日子取不到（存档里本来就没有）就跳过，不一直挂在那里。
        let next: Waiting | null = null
        let first = true
        // 存档补满了没有（最近一个收了盘的交易日存够 BAR_LIMIT 根）：补满以后，之前按残缺历史算过的日子各重算一次（refill）。
        // 没补满时不重算：回补每天多一天，跟着重算会一天跑好几遍。只在有要看的日子时问一次。
        let full: boolean | null = null
        const archiveFull = async (source: ResearchSource) => {
          if (full !== null) return full
          const latest = latestClosedDay(now)
          const probe = latest ? await probeDay(source, latest, controller.signal) : null
          full = probe !== null && probe.state === 'ready' && probe.have >= BAR_LIMIT
          return full
        }
        for (const date of days) {
          const entry = settled[date]
          const short = !!entry && entry.status !== 'failed' && entry.history !== undefined && entry.history < BAR_LIMIT
          if (autoDone(date) && !short) continue
          const refill = autoDone(date)
          const newest = first && !refill
          if (!refill) first = false
          if (now < runAfter(date)) {
            if (newest) next = { date, reason: 'close' }
            continue
          }
          const picked = pick()
          if (!picked) {
            if (refill) continue
            next = { date, reason: 'source' }
            break
          }
          if (refill && !(await archiveFull(picked.source).catch(() => false))) continue
          const ready = await probeDay(picked.source, date, controller.signal).catch((error: unknown): Probe => ({
            state: 'data',
            detail: error instanceof Error ? error.message : String(error),
          }))
          if (stopped || running) return
          if (refill) {
            if (ready.state === 'ready' && ready.have > (entry?.history ?? BAR_LIMIT)) {
              waiting = next
              launch(date, 'refill')
              return
            }
            continue
          }
          if (ready.state !== 'ready') {
            if (newest)
              next =
                ready.state === 'history'
                  ? { date, reason: 'history', have: ready.have, need: NEED_HISTORY }
                  : { date, reason: 'data', detail: ready.detail }
            continue
          }
          waiting = next
          launch(date, date === beijingDate(now) ? 'schedule' : 'catchUp')
          return
        }
        waiting = next
      } finally {
        probing = false
      }
    }

    function kick() {
      if (running || probing || stopped) return
      checked = tick()
    }
    const stopTimer = clock.every(MINUTE, kick)
    function stopScope() {
      if (stopped) return
      stopped = true
      stopTimer()
      controller.abort()
      scopes.delete(principal)
    }

    const scope: PipelineScope = {
      state() {
        // 补跑是新的日子先跑，按开始时刻排的话最老的那天在最上面：给界面的按交易日排，新的在前，同一天后跑的在前。
        const sorted = [...runs].sort((a, b) =>
          a.date === b.date ? b.startedAt - a.startedAt : a.date < b.date ? 1 : -1,
        )
        const success = sorted.find((run) => run.status === 'done' || run.status === 'partial')
        return {
          source: pick()?.id ?? null,
          running,
          lastSuccess:
            success && success.endedAt !== null
              ? { date: success.date, endedAt: success.endedAt, status: success.status as 'done' | 'partial' }
              : null,
          waiting: running ? null : waiting,
          checking: probing,
          runs: sorted,
        }
      },
      start(date) {
        if (stopped) return { ok: false, error: 'closed' }
        if (running || probing) return { ok: false, error: 'busy' }
        const now = clock.now()
        const day = date ?? latestClosedDay(now)
        const floor = beijingDate(now - (KEEP_DAYS - 1) * DAY)
        if (!day || !isTradingDay(day, 'cn') || now < runAfter(day) || day < floor)
          return { ok: false, error: 'invalid_date' }
        return { ok: true, run: launch(day, 'manual') }
      },
      enriched(date) {
        const cached = memory.get(date)
        if (cached || !folder) return cached ?? null
        const path = join(folder, `${date}.json.gz`)
        if (!existsSync(path)) return null
        try {
          const file = JSON.parse(gunzipSync(readFileSync(path)).toString('utf8')) as EnrichedFile
          return file.version === ENRICHED_VERSION ? file : null
        } catch (error) {
          options.log?.(`盘后管道：${date} 的增强表读不出来`, error)
          return null
        }
      },
      ready: () => checked,
      idle: async () => {
        await Promise.allSettled([checked, working])
      },
      stop: stopScope,
    }
    kick()
    return scope
  }

  return {
    of(principal) {
      const live = options.hub.scope(principal)
      if (!live) {
        scopes.get(principal)?.scope.stop()
        return null
      }
      const existing = scopes.get(principal)
      if (existing && existing.clock === live.clock) return existing.scope
      existing?.scope.stop()
      const scope = open(principal, live.clock)
      scopes.set(principal, { clock: live.clock, scope })
      return scope
    },
    async close() {
      const open = [...scopes.values()].map(({ scope }) => scope)
      for (const scope of open) scope.stop()
      scopes.clear()
      let timer: ReturnType<typeof setTimeout> | undefined
      const limit = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, 3000)
      })
      await Promise.race([Promise.all(open.map((scope) => scope.idle())), limit])
      clearTimeout(timer)
    },
  }
}
