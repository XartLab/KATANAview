// SPDX-License-Identifier: AGPL-3.0-only
// A 股数据源的「重新检测」（#2784，TSP T05）：对能力路由里的一个数据源，逐个数据集真的取一次，记下结果、耗时与错误原文，留最近若干条检测日志。
// 检测在本机服务里跑，前端只发「检测」、读结果（不直连数据源，不变量见 docs/architecture/local-service.md）。
// 思路照 TSP 的能力探测（shy3130/tick-stock-panel，MIT，读自 ef7a9c9c6f3cd50211cf0760cc628715145939b5：backend/app/data_providers/capabilities.py
// 的能力注册表、capability_set.py 的 CapabilityLimits{rpm, batch}、frontend/src/pages/settings/Keys.tsx 的「重新检测」）。TSP 按档位推断能力，
// 只在保存 Key 时探一次、不记逐项结果；这里逐数据集真取：行 = 数据集，列 = 能力 / 耗时 / 上次成功，失败的那一格带错误原文与建议。代码自己写，没照搬 Python。
// A 股特有：实时行情与五档在非交易时段只验连通（取到一次快照就算通），结果里标出来，不把「收盘后没有新跳动」当成失败。

import { readFileSync } from 'node:fs'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { inSession } from '@katanaview/market/cn-board-intraday'
import { textOf, type Message, type Text } from '@katanaview/market/wire/message'
import { WireError, type Reason } from '@katanaview/market/wire/protocol'
import type { ServiceClock } from '@katanaview/market/wire/clock'
import { isTradingDay, localClock } from '@katanaview/market/rules'
import {
  ASHARE_CAPABILITIES,
  CAPABILITY_LABELS,
  MINUTE_INTERVALS,
  type AshareCapabilityId,
  type AshareProvider,
  type AshareProviderSource,
  type ProbeLimits,
} from './routing.ts'

/** 没写 sample 的源拿贵州茅台试：沪市主板、上市久、有除权，几家上游都有它。 */
export const PROBE_SAMPLE = '600519.XSHG'
/**
 * 一项检测最多等多久：请求口的默认超时 15 秒（../http.ts）加上最慢的请求口排队（新浪 5 秒加 1 秒抖动，index.ts），约 21 秒，取 30 秒。
 * 品种目录走通达信盘后包，请求口的超时是 90 秒（index.ts 的 tdxProvider），单给 100 秒。
 */
export const PROBE_TIMEOUT_MS = 30_000
export const DIRECTORY_TIMEOUT_MS = 100_000
/** 检测日志留最近几条：一次检测最多 8 行（七项能力加龙虎榜），200 条约是近 25 次；设置页一次画得下（另有的写出条数）。 */
export const PROBE_LOG_LIMIT = 200

export type ProbeOutcome = 'ok' | 'failed'

/** 一项检测的结果。error 是取数抛出的原文（不翻，同线上错误帧的 message）；hint 是建议。 */
export type ProbeResult = {
  dataset: string
  outcome: ProbeOutcome
  /** 开始取的时刻（毫秒 epoch）。 */
  at: number
  /** 耗时（毫秒）。 */
  ms: number
  /** 只验了连通（非交易时段的实时行情与五档）。 */
  connectivityOnly?: true
  /** 取到了什么（「5 根日K」）。 */
  detail?: Text
  error?: string
  hint?: Message
}

export type ProbeLogEntry = ProbeResult & { label: Text }

export type ProbeRow = {
  id: string
  label: Text
  /** 这个源声明了这项数据；没声明的不检测，reason 写为什么。 */
  supported: boolean
  reason?: Reason
  limits: ProbeLimits
  last: ProbeResult | null
  /** 上次成功的时刻；从没成功过是 null。 */
  lastOkAt: number | null
}

export type ProbeReport = {
  source: string
  name: Text
  sample: string
  running: boolean
  /** 上一次检测跑完的时刻；没检测过是 null。 */
  checkedAt: number | null
  rows: ProbeRow[]
  /** 新的在前，最多 PROBE_LOG_LIMIT 条。 */
  log: ProbeLogEntry[]
}

/** 检测结果的存取：每个源一份（最近一次每行的结果、每行上次成功、日志）。 */
export type ProbeMemory = {
  results: Map<string, ProbeResult>
  lastOk: Map<string, number>
  log: ProbeLogEntry[]
  checkedAt: number | null
}

/**
 * 能检测的源：能力路由里的 AshareProvider，或只有数据集检测的源（按配置接的数据源，custom/probe-targets.ts）。
 * datasetsOnly 的源不列六项能力，只列它自带的检测（probes）。
 */
export type ProbeTarget = AshareProvider & { datasetsOnly?: boolean }

export const emptyMemory = (): ProbeMemory => ({ results: new Map(), lastOk: new Map(), log: [], checkedAt: null })

const NO_LIMITS: ProbeLimits = { rpm: null, batch: null }

const notDeclared = (provider: AshareProvider, label: Message): Reason => ({
  code: 'source_unsupported',
  text: /*i18n*/ {
    id: 'service.ashare.probe.notDeclared',
    message: '{source} 不提供{capability}',
    values: { source: provider.name, capability: label },
  },
})

/** A 股现在在不在连续竞价时段（交易日、北京时间 09:30–11:30、13:00–15:00）。 */
export function ashareTrading(now: number): boolean {
  return isTradingDay(localClock(now, 'Asia/Shanghai').date, 'cn') && inSession(now)
}

const reasonOf = (error: unknown): Reason | undefined => (error instanceof WireError ? error.reason : undefined)

/** 取不到时给一句建议：按原因码与错误的样子分几类，认不出的让人看原文。 */
export function hintFor(error: unknown): Message {
  const code = reasonOf(error)?.code
  const name = error instanceof Error ? error.name : ''
  const text = error instanceof Error ? error.message : String(error)
  if (name === 'TimeoutError' || code === 'timeout' || name === 'ProbeTimeout')
    return /*i18n*/ {
      id: 'service.ashare.probe.hint.timeout',
      message: '上游没有及时回应：稍后再检测；总是超时就看「设置 › 网络」的代理',
    }
  if (code === 'not_configured')
    return /*i18n*/ {
      id: 'service.ashare.probe.hint.config',
      message: '这个数据源还没配好：照错误原文补上配置（路径、token、桥地址）再检测',
    }
  if (/\b429\b|rate.?limit|限频|熔断|暂停到/i.test(text))
    return /*i18n*/ {
      id: 'service.ashare.probe.hint.rate',
      message: '被上游限频了：过一两分钟再检测，别连着点',
    }
  if (/\b(403|451)\b/.test(text))
    return /*i18n*/ {
      id: 'service.ashare.probe.hint.blocked',
      message: '上游拒绝了这台电脑的请求：换个网络或在「设置 › 网络」里配代理',
    }
  if (/\b5\d\d\b/.test(text))
    return /*i18n*/ {
      id: 'service.ashare.probe.hint.upstream',
      message: '上游自己出错了（5xx）：多半是暂时的，过几分钟再检测',
    }
  if (code === 'source_unsupported' || (error instanceof WireError && error.code === 'unsupported'))
    return /*i18n*/ {
      id: 'service.ashare.probe.hint.unsupported',
      message: '这个数据源给不了样本品种的这项数据：在上面把这项数据换给别的数据源',
    }
  return /*i18n*/ {
    id: 'service.ashare.probe.hint.other',
    message: '看错误原文；一直失败就检查这个数据源的配置与网络，或把这项数据换给别的数据源',
  }
}

class ProbeTimeout extends Error {
  constructor(ms: number) {
    super(`no data within ${ms} ms`)
    this.name = 'ProbeTimeout'
  }
}

/** 订阅类的检测：等第一次推送；超时或取消就退订并抛错。 */
function firstPush<T>(
  subscribe: (resolve: (value: T) => void, reject: (error: unknown) => void) => () => void,
  ms: number,
  signal: AbortSignal,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let stop: (() => void) | null = null
    let done = false
    const finish = (run: () => void) => {
      if (done) return
      done = true
      clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
      // 退订放到下一拍：有的源在订阅的那一刻同步推第一份，那时 stop 还没拿到。
      queueMicrotask(() => stop?.())
      run()
    }
    const timer = setTimeout(() => finish(() => reject(new ProbeTimeout(ms))), ms)
    const onAbort = () => finish(() => reject(signal.reason))
    signal.addEventListener('abort', onAbort)
    try {
      stop = subscribe(
        (value) => finish(() => resolve(value)),
        (error) => finish(() => reject(error)),
      )
      if (done) queueMicrotask(() => stop?.())
    } catch (error) {
      finish(() => reject(error))
    }
  })
}

/** 一项能力真取一次：回取到了什么；取不到抛错。 */
async function runCapability(
  capability: AshareCapabilityId,
  source: AshareProviderSource,
  provider: AshareProvider,
  sample: string,
  trading: boolean,
  signal: AbortSignal,
): Promise<{ detail: Text; connectivityOnly?: true }> {
  const missing = () => new WireError('unsupported', `provider ${provider.id} has no method for ${capability}`)
  switch (capability) {
    case 'directory': {
      if (!source.directory) throw missing()
      const found = await source.directory()
      if (found.instruments.length === 0) throw new Error('directory is empty')
      return {
        detail: /*i18n*/ {
          id: 'service.ashare.probe.detail.directory',
          message: '{count} 只品种',
          values: { count: found.instruments.length },
        },
      }
    }
    case 'bars.daily':
    case 'bars.minute': {
      if (!source.feed) throw missing()
      const interval =
        capability === 'bars.daily'
          ? 'D'
          : (MINUTE_INTERVALS.find((item) => !provider.intervals || provider.intervals.includes(item)) ?? 'M1')
      const bars = await source.feed.getBars({ symbol: sample, interval, limit: 5, signal })
      if (bars.length === 0) throw new Error(`no ${interval} bars for ${sample}`)
      return {
        detail: /*i18n*/ {
          id: 'service.ashare.probe.detail.bars',
          message: '{count} 根 {interval}',
          values: { count: bars.length, interval },
        },
      }
    }
    case 'adjustFactors': {
      if (!source.factors) throw missing()
      const factors = await source.factors(sample, signal)
      return {
        detail: /*i18n*/ {
          id: 'service.ashare.probe.detail.factors',
          message: '{count} 条因子',
          values: { count: factors.length },
        },
      }
    }
    case 'quotes': {
      const subscribe = source.subscribeQuotes
      if (!subscribe) throw missing()
      const quotes = await firstPush<number>(
        (resolve) =>
          subscribe([sample], (map) => {
            if (map.size > 0) resolve(map.size)
          }),
        PROBE_TIMEOUT_MS,
        signal,
      )
      return trading
        ? {
            detail: /*i18n*/ {
              id: 'service.ashare.probe.detail.quotes',
              message: '{count} 只的快照',
              values: { count: quotes },
            },
          }
        : {
            detail: /*i18n*/ { id: 'service.ashare.probe.detail.offHours', message: '非交易时段，只验连通' },
            connectivityOnly: true,
          }
    }
    case 'depth5': {
      const depth = source.subscribeDepth ?? source.feed?.subscribeDepth
      if (!depth) throw missing()
      const levels = await firstPush<number>(
        (resolve, reject) =>
          depth(
            { symbol: sample },
            (update) => resolve(Math.max(update.bids.length, update.asks.length)),
            (live, message) => {
              if (!live && message !== undefined) reject(new Error(textOf(message)))
            },
          ),
        PROBE_TIMEOUT_MS,
        signal,
      )
      return trading
        ? {
            detail: /*i18n*/ {
              id: 'service.ashare.probe.detail.depth',
              message: '{count} 档',
              values: { count: levels },
            },
          }
        : {
            detail: /*i18n*/ { id: 'service.ashare.probe.detail.offHours', message: '非交易时段，只验连通' },
            connectivityOnly: true,
          }
    }
    case 'financials': {
      if (!source.financials) throw missing()
      const table = await source.financials({ symbol: sample }, signal)
      if (table.rows.length === 0) throw new Error(`no financial reports for ${sample}`)
      return {
        detail: /*i18n*/ {
          id: 'service.ashare.probe.detail.financials',
          message: '{count} 期报表',
          values: { count: table.rows.length },
        },
      }
    }
  }
}

/** 给定时间上限跑一项：超时抛 ProbeTimeout。 */
async function within<T>(ms: number, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new ProbeTimeout(ms)
      controller.abort(error)
      reject(error)
    }, ms)
  })
  try {
    return await Promise.race([run(controller.signal), timeout])
  } finally {
    clearTimeout(timer)
  }
}

const errorText = (error: unknown): string => {
  const text = error instanceof Error ? error.message : String(error)
  return text === '' ? (error instanceof Error ? error.name : 'error') : text.slice(0, 2000)
}

/** 检测表的行：六项能力在前（顺序同设置页），再接这个源自带的检测。 */
export function probeRows(provider: ProbeTarget, memory: ProbeMemory): ProbeRow[] {
  const capabilityRows = (provider.datasetsOnly ? [] : ASHARE_CAPABILITIES).map((id): ProbeRow => {
    const label = CAPABILITY_LABELS[id]
    const supported = provider.provides.includes(id)
    const pending = supported ? (provider.unavailable?.(id) ?? null) : null
    return {
      id,
      label,
      supported,
      ...(supported ? (pending ? { reason: pending } : {}) : { reason: notDeclared(provider, label) }),
      limits: provider.limits?.[id] ?? NO_LIMITS,
      last: memory.results.get(id) ?? null,
      lastOkAt: memory.lastOk.get(id) ?? null,
    }
  })
  const extraRows = (provider.probes ?? []).map((extra): ProbeRow => ({
    id: extra.id,
    label: extra.label,
    supported: true,
    limits: extra.limits ?? NO_LIMITS,
    last: memory.results.get(extra.id) ?? null,
    lastOkAt: memory.lastOk.get(extra.id) ?? null,
  }))
  return [...capabilityRows, ...extraRows]
}

/**
 * 跑一次检测：声明了的能力与自带的检测逐个串行取（同一个源的请求口本来就排队，并发只会互相等），每项记结果、追加一条日志。
 * 没声明的不取；声明了没就绪的照样取一次（原因就是它抛出来的错误原文）。memory 原地更新。
 */
export async function runProbe(
  provider: ProbeTarget,
  memory: ProbeMemory,
  options: { clock: ServiceClock; open: () => AshareProviderSource },
): Promise<void> {
  const now = () => options.clock.now()
  const sample = provider.sample ?? PROBE_SAMPLE
  const trading = ashareTrading(now())
  let source: AshareProviderSource | null = null
  const record = (id: string, label: Text, result: ProbeResult) => {
    memory.results.set(id, result)
    if (result.outcome === 'ok') memory.lastOk.set(id, result.at)
    memory.log.unshift({ ...result, label })
    if (memory.log.length > PROBE_LOG_LIMIT) memory.log.length = PROBE_LOG_LIMIT
  }
  const attempt = async (
    id: string,
    label: Text,
    ms: number,
    run: (signal: AbortSignal) => Promise<{ detail: Text; connectivityOnly?: true }>,
  ) => {
    const at = now()
    const started = performance.now()
    try {
      const got = await within(ms, run)
      record(id, label, {
        dataset: id,
        outcome: 'ok',
        at,
        ms: Math.round(performance.now() - started),
        detail: got.detail,
        ...(got.connectivityOnly ? { connectivityOnly: true as const } : {}),
      })
    } catch (error) {
      record(id, label, {
        dataset: id,
        outcome: 'failed',
        at,
        ms: Math.round(performance.now() - started),
        error: errorText(error),
        hint: hintFor(error),
      })
    }
  }
  for (const capability of ASHARE_CAPABILITIES) {
    if (!provider.provides.includes(capability)) continue
    await attempt(
      capability,
      CAPABILITY_LABELS[capability],
      capability === 'directory' ? DIRECTORY_TIMEOUT_MS : PROBE_TIMEOUT_MS,
      async (signal) => {
        // 没就绪的源（缺路径、桥没连上）open 也可能抛：算进这一项的失败，原文照写。
        const unavailable = provider.unavailable?.(capability) ?? null
        if (unavailable) throw new WireError('source_error', textOf(unavailable.text), unavailable)
        source ??= options.open()
        return runCapability(capability, source, provider, sample, trading, signal)
      },
    )
  }
  for (const extra of provider.probes ?? [])
    await attempt(extra.id, extra.label, extra.timeoutMs ?? PROBE_TIMEOUT_MS, async (signal) => ({
      detail: await extra.run(signal),
    }))
  memory.checkedAt = now()
}

// ---- 每个源一份结果，落盘 ----

export type AshareProbe = {
  /** 能检测的源（内置在前，同能力路由的候选顺序）。 */
  sources(): { id: string; name: Text }[]
  /** 这个源现在的检测表；没有这个源是 null。 */
  report(id: string): ProbeReport | null
  /** 检测一次，跑完回检测表；同一个源正在检测时等那一次，不另起一次。没有这个源是 null。 */
  run(id: string): Promise<ProbeReport | null>
}

type StoredMemory = {
  results: ProbeResult[]
  lastOk: Record<string, number>
  log: ProbeLogEntry[]
  checkedAt: number | null
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** 读回存下的检测结果：形状不对的那一个源整份丢掉（重新检测就有），不拼凑。 */
function decodeMemory(value: unknown): ProbeMemory | null {
  if (!isRecord(value) || !Array.isArray(value.results) || !Array.isArray(value.log) || !isRecord(value.lastOk))
    return null
  const results = value.results as ProbeResult[]
  if (!results.every((item) => isRecord(item) && typeof item.dataset === 'string' && typeof item.at === 'number'))
    return null
  const log = (value.log as ProbeLogEntry[])
    .filter((item) => isRecord(item) && typeof item.dataset === 'string' && typeof item.at === 'number')
    .slice(0, PROBE_LOG_LIMIT)
  const lastOk = new Map(
    Object.entries(value.lastOk).filter((entry): entry is [string, number] => typeof entry[1] === 'number'),
  )
  return {
    results: new Map(results.map((item) => [item.dataset, item])),
    lastOk,
    log,
    checkedAt: typeof value.checkedAt === 'number' ? value.checkedAt : null,
  }
}

const encodeMemory = (memory: ProbeMemory): StoredMemory => ({
  results: [...memory.results.values()],
  lastOk: Object.fromEntries(memory.lastOk),
  log: memory.log,
  checkedAt: memory.checkedAt,
})

/**
 * 检测的服务：结果按源 id 记，有数据目录就存在 ashare/probe.json（重启后日志还在），没有只在内存里。
 * 启动时同步读一次（最多几百条日志，几十 KiB）；文件坏了当没有、记一条日志。写先写临时文件再改名（同 routing.ts）。
 */
export function createAshareProbe(options: {
  providers: () => readonly ProbeTarget[]
  clock: ServiceClock
  dataDir?: string
  /** 存在数据目录下的哪个文件（相对路径）；不给是 ashare/probe.json。 */
  file?: string
  log?: (message: string, error?: unknown) => void
}): AshareProbe {
  const file = options.dataDir ? join(options.dataDir, options.file ?? join('ashare', 'probe.json')) : null
  const folder = file ? dirname(file) : null
  const memories = new Map<string, ProbeMemory>()
  if (file) {
    try {
      const stored: unknown = JSON.parse(readFileSync(file, 'utf8'))
      if (isRecord(stored))
        for (const [id, value] of Object.entries(stored)) {
          const memory = decodeMemory(value)
          if (memory) memories.set(id, memory)
        }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
        options.log?.('A 股数据源的检测记录读不出来，从空的开始', error)
    }
  }
  const running = new Map<string, Promise<void>>()
  const opened = new WeakMap<ProbeTarget, AshareProviderSource>()
  let writing: Promise<void> = Promise.resolve()
  const save = () => {
    if (!file || !folder) return
    const text = JSON.stringify(Object.fromEntries([...memories].map(([id, memory]) => [id, encodeMemory(memory)])))
    writing = writing
      .then(async () => {
        await mkdir(folder, { recursive: true })
        await writeFile(`${file}.tmp`, text)
        await rename(`${file}.tmp`, file)
      })
      .catch((error: unknown) => options.log?.('A 股数据源的检测记录没存上', error))
  }
  const memoryOf = (id: string) => {
    let memory = memories.get(id)
    if (!memory) memories.set(id, (memory = emptyMemory()))
    return memory
  }
  const find = (id: string) => options.providers().find((provider) => provider.id === id) ?? null
  const report = (id: string): ProbeReport | null => {
    const provider = find(id)
    if (!provider) return null
    const memory = memoryOf(id)
    return {
      source: provider.id,
      name: provider.name,
      sample: provider.sample ?? PROBE_SAMPLE,
      running: running.has(id),
      checkedAt: memory.checkedAt,
      rows: probeRows(provider, memory),
      log: memory.log,
    }
  }
  return {
    sources: () => options.providers().map((provider) => ({ id: provider.id, name: provider.name })),
    report,
    async run(id) {
      const provider = find(id)
      if (!provider) return null
      let job = running.get(id)
      if (!job) {
        job = runProbe(provider, memoryOf(id), {
          clock: options.clock,
          open: () => {
            let source = opened.get(provider)
            if (!source) opened.set(provider, (source = provider.open(options.clock)))
            return source
          },
        }).finally(() => {
          running.delete(id)
          save()
        })
        running.set(id, job)
      }
      await job
      return report(id)
    },
  }
}
