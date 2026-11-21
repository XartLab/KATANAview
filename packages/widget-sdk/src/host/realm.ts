// SPDX-License-Identifier: MIT
//
// 一个部件一个 realm：宿主建 iframe、握手、推上下文、盯心跳，坏了就拆掉；调用方负责销毁。
// 生命周期（一个部件一个 realm、调用方销毁、取消时拒掉挂起的调用并移除 frame）借自 DeepSeek Harness 的 script-realm-iframe
// （deepseek-ai/deepseek-harness，MIT，packages/client/script-realm-iframe，2026-11-15 读）。没有借它的同源 iframe：它的 README 写明
// 「Same-origin access is not hostile-code isolation」；我们的部件是不透明源，读不到父页、cookie 与存储。
import { CallOptions, connect, WindowMessenger, type RemoteProxy } from 'penpal'
import { z } from 'zod/v4'
import { deferred } from '../deferred.ts'
import {
  DEFAULT_LIMITS,
  encodeBootstrap,
  WIDGET_API_VERSION,
  type JsonValue,
  type PlatformCall,
  type PlatformResult,
  type QueryTable,
  type RealmLimits,
  type RealmStop,
  type SetLinkedSymbolResult,
  type StopReason,
  type WidgetClientMethods,
  type WidgetContext,
} from '../protocol.ts'
import { boundedSize, countingMessenger, createRateGate } from './flood.ts'

/** 宿主这头真正做事的接口：realm 把参数验过、数过、挂上取消信号再转给它们。抛出的错回给部件的那次调用。 */
export type HostApi = {
  query(dataset: string, params: Record<string, JsonValue>, signal: AbortSignal): Promise<QueryTable>
  call(call: PlatformCall, signal: AbortSignal): Promise<PlatformResult[PlatformCall['name']]>
  setParams(patch: Record<string, JsonValue>): void
  setLinkedSymbol(symbol: string): SetLinkedSymbolResult
  openPanel(kind: string): void
  askAgent(text: string): void
  resize(height: number): void
}

/** 被拒与出事的记录：宿主写进日志。 */
export type RealmEvent =
  /** 被拒的调用：同一格每秒最多记一条，`count` 是这一秒里一共被拒了几次。 */
  | { type: 'rejected'; method: string; reason: string; count: number }
  | { type: 'csp'; directive: string; blocked: string }
  | { type: 'error'; message: string }
  | { type: 'stopped'; stop: RealmStop }

export type RealmOptions = {
  container: HTMLElement
  /**
   * 部件页的地址（本机服务上 `w-<随机>.localhost:<端口>` 下的页面，页面与 CSP 头由服务端出）。
   * 每个 realm 一个子域名，浏览器按站点分进程：一个部件死循环不拖慢别的部件（决策记录 0053 第 8 条）。
   */
  src: string
  context: WidgetContext
  api: HostApi
  /** iframe 的 title（读屏用）。 */
  title: string
  limits?: Partial<RealmLimits>
  onEvent?: (event: RealmEvent) => void
  /** 这一格被停掉了（部件抛错、心跳超时、消息洪水、握手失败）：宿主写原因、给「重载」。realm 已经拆掉。 */
  onStop: (stop: RealmStop) => void
  /** 测试用：时间源。 */
  now?: () => number
}

export type Realm = {
  /** 新的上下文（部件还没连上时先记着，连上后推）。 */
  update(context: WidgetContext): void
  /** 拆掉：移除 iframe、断开连接、取消挂起的调用。不触发 onStop。可重复调。 */
  destroy(): void
  /** 握手完成（部件调了 hello）后兑现；被停掉或销毁时拒。 */
  readonly ready: Promise<void>
}

const json: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([z.string(), z.number(), z.boolean(), z.null(), z.array(json), z.record(z.string(), json)]),
)
const jsonObject = z.record(z.string(), json)
// 下面这批数字没有实测依据，都是「待定」，在测量票 #2072 里收齐后再定：closes 与 bars 的 count 上限 2000（bars 的另在 #2250）、symbol 64 字、interval 16 字，
// openPanel 的面板种类 64 字、askAgent 的文字 4000 字，report 的 message 2000 字、directive 200 字、blocked 500 字。
const dataset = z.string().regex(/^[a-z]+\.[A-Za-z0-9]+$/)
// closes 与 bars 参数一样：同一个形状，宿主端再各自走自己的取数。
const seriesArgs = z.object({
  symbol: z.string().min(1).max(64),
  interval: z.string().min(1).max(16),
  count: z.number().int().min(2).max(2000),
})
// 品种 id 的长度上限与 panelAction 的 symbol 动作一致（1–32，src/workspace/store.ts）；这里放宽到 64 同 closes，目录里没有的宿主端再拒。
const symbolArg = z.string().min(1).max(64)
const report = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('error'), message: z.string().max(2000) }),
  z.object({ kind: z.literal('csp'), directive: z.string().max(200), blocked: z.string().max(500) }),
])

function randomChannel(): string {
  const bytes = new Uint8Array(12)
  crypto.getRandomValues(bytes)
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** 被拒记录的合并窗口（毫秒）：一秒一条。待定（#2072）。 */
const REJECT_LOG_WINDOW_MS = 1000

export function createWidgetRealm(options: RealmOptions): Realm {
  const limits: RealmLimits = { ...DEFAULT_LIMITS, ...options.limits }
  const { container, api } = options
  const channel = `katana-widget-${randomChannel()}`
  const aborter = new AbortController()
  const ready = deferred<void>()
  // 不被处理的拒绝会报「未处理的 Promise 拒绝」；ready 的使用方可以不接。
  ready.promise.catch(() => {})

  const iframe = container.ownerDocument.createElement('iframe')
  // 只给 allow-scripts：没有 allow-same-origin（源是不透明的，读不到父页、cookie、存储）、allow-top-navigation、allow-popups、allow-forms 等。
  iframe.setAttribute('sandbox', 'allow-scripts')
  iframe.setAttribute('referrerpolicy', 'no-referrer')
  iframe.setAttribute('allow', '')
  iframe.setAttribute('title', options.title)
  iframe.className = 'kc-widget-frame'
  iframe.src = `${options.src}${encodeBootstrap({
    hostOrigin: container.ownerDocument.defaultView?.location.origin ?? '',
    channel,
  })}`

  let context = options.context
  let stopped = false
  let handshook = false
  let pending = 0
  let heartbeat: ReturnType<typeof setInterval> | undefined
  let loadTimer: ReturnType<typeof setTimeout> | undefined
  let handshakeTimer: ReturnType<typeof setTimeout> | undefined
  let loads = 0
  let client: RemoteProxy<WidgetClientMethods> | undefined
  let connectionPromise: Promise<RemoteProxy<WidgetClientMethods>> | undefined
  let destroyConnection: (() => void) | undefined

  const emit = (event: RealmEvent) => options.onEvent?.(event)

  function teardown() {
    if (stopped) return false
    stopped = true
    clearInterval(heartbeat)
    clearTimeout(loadTimer)
    clearTimeout(handshakeTimer)
    // 取消挂起的宿主调用，再断开连接、移除 frame。
    aborter.abort()
    destroyConnection?.()
    iframe.remove()
    return true
  }
  function stop(reason: StopReason, detail: string) {
    if (!teardown()) return
    const stopInfo: RealmStop = { reason, detail }
    emit({ type: 'stopped', stop: stopInfo })
    ready.reject(new Error(detail))
    options.onStop(stopInfo)
  }

  const tooBig = (value: unknown) => boundedSize(value, limits.maxArgBytes) > limits.maxArgBytes

  // 被拒的记录合并：每格每秒一条，写上这一秒里被拒了几次；部件刷被拒的调用冲不掉宿主的日志。
  const clock = options.now ?? Date.now
  let rejectedAt = Number.NEGATIVE_INFINITY
  let suppressed = 0
  function reject(method: string, reason: string) {
    suppressed += 1
    if (clock() - rejectedAt < REJECT_LOG_WINDOW_MS) return
    rejectedAt = clock()
    emit({ type: 'rejected', method, reason, count: suppressed })
    suppressed = 0
  }

  /** 每个宿主方法统一的外壳：停了就拒、数挂起的、验参数、被拒的写记录。 */
  function guarded<A extends unknown[], R>(
    method: string,
    check: (...args: A) => void,
    run: (...args: A) => Promise<R> | R,
  ) {
    return async (...args: A): Promise<R> => {
      if (stopped) throw new Error('widget has stopped')
      try {
        if (!handshook) throw new Error('handshake not finished')
        if (tooBig(args)) throw new Error('arguments too large')
        check(...args)
        if (pending >= limits.maxPending) throw new Error('too many calls in flight')
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        reject(method, reason)
        throw new Error(`host rejected ${method}: ${reason}`, { cause: error })
      }
      pending += 1
      try {
        return await run(...args)
      } finally {
        pending -= 1
      }
    }
  }

  const methods: Record<string, (...args: never[]) => unknown> = {
    hello: guardedHello(),
    report: async (raw: unknown) => {
      const parsed = report.safeParse(raw)
      if (!parsed.success) {
        reject('report', 'malformed report')
        return
      }
      if (parsed.data.kind === 'csp') {
        // 被 CSP 拦下的请求（联网到没声明的域名、本机服务、加载外部脚本……）：只记录，不停。
        emit({ type: 'csp', directive: parsed.data.directive, blocked: parsed.data.blocked })
        return
      }
      emit({ type: 'error', message: parsed.data.message })
      stop('error', parsed.data.message)
    },
    query: guarded(
      'query',
      (name: string, params?: Record<string, JsonValue>) => {
        dataset.parse(name)
        jsonObject.optional().parse(params)
      },
      (name: string, params?: Record<string, JsonValue>) => api.query(name, params ?? {}, aborter.signal),
    ),
    call: guarded(
      'call',
      (name: string, args: unknown) => {
        if (name !== 'closes' && name !== 'bars') throw new Error(`no such platform function: ${name}`)
        seriesArgs.parse(args)
      },
      (name: 'closes' | 'bars', args: unknown) =>
        api.call({ name, args: seriesArgs.parse(args) } satisfies PlatformCall, aborter.signal),
    ),
    setParams: guarded(
      'setParams',
      (patch: Record<string, JsonValue>) => void jsonObject.parse(patch),
      (patch: Record<string, JsonValue>) => api.setParams(patch),
    ),
    setLinkedSymbol: guarded(
      'setLinkedSymbol',
      (symbol: string) => void symbolArg.parse(symbol),
      (symbol: string) => api.setLinkedSymbol(symbol),
    ),
    openPanel: guarded(
      'openPanel',
      (kind: string) => void z.string().min(1).max(64).parse(kind),
      (kind: string) => api.openPanel(kind),
    ),
    askAgent: guarded(
      'askAgent',
      (text: string) => void z.string().min(1).max(4000).parse(text),
      (text: string) => api.askAgent(text),
    ),
    resize: guarded(
      'resize',
      (height: number) => void z.number().min(0).parse(height),
      (height: number) => api.resize(Math.min(Math.ceil(height), limits.maxHeight)),
    ),
  }

  function guardedHello() {
    return async (version: number) => {
      if (stopped) return
      if (version !== WIDGET_API_VERSION) {
        stop('version', `widget speaks protocol ${version}, host speaks ${WIDGET_API_VERSION}`)
        return
      }
      handshook = true
      clearTimeout(handshakeTimer)
      ready.resolve()
      void connectionPromise?.then((proxy) => proxy.update(context))
    }
  }

  // 握手的计时从页面载完算起：载入页面与脚本在忙的机器上可能很慢，那不是部件的错；载完时入口脚本已经跑过，
  // 之后超时没连上才是部件没调 connectHost（或卡住了）。页面载入另有一个宽得多的上限。
  // `load` 再触发一次说明部件把自己导航到了别处：拆掉，不让它带着拿到的数据去别的地址（决策记录 0053「已知的剩余风险」）。
  iframe.addEventListener('load', () => {
    loads += 1
    if (loads > 1) {
      stop('navigated', 'the widget tried to navigate its frame away from the widget page')
      return
    }
    clearTimeout(loadTimer)
    handshakeTimer = setTimeout(() => {
      if (!handshook) stop('handshake', `widget did not connect within ${limits.handshakeMs} ms after its page loaded`)
    }, limits.handshakeMs)
  })
  loadTimer = setTimeout(() => stop('handshake', `widget page did not load within ${limits.loadMs} ms`), limits.loadMs)

  container.append(iframe)
  const remote = iframe.contentWindow
  if (!remote) {
    stop('unavailable', 'the browser gave no window for the iframe')
    return { update: () => {}, destroy: () => {}, ready: ready.promise }
  }
  const gate = createRateGate(limits.floodMessages, limits.floodWindowMs, options.now)
  const counted = countingMessenger(
    new WindowMessenger({
      remoteWindow: remote,
      // 不透明源的消息来源是 'null'：penpal 要求显式写 '*' 才肯往它回消息；收到的消息仍只认这个 iframe 的 window（source 比对）。
      allowedOrigins: ['*'],
    }),
    {
      // 从连接一建就数（握手前也数）：不 hello 的部件照样会被闸住。
      onMessage: () => {
        if (!stopped && gate())
          stop('flood', `more than ${limits.floodMessages} messages within ${limits.floodWindowMs} ms`)
      },
      // 一条消息先量大小再往下交：部件发超大的消息，宿主不去解它，直接拆掉这一格。
      size: (message) => {
        if (stopped) return false
        if (boundedSize(message, limits.maxMessageBytes) > limits.maxMessageBytes) {
          stop('flood', `a message from the widget is larger than ${limits.maxMessageBytes} bytes`)
          return false
        }
        return true
      },
    },
  )
  const connection = connect<WidgetClientMethods>({
    messenger: counted,
    methods: methods as never,
    channel,
  })
  destroyConnection = () => connection.destroy()
  connectionPromise = connection.promise
  connection.promise.then(
    (proxy) => {
      client = proxy
      heartbeat = setInterval(() => {
        // 部件能用 srcdoc 建子框架，子框架里的 RTCPeerConnection 是原版，锁定脚本管不到；只能检测：有子框架就拆（决策记录 0053）。
        // 跨站的子框架同样计入 `window.length`（框架数不受同源限制）。
        if (!stopped && remote.length > 0) {
          stop('subframe', 'the widget created a child frame')
          return
        }
        proxy.ping(new CallOptions({ timeout: limits.heartbeatTimeoutMs })).catch(() => {
          stop('timeout', `no heartbeat reply within ${limits.heartbeatTimeoutMs} ms`)
        })
      }, limits.heartbeatMs)
    },
    (error: unknown) => {
      if (stopped) return
      stop('handshake', error instanceof Error ? error.message : String(error))
    },
  )

  return {
    ready: ready.promise,
    update(next) {
      context = next
      if (!stopped && handshook) void client?.update(next)
    },
    destroy() {
      if (teardown()) ready.reject(new Error('destroyed'))
    },
  }
}
