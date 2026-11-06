// SPDX-License-Identifier: AGPL-3.0-only
// 「跟随系统」的代理（#1609）：Clash、v2rayN 开「系统代理」时不设环境变量，只写进系统的代理设置，所以服务（utilityProcess）读不到。
// 主进程用 Electron 的 session.resolveProxy(url) 问系统（含 PAC 脚本；VS Code 的 http.proxy 留空时也是这样取系统代理，2026-11-06 读自 issue #1609 的参照），
// 把结果翻成代理地址经私有消息通道交给服务。resolveProxy 回的是 Chromium 的代理串（来自 Chromium 的 ProxyList 语法，2026-11-06 凭记忆，待核对官方文档），
// 形如 "DIRECT"、"PROXY h:p"、"HTTPS h:p"、"SOCKS5 h:p"、"SOCKS h:p"（SOCKS4）、"SOCKS4 h:p"，多项用分号隔开（按顺序试，这里取第一项）。
// 没有 resolveProxy 的 Windows + Clash 实机验证：未验证，翻译这一步用 system-proxy.test.ts 的纯函数单测盯住。
//
// 一个限制：只问一个代表地址（OKX 的），不按每个目标主机问。PAC 里按域名分流（OKX 走代理、币安直连）的配置，币安会跟着 OKX 走；
// 常见的 Clash「系统代理」是全局一个地址，不受影响。

/** 问系统用哪个代理时拿来代表目标的地址（交易所连接器要连的主要是这一家）。 */
export const SYSTEM_PROXY_PROBE_URL = 'https://www.okx.com'

// SOCKS5 用 socks5h：域名交给代理解析，本机 DNS 被污染时也走得通（同服务里自定义 SOCKS5 的做法，network/proxy-config.ts）。
const SCHEMES: Readonly<Record<string, string>> = {
  PROXY: 'http',
  HTTP: 'http',
  HTTPS: 'https',
  SOCKS: 'socks4',
  SOCKS4: 'socks4',
  SOCKS5: 'socks5h',
}

// 「主机:端口」，主机是域名、IPv4 或带方括号的 IPv6；不收路径、用户名密码（Chromium 的代理串里没有这些）。
const ADDRESS = /^(\[[0-9A-Fa-f:.]+\]|[A-Za-z0-9][A-Za-z0-9.-]*):(\d{1,5})$/

/** resolveProxy 的返回串翻成代理地址；null 是直连（DIRECT，或看不懂）。只取第一项：第一项是 DIRECT 就是直连，不往后找。 */
export function parseResolveProxy(result: string): string | null {
  const first = result.split(';')[0]?.trim() ?? ''
  const match = /^([A-Za-z0-9]+)\s+(\S+)$/.exec(first)
  if (!match) return null
  const scheme = SCHEMES[match[1]!.toUpperCase()]
  if (!scheme) return null
  const address = ADDRESS.exec(match[2]!)
  if (!address || Number(address[2]) < 1 || Number(address[2]) > 65_535) return null
  return `${scheme}://${address[1]}:${Number(address[2])}`
}

/**
 * 系统代理多久重新问一次，毫秒。Electron 没有系统代理变化的事件（2026-11-06 未在文档里找到，待核对），所以定时问；窗口重新聚焦时也问一次。
 * 取值的推导：常见的切换是「去 Clash 里改系统代理 → 回到窗口」，聚焦那一下就问到了，定时器只兜底窗口没聚焦时的变化；
 * 兜底的代价是最多 30 秒走旧路线（连不上的重连由连接器自己退避），而 resolveProxy 只是问本机系统设置，每 30 秒一次的开销可以忽略。
 */
export const SYSTEM_PROXY_POLL_MS = 30_000

export type SystemProxyWatcher = {
  /** 现在问一次系统；变了就通知。返回最新的地址。 */
  refresh(): Promise<string | null>
  /** 最近一次问到的（还没问过是 undefined）。 */
  readonly last: string | null | undefined
  stop(): void
}

/** 定时问系统用哪个代理，变了才调 onChange。resolve 失败（系统问不出来）算「没变」，不当成直连。 */
export function watchSystemProxy(options: {
  resolve: () => Promise<string>
  onChange: (proxy: string | null) => void
  intervalMs?: number
  setTimer?: (run: () => void, ms: number) => unknown
  clearTimer?: (timer: unknown) => void
}): SystemProxyWatcher {
  let last: string | null | undefined
  let asking: Promise<string | null> | undefined
  const refresh = (): Promise<string | null> =>
    (asking ??= options
      .resolve()
      .then(
        (result) => {
          const proxy = parseResolveProxy(result)
          const changed = last !== undefined && proxy !== last
          last = proxy
          if (changed) options.onChange(proxy)
          return proxy
        },
        () => last ?? null,
      )
      .finally(() => {
        asking = undefined
      }))
  const setTimer = options.setTimer ?? ((run, ms) => setInterval(run, ms).unref())
  const clearTimer = options.clearTimer ?? ((timer) => clearInterval(timer as NodeJS.Timeout))
  const timer = setTimer(() => void refresh(), options.intervalMs ?? SYSTEM_PROXY_POLL_MS)
  return {
    refresh,
    get last() {
      return last
    },
    stop: () => clearTimer(timer),
  }
}
