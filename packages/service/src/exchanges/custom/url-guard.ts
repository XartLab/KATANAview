// SPDX-License-Identifier: AGPL-3.0-only
// 按配置接的数据源（#450、#2258）请求谁：配置里的 url 由本机服务去请求，等于服务替配置去连那个地址（SSRF 的口子）。
// 取舍（#2262 的独立审查要求定下来，2026-11-23）：
// - 回环（127.0.0.1、localhost、::1）与内网（10/8、172.16/12、192.168/16 等）照常可以：用户自己的数据服务常跑在本机、WSL 或局域网里，
//   这是用户源的主要用法；代价由用户担：一份配置能让服务去请求你网络里的任何地址（GET 或带固定参数的 POST），只用自己写的、信得过的配置。
// - 链路本地与云主机元数据地址一律不连：169.254.0.0/16 与 fe80::/10（RFC 3927、RFC 4291；AWS、GCP、Azure、Oracle 的实例元数据在 169.254.169.254）、
//   AWS 的 IPv6 元数据 fd00:ec2::254、阿里云的 100.100.100.200（这两个地址出自各家「实例元数据」文档，本次没有重新读，待核对），
//   Azure 的 wireserver 168.63.129.16（同样出自 Azure 文档、待核对），以及它们写成 IPv6 的几种形式：NAT64 前缀 64:ff9b::/96
//   （RFC 6052）、IPv4 兼容地址 ::/96（RFC 4291，已废弃但 URL 解析器照收）、6to4 的 2002::/16（RFC 3056），
//   本地用的 NAT64 前缀 64:ff9b:1::/48（RFC 8215，内嵌位置随前缀长短变，整段不连）。Teredo（2001::/32）的地址是混淆过的，
//   要本机有 Teredo 隧道才连得出去，这一版不判（#2262 复审）。没有正经数据源在这些地址上，连上了却可能把云主机的临时凭据交出去。
// - 不跟随跳转：上游回 3xx 就按失败报（「上游回了 302」），不然一个公网地址跳一下就到了上面不连的地址；要接的是跳转后的地址就直接写它。
// 判断分两处：保存时看 url 里字面的地址（URL 解析器已把 0xA9FEA9FE、2852039166、八进制、尾随点、IPv4 映射的 IPv6 都规整好了），
// 请求时（guardedFetch）再把域名解析一遍判解析出来的每个地址。剩下的口子：判断时解析一次、fetch 连接时再解析一次，
// 恶意的域名可以两次给不同的地址（DNS rebinding）；要堵它得在连接层拿真实对端地址判，这一版没做。

import { lookup as dnsLookup } from 'node:dns/promises'
import { BlockList, isIP } from 'node:net'

const BLOCKED = new BlockList()
BLOCKED.addSubnet('169.254.0.0', 16, 'ipv4')
BLOCKED.addSubnet('fe80::', 10, 'ipv6')
BLOCKED.addAddress('fd00:ec2::254', 'ipv6')
BLOCKED.addAddress('100.100.100.200', 'ipv4')
BLOCKED.addSubnet('64:ff9b::a9fe:0', 112, 'ipv6')
BLOCKED.addAddress('64:ff9b::6464:64c8', 'ipv6')
BLOCKED.addAddress('168.63.129.16', 'ipv4')
BLOCKED.addSubnet('64:ff9b::a83f:8110', 128, 'ipv6')
BLOCKED.addSubnet('::a9fe:0', 112, 'ipv6')
BLOCKED.addAddress('::6464:64c8', 'ipv6')
BLOCKED.addAddress('::a83f:8110', 'ipv6')
BLOCKED.addSubnet('2002:a9fe::', 32, 'ipv6')
BLOCKED.addSubnet('2002:6464:64c8::', 48, 'ipv6')
BLOCKED.addSubnet('2002:a83f:8110::', 48, 'ipv6')
BLOCKED.addSubnet('64:ff9b:1::', 48, 'ipv6')

/** 被拦的连接的错误码（http.ts 的 networkReason 按它写原因）。 */
export const BLOCKED_TARGET_CODE = 'KATANA_BLOCKED_TARGET'

/** 这个 IP 地址在不连的名单里（IPv4 映射的 IPv6 写法同样认，BlockList 自己处理）。 */
export const isBlockedAddress = (address: string): boolean => {
  const family = isIP(address)
  return family !== 0 && BLOCKED.check(address, family === 4 ? 'ipv4' : 'ipv6')
}

const hostOf = (url: URL) => url.hostname.replace(/^\[(.*)\]$/, '$1')

/** url 里字面写着的地址在不连的名单里：返回那个地址；域名（要解析才知道）与认不出的 url 返回 null。 */
export function blockedTarget(url: string): string | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  const host = hostOf(parsed)
  return isBlockedAddress(host) ? host : null
}

export type LookupAll = (host: string) => Promise<ReadonlyArray<{ address: string }>>

const lookupAll: LookupAll = (host) => dnsLookup(host, { all: true })

/** 包一层 fetch：连之前判目标地址（域名先解析），不跟随跳转。解析失败照原样抛（http.ts 认 ENOTFOUND 这类错误码）。 */
export function guardedFetch(fetchImpl: typeof fetch = fetch, lookup: LookupAll = lookupAll): typeof fetch {
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    const host = hostOf(url)
    const addresses = isIP(host) ? [host] : (await lookup(host)).map((entry) => entry.address)
    const blocked = addresses.find(isBlockedAddress)
    if (blocked !== undefined) throw Object.assign(new Error(`${url.host} → ${blocked}`), { code: BLOCKED_TARGET_CODE })
    return fetchImpl(input, { ...init, redirect: 'manual' })
  }
}
