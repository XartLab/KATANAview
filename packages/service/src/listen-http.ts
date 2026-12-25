// SPDX-License-Identifier: AGPL-3.0-only
import { once } from 'node:events'
import type { AddressInfo, Server } from 'node:net'

/** 本机服务只绑回环地址。 */
export const LISTEN_HOST = '127.0.0.1'

// WHATWG Fetch §2.9（2026-12-24 核对）：https://fetch.spec.whatwg.org/#port-blocking
// Windows 的动态端口范围可能覆盖这些值，能监听却不能用 fetch 访问。
const blocked = new Set([
  0, 1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95, 101, 102, 103, 104, 109, 110,
  111, 113, 115, 117, 119, 123, 135, 137, 139, 143, 161, 179, 389, 427, 465, 512, 513, 514, 515, 526, 530, 531, 532,
  540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993, 995, 1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061,
  6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080,
])

export async function listenHttp(server: Server, port = 0): Promise<number> {
  // 允许系统依次分到每个禁用端口再给一个可用端口。反复分到禁用值也会有界失败。
  for (let i = 0; i <= blocked.size; i++) {
    server.listen(port, LISTEN_HOST)
    await once(server, 'listening')
    const actual = (server.address() as AddressInfo).port
    if (port !== 0 || !blocked.has(actual)) return actual
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())))
  }
  throw new Error('系统没有分配到 Fetch 可用的回环端口')
}
