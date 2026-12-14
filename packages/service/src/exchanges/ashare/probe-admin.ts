// SPDX-License-Identifier: AGPL-3.0-only
// A 股数据源「重新检测」（#2784）的管理接口：HTTP，过的关同能力路由（routing-admin.ts）：只给 ui 角色，别的角色一律 403。
//   GET  /ashare/probe          能检测的源 { sources: [{ id, name }] }（能力路由里的全部 provider，内置在前）
//   GET  /ashare/probe/<源编号>  这个源的检测表 ProbeReport（probe.ts）：每个数据集一行（能力、限频与批量、最近一次结果、上次成功），加最近的检测日志
//   POST /ashare/probe/<源编号>  检测一次，跑完回检测表；同一个源正在检测时等那一次。没有这个源 404
// 按配置接的数据源用同一套（CUSTOM_PROBE_PATH，/custom-sources/probe[/<连接 id>]），挂在 dataSources 的口子上。
// 检测在服务里串行逐项真取，最慢一项等到超时（probe.ts 的 PROBE_TIMEOUT_MS），所以 POST 可能要几十秒才回。

import type { IncomingMessage } from 'node:http'
import type { Role } from '@katanaview/market/wire/trading'
import type { AdminReply } from '../../credential-admin.ts'
import type { AshareProbe } from './probe.ts'

export const ASHARE_PROBE_PATH = '/ashare/probe'
/** 按配置接的数据源的检测（custom/probe-targets.ts）：同一套接口，挂在 dataSources 口子上。不用 /data-sources/ 开头：那一族的 id 会撞路径。 */
export const CUSTOM_PROBE_PATH = '/custom-sources/probe'

export function createAshareProbeAdmin(probe: AshareProbe, base: string = ASHARE_PROBE_PATH) {
  return async (request: IncomingMessage, pathname: string, role: Role): Promise<AdminReply | null> => {
    if (pathname !== base && !pathname.startsWith(`${base}/`)) return null
    if (role !== 'ui') return { status: 403, body: { error: 'forbidden' } }
    if (pathname === base) {
      if (request.method !== 'GET') return { status: 405, body: { error: 'method_not_allowed' } }
      return { status: 200, body: { sources: probe.sources() } }
    }
    const id = decodeURIComponent(pathname.slice(base.length + 1))
    if (request.method === 'GET') {
      const report = probe.report(id)
      return report ? { status: 200, body: report } : { status: 404, body: { error: 'not_found' } }
    }
    if (request.method === 'POST') {
      const report = await probe.run(id)
      return report ? { status: 200, body: report } : { status: 404, body: { error: 'not_found' } }
    }
    return { status: 405, body: { error: 'method_not_allowed' } }
  }
}
