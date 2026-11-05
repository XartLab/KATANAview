// SPDX-License-Identifier: AGPL-3.0-only
import { ProxyAgent } from 'proxy-agent'
import { getProxyForUrl } from 'proxy-from-env'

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
