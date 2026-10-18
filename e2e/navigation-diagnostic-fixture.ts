// 临时旁观夹具：仅用于原 analysis-empty。不得用本文件修改页面、等待条件或测试预算。
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { performance } from 'node:perf_hooks'
import { test as base, type CDPSession, type Page, type TestInfo } from '@playwright/test'

const TYPES = new Set(['Document', 'Script', 'Stylesheet'])
const METRICS = new Set(['Timestamp', 'TaskDuration', 'ScriptDuration', 'LayoutDuration', 'RecalcStyleDuration'])
const LIMIT = 12000
const round = (n: number) => Math.round(n * 1000) / 1000

export function pathOnly(value: string): string {
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.pathname : '[non-http]'
  } catch {
    return '[invalid-url]'
  }
}

type RequestRow = {
  request: number
  loader: number | null
  frame: number | null
  mainFrame: boolean
  type: string
  path: string
  beginNodeMs: number
  beginCdpSeconds: number
  responseCdpSeconds?: number
  status?: number
  fromDiskCache?: boolean
  fromServiceWorker?: boolean
  endCdpSeconds?: number
  endNodeMs?: number
  encodedBytes?: number
  outcome: 'pending' | 'finished' | 'failed' | 'canceled' | 'superseded'
}
type Lifecycle = { frame: number | null; loader: number | null; name: string; cdpSeconds: number; nodeMs: number }
type FrameEvent = { frame: { id: string; parentId?: string; loaderId: string; url: string } }
type BeginEvent = {
  requestId: string
  loaderId: string
  frameId?: string
  type: string
  timestamp: number
  request: { url: string }
}
type ResponseEvent = {
  requestId: string
  timestamp: number
  response: { status: number; fromDiskCache?: boolean; fromServiceWorker?: boolean }
}

export function createRecorder(start = performance.now()) {
  const frames = new Map<string, number>()
  const loaders = new Map<string, number>()
  const active = new Map<string, RequestRow>()
  let mainFrame = ''
  let previousBeat = start
  const data = {
    schema: 'analysis-empty-navigation-diagnostic-v1',
    targetTitle: 'analysis-empty',
    requests: [] as RequestRow[],
    navigations: [] as { frame: number | null; loader: number | null; path: string; nodeMs: number }[],
    lifecycle: [] as Lifecycle[],
    heartbeat: [] as { nodeMs: number; intervalMs: number; overOneSecondMs: number }[],
    performance: [] as { sentNodeMs: number; receivedNodeMs: number; metrics: Record<string, number> }[],
    observerErrors: {} as Record<string, number>,
    ignoredResourceCount: 0,
    droppedRecords: 0,
  }
  function id(map: Map<string, number>, raw?: string) {
    if (!raw) return null
    if (!map.has(raw)) map.set(raw, map.size + 1)
    return map.get(raw)!
  }
  function add<T>(rows: T[], value: T) {
    if (rows.length < LIMIT) rows.push(value)
    else data.droppedRecords++
  }
  const elapsed = (now: number) => round(now - start)
  return {
    data,
    setMainFrame(raw: string) {
      mainFrame = raw
      id(frames, raw)
    },
    frame(event: FrameEvent, now: number) {
      if (event.frame.parentId) return
      mainFrame = event.frame.id
      add(data.navigations, {
        frame: id(frames, mainFrame),
        loader: id(loaders, event.frame.loaderId),
        path: pathOnly(event.frame.url),
        nodeMs: elapsed(now),
      })
    },
    lifecycle(event: { frameId: string; loaderId: string; name: string; timestamp: number }, now: number) {
      if (event.frameId !== mainFrame) return
      // 只保留固定生命周期名称，避免自由文本混入诊断文件。
      if (
        !['init', 'DOMContentLoaded', 'load', 'firstContentfulPaint', 'networkAlmostIdle', 'networkIdle'].includes(
          event.name,
        )
      )
        return
      add(data.lifecycle, {
        frame: id(frames, event.frameId),
        loader: id(loaders, event.loaderId),
        name: event.name,
        cdpSeconds: event.timestamp,
        nodeMs: elapsed(now),
      })
    },
    begin(event: BeginEvent, now: number) {
      if (!TYPES.has(event.type)) {
        data.ignoredResourceCount++
        return
      }
      const previous = active.get(event.requestId)
      if (previous) previous.outcome = 'superseded'
      if (data.requests.length >= LIMIT) {
        data.droppedRecords++
        active.delete(event.requestId)
        return
      }
      const row: RequestRow = {
        request: data.requests.length + 1,
        loader: id(loaders, event.loaderId),
        frame: id(frames, event.frameId),
        mainFrame: event.frameId === mainFrame,
        type: event.type,
        path: pathOnly(event.request.url),
        beginNodeMs: elapsed(now),
        beginCdpSeconds: event.timestamp,
        outcome: 'pending',
      }
      data.requests.push(row)
      active.set(event.requestId, row)
    },
    response(event: ResponseEvent) {
      const row = active.get(event.requestId)
      if (!row) return
      row.responseCdpSeconds = event.timestamp
      row.status = event.response.status
      row.fromDiskCache = event.response.fromDiskCache === true
      row.fromServiceWorker = event.response.fromServiceWorker === true
    },
    finish(event: { requestId: string; timestamp: number; encodedDataLength: number }, now: number) {
      const row = active.get(event.requestId)
      if (!row) return
      row.endCdpSeconds = event.timestamp
      row.endNodeMs = elapsed(now)
      row.encodedBytes = event.encodedDataLength
      row.outcome = 'finished'
      active.delete(event.requestId)
    },
    fail(event: { requestId: string; timestamp: number; canceled?: boolean }, now: number) {
      const row = active.get(event.requestId)
      if (!row) return
      row.endCdpSeconds = event.timestamp
      row.endNodeMs = elapsed(now)
      row.outcome = event.canceled ? 'canceled' : 'failed'
      active.delete(event.requestId)
    },
    beat(now: number) {
      add(data.heartbeat, {
        nodeMs: elapsed(now),
        intervalMs: round(now - previousBeat),
        overOneSecondMs: round(Math.max(0, now - previousBeat - 1000)),
      })
      previousBeat = now
    },
    startHeartbeat(now: number) {
      previousBeat = now
    },
    metrics(sent: number, received: number, values: { name: string; value: number }[]) {
      const metrics: Record<string, number> = {}
      for (const entry of values)
        if (METRICS.has(entry.name) && Number.isFinite(entry.value)) metrics[entry.name] = entry.value
      add(data.performance, { sentNodeMs: elapsed(sent), receivedNodeMs: elapsed(received), metrics })
    },
    error(stage: string) {
      data.observerErrors[stage] = (data.observerErrors[stage] ?? 0) + 1
    },
    summary(stop: number) {
      const outcomes: Record<string, number> = {}
      for (const row of data.requests) outcomes[row.outcome] = (outcomes[row.outcome] ?? 0) + 1
      return {
        observedDurationMs: elapsed(stop),
        selectedRequests: data.requests.length,
        requestOutcomes: outcomes,
        mainFrameNavigations: data.navigations.length,
        lifecycleRecords: data.lifecycle.length,
        heartbeatRecords: data.heartbeat.length,
        performanceSamples: data.performance.length,
        pendingIsNotFailure: true,
      }
    },
  }
}

// 导出仅用于无浏览器自检；真实接入应使用下方同一test对象。
export async function navigationPageFixture(
  { page }: { page: Page },
  use: (page: Page) => Promise<void>,
  testInfo: TestInfo,
) {
  if (testInfo.title !== 'analysis-empty') {
    await use(page)
    return
  }
  const startedAt = performance.now()
  const recorder = createRecorder(startedAt)
  let session: CDPSession | undefined
  let timer: ReturnType<typeof setInterval> | undefined
  let stopped = false
  let inFlight = false
  let metricsEnabled = false
  let setupComplete = false
  let setupDurationMs = 0
  type CdpEventName = Parameters<CDPSession['on']>[0]
  type CdpListener = Parameters<CDPSession['off']>[1]
  const handlers: [CdpEventName, CdpListener][] = []
  const listen = <T>(name: CdpEventName, handler: (event: T) => void) => {
    handlers.push([name, handler])
    session!.on(name, handler)
  }
  const tick = () => {
    recorder.beat(performance.now())
    if (!session || !metricsEnabled || inFlight || stopped) return
    const sent = performance.now()
    inFlight = true
    void session
      .send('Performance.getMetrics')
      .then((reply) => {
        if (!stopped) recorder.metrics(sent, performance.now(), reply.metrics)
      })
      .catch(() => {
        if (!stopped) recorder.error('metrics')
      })
      .finally(() => {
        inFlight = false
      })
  }
  try {
    try {
      session = await page.context().newCDPSession(page)
      listen('Page.frameNavigated', (e: FrameEvent) => recorder.frame(e, performance.now()))
      listen('Page.lifecycleEvent', (e: { frameId: string; loaderId: string; name: string; timestamp: number }) =>
        recorder.lifecycle(e, performance.now()),
      )
      listen('Network.requestWillBeSent', (e: BeginEvent) => recorder.begin(e, performance.now()))
      listen('Network.responseReceived', (e: ResponseEvent) => recorder.response(e))
      listen('Network.loadingFinished', (e: { requestId: string; timestamp: number; encodedDataLength: number }) =>
        recorder.finish(e, performance.now()),
      )
      listen('Network.loadingFailed', (e: { requestId: string; timestamp: number; canceled?: boolean }) =>
        recorder.fail(e, performance.now()),
      )
      await session.send('Page.enable')
      const tree = await session.send('Page.getFrameTree')
      recorder.setMainFrame(tree.frameTree.frame.id)
      await session.send('Page.setLifecycleEventsEnabled', { enabled: true })
      await session.send('Network.enable')
      await session.send('Performance.enable')
      metricsEnabled = true
      setupComplete = true
      recorder.startHeartbeat(performance.now())
      timer = setInterval(tick, 1000)
      timer.unref()
    } catch {
      recorder.error('setup')
    } finally {
      setupDurationMs = round(performance.now() - startedAt)
    }
    await use(page)
  } finally {
    stopped = true
    if (timer) clearInterval(timer)
    const stoppedAt = performance.now()
    const snapshot = {
      ...recorder.data,
      summary: recorder.summary(stoppedAt),
      observer: {
        setupComplete,
        setupDurationMs,
        metricsInFlightAtStop: inFlight,
        detach: session ? 'requested-not-awaited' : 'not-attached',
      },
      testOutcome: testInfo.status ?? 'unknown',
      limits: [
        'Read-only observation adds overhead; it does not establish root cause.',
        'Times are Node monotonic ms or native CDP seconds; page Date.now is not used.',
        'Pending requests have no invented completion; metrics may reset across navigation.',
        'Selected Document/Script/Stylesheet completion does not prove all load-relevant resources completed; Image/Font and others are omitted. Correlate native trace.',
        'CDP setup awaits consume the unchanged test budget; setupDurationMs is measured and zero perturbation is not claimed.',
        'No Node lane HTTP timing, application readiness values, headers, bodies, initScript params, or screenshot are collected.',
      ],
    }
    // detach不能拖延或替换原测试错误；不等挂起的metrics，也不关闭page/context。
    if (session) {
      for (const [name, handler] of handlers) session.off(name, handler)
      void session.detach().catch(() => {})
    }
    try {
      const output = testInfo.outputPath('navigation-diagnostic.json')
      mkdirSync(dirname(output), { recursive: true })
      writeFileSync(output, JSON.stringify(snapshot, null, 2) + '\n')
    } catch {
      // 采证失败不能覆盖原测试结论；输出失败时仅给固定提示，不打印潜在敏感异常。
      console.error('[navigation-diagnostic] output-write-failed')
    }
  }
}

export const test = base.extend({ page: navigationPageFixture })
