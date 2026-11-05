// SPDX-License-Identifier: AGPL-3.0-only
import { ProxyAgent } from 'proxy-agent'
import { getProxyForUrl } from 'proxy-from-env'

// OKX 的两条 WebSocket（公开行情、模拟盘私有流）用的代理。okx-api 的 REST 走 axios，axios 自己读 HTTPS_PROXY；
// WebSocket 走 ws，ws 不读环境变量（okx-api@3.2.8 的 BaseWSClient 把 wsOptions 原样交给 ws，2026-11-06 读），所以要显式给 agent。
// 没有这一层时，只有直连不通、要走代理的网络（如国内）会出事：密钥验证（REST）能过，账户 WebSocket 一直连不上，界面停在「正在连接」。
// 2026-11-06 用真实模拟盘密钥经本机记日志的 CONNECT 代理实测：没有这一层时代理只看到 www.okx.com，有了才看到 wspap.okx.com。
// 地址写错、协议不认得时抛不带地址的错：代理地址里可能有用户名和密码。
export function createOkxProxyAgent() {
  return new ProxyAgent({
    getProxyForUrl: (url) => {
      const proxy = getProxyForUrl(url.replace(/^wss:/, 'https:').replace(/^ws:/, 'http:'))
      if (!proxy) return ''
      try {
        const protocol = new URL(proxy).protocol
        if (!['http:', 'https:', 'socks:', 'socks4:', 'socks4a:', 'socks5:', 'socks5h:'].includes(protocol))
          throw new Error()
      } catch {
        throw new Error('Invalid proxy configuration')
      }
      return proxy
    },
  })
}
