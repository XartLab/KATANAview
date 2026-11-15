// SPDX-License-Identifier: MIT
import { connect, WindowMessenger, type RemoteProxy } from 'penpal'
import { deferred } from '../deferred'
import {
  BOOTSTRAP_META,
  WIDGET_API_VERSION,
  type HostInternals,
  type WidgetBootstrap,
  type WidgetClientMethods,
  type WidgetContext,
  type WidgetHost,
  type WidgetReport,
} from '../protocol'

// 部件这一头（跑在沙箱 iframe 里）：读宿主写在 <meta> 里的启动信息，用 penpal 连到宿主，握手、报协议版本、接上下文。
// 部件拿到的宿主接口只有 WidgetHost 里那几个（决策记录 0053）；这里不碰 window.parent 的任何属性（也读不到，源是不透明的）。

export type WidgetConnection = {
  /** 宿主给的接口。 */
  host: WidgetHost
  /** 现在的上下文。 */
  context(): WidgetContext
  /** 上下文变了（换品种、改参数、换主题、换语言）时调；返回取消订阅函数。 */
  subscribe(listener: (context: WidgetContext) => void): () => void
}

export type ConnectOptions = {
  /** 握手最多等多久（毫秒），默认 10 秒。 */
  timeout?: number
}

function readBootstrap(): WidgetBootstrap {
  const content = document.querySelector(`meta[name="${BOOTSTRAP_META}"]`)?.getAttribute('content')
  if (!content) throw new Error('not inside a host sandbox page: bootstrap info not found')
  const parsed: unknown = JSON.parse(content)
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    typeof (parsed as WidgetBootstrap).hostOrigin !== 'string' ||
    typeof (parsed as WidgetBootstrap).channel !== 'string'
  ) {
    throw new Error('malformed bootstrap info')
  }
  return parsed as WidgetBootstrap
}

/** 把主题 token 写到 :root；宿主每次推上下文都带全量，没带的名字不清（宿主不会删 token）。 */
function applyTokens(tokens: Readonly<Record<string, string>>) {
  const style = document.documentElement.style
  for (const [name, value] of Object.entries(tokens)) style.setProperty(name, value)
}

/** 连到宿主；第一份上下文到了才返回。 */
export async function connectHost(options: ConnectOptions = {}): Promise<WidgetConnection> {
  const bootstrap = readBootstrap()
  let context: WidgetContext | undefined
  const listeners = new Set<(context: WidgetContext) => void>()
  const first = deferred<WidgetContext>()

  // 握手完成前出的事先攒着，连上后一起报。
  let remote: RemoteProxy<HostInternals & WidgetHost> | undefined
  const queue: WidgetReport[] = []
  const report = (item: WidgetReport) => {
    if (remote) void remote.report(item).catch(() => {})
    else queue.push(item)
  }
  window.addEventListener('error', (event) => report({ kind: 'error', message: event.message || String(event.error) }))
  window.addEventListener('unhandledrejection', (event) => {
    const reason: unknown = event.reason
    report({ kind: 'error', message: reason instanceof Error ? reason.message : String(reason) })
  })
  document.addEventListener('securitypolicyviolation', (event) =>
    report({
      kind: 'csp',
      directive: event.effectiveDirective,
      blocked: event.blockedURI || event.sample || '(inline)',
    }),
  )

  const methods: WidgetClientMethods = {
    update(next) {
      context = next
      applyTokens(next.tokens)
      first.resolve(next)
      for (const listener of listeners) listener(next)
    },
    ping: () => true,
  }
  // 宿主在不透明源（file://、Electron 的自定义协议）下 origin 是 'null' 或空：那时只能写 '*'，来源仍只认 window.parent。
  const hostOrigin = bootstrap.hostOrigin && bootstrap.hostOrigin !== 'null' ? bootstrap.hostOrigin : '*'
  const connection = connect<HostInternals & WidgetHost>({
    messenger: new WindowMessenger({ remoteWindow: window.parent, allowedOrigins: [hostOrigin] }),
    methods: methods as never,
    channel: bootstrap.channel,
    timeout: options.timeout ?? 10_000,
  })
  remote = await connection.promise
  await remote.hello(WIDGET_API_VERSION)
  for (const item of queue.splice(0)) void remote.report(item).catch(() => {})
  await first.promise

  const proxy = remote
  const host: WidgetHost = {
    query: (dataset, params) => proxy.query(dataset, params),
    call: (name, args) => proxy.call(name, args),
    setParams: (patch) => proxy.setParams(patch),
    openPanel: (kind) => proxy.openPanel(kind),
    askAgent: (text) => proxy.askAgent(text),
    resize: (height) => proxy.resize(height),
  }
  return {
    host,
    context: () => context!,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
