// SPDX-License-Identifier: AGPL-3.0-only
// 扩展包的 HTTP 接口（决策记录 0055，#2058），只给 ui 角色（agent 角色一律 403：装与卸载会动本机进程与网络权限，只有人能做，#2056 实现决定 8；
// Agent 读扩展走界面里的 window.katana，经 0018 的 guard），只有主范围有：
//   GET  /packs?after=<修订>&wait=<毫秒>     {revision, installable, packs, items}；after 给了就等到登记表的修订号超过它（长轮询，最多 wait 毫秒，上限 MAX_WAIT_MS）
//   POST /packs/add {spec}                   pnpm 装进来并读清单，回 {id, inspection}（权限给人看）；确认之前就失败回 400
//   POST /packs/reconfirm {name}             权限变了的包重新确认的第一步，回 {id, inspection}，之后同样走 decision
//   POST /packs/add/<id>/decision {approve}  人确认或拒绝 → {installed, name}
//   POST /packs/remove {name}                按 npm 包名卸载 → {ok: true}
//   POST /packs/enabled {id, enabled}        启停（#2783）：停用就卸下、下次启动也不装；启用就再装一次 → {ok: true}
// 错误是 {error, message}：400 invalid（message 是给人看的中文原因）、404 not_found、409 busy、410 gone（确认的那一步找不到对应的安装）、503 unavailable。过的关同别的接口：Host、Origin、Bearer token。
import type { IncomingMessage, ServerResponse } from 'node:http'
import { MAIN_PRINCIPAL, type Principal } from '../access.ts'
import { BodyError, readJson } from '../credential-admin.ts'
import { PackGoneError, type PackAdmin } from './admin.ts'
import { InvalidInstallSpecError } from './install-spec.ts'
import { PackError } from './types.ts'

export const PACKS_PATH = '/packs'

/**
 * 给人看的错误文字里不留本机路径与完整命令行（#2087 审阅 6）：删掉以命令开头的行，绝对路径换成「<路径>」。
 * pnpm 失败时 manager 带回的文字含数据目录和整条命令。
 */
export function scrubMessage(text: string): string {
  return text
    .split('\n')
    .filter((line) => !/^\s*(?:[$>]|(?:pnpm|npm)\s+(?:add|install|i|remove|rm)\b|命令：)/i.test(line))
    .join('\n')
    .replace(/(?<![\w.~])(?:[A-Za-z]:[\\/]|\/)(?:[\w.@~+-]+[\\/])+[\w.@~+-]*/g, '<路径>')
    .trim()
}
/** 请求体上限：4 KiB（装的来源、包名、approve 都很短），没有依据，待测量（#2065）。 */
const MAX_BODY = 4 * 1024
/** 长轮询最多等多久：25 秒，比常见代理的 30 秒空闲超时短（起步值，没有实测，待测量，#2065）。 */
export const MAX_WAIT_MS = 25_000

/** wait 参数：没给或不是数才用上限；给了 0 就是 0（立即回，#2087 审阅 9）。 */
export const parseWait = (asked: string | null): number =>
  Math.min(Math.max(asked === null || !Number.isFinite(Number(asked)) ? MAX_WAIT_MS : Number(asked), 0), MAX_WAIT_MS)

export type PacksAdmin = { of(principal: Principal): PackAdmin | null }
export const mainOnlyPacks = (admin: PackAdmin): PacksAdmin => ({
  of: (principal) => (principal === MAIN_PRINCIPAL ? admin : null),
})

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** 不是这一族的路径返回 false；是就自己把响应写完。 */
export async function routePacks(
  admin: PacksAdmin | undefined,
  request: IncomingMessage,
  response: ServerResponse,
  pathname: string,
  role: string,
  principal: Principal,
  cors: Record<string, string>,
): Promise<boolean> {
  if (pathname !== PACKS_PATH && !pathname.startsWith(`${PACKS_PATH}/`)) return false
  const reply = (status: number, body: unknown) => {
    response.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...cors,
    })
    response.end(JSON.stringify(body))
    return true
  }
  if (role !== 'ui') return reply(403, { error: 'forbidden' })
  const packs = admin?.of(principal)
  if (!packs) return reply(404, { error: 'not_found' })
  const url = new URL(request.url ?? '/', 'http://127.0.0.1')
  const parts = pathname.slice(PACKS_PATH.length).split('/').filter(Boolean)
  try {
    if (parts.length === 0) {
      if (request.method !== 'GET') return reply(405, { error: 'method_not_allowed' })
      const after = Number(url.searchParams.get('after'))
      if (!url.searchParams.has('after') || !Number.isFinite(after)) return reply(200, await packs.view())
      const wait = parseWait(url.searchParams.get('wait'))
      const controller = new AbortController()
      response.once('close', () => controller.abort())
      return reply(200, await packs.wait(after, wait, controller.signal))
    }
    if (request.method !== 'POST') return reply(405, { error: 'method_not_allowed' })
    const body = await readJson(request, MAX_BODY)
    if (parts[0] === 'add' && parts.length === 1) {
      if (!isRecord(body) || typeof body.spec !== 'string' || body.spec.trim() === '')
        return reply(400, { error: 'invalid', message: '要给安装来源（本地路径、github:owner/repo#ref 或 npm 名）' })
      return reply(200, await packs.add(body.spec.trim()))
    }
    if (parts[0] === 'reconfirm' && parts.length === 1) {
      if (!isRecord(body) || typeof body.name !== 'string' || body.name === '')
        return reply(400, { error: 'invalid', message: '要给包名' })
      return reply(200, await packs.reconfirm(body.name))
    }
    if (parts[0] === 'add' && parts[2] === 'decision' && parts.length === 3) {
      if (!isRecord(body) || typeof body.approve !== 'boolean')
        return reply(400, { error: 'invalid', message: '要给 approve' })
      return reply(200, await packs.decide(parts[1]!, body.approve))
    }
    if (parts[0] === 'enabled' && parts.length === 1) {
      if (!isRecord(body) || typeof body.id !== 'string' || body.id === '' || typeof body.enabled !== 'boolean')
        return reply(400, { error: 'invalid', message: '要给包 id 与 enabled' })
      await packs.setEnabled(body.id, body.enabled)
      return reply(200, { ok: true })
    }
    if (parts[0] === 'remove' && parts.length === 1) {
      if (!isRecord(body) || typeof body.name !== 'string' || body.name === '')
        return reply(400, { error: 'invalid', message: '要给包名' })
      await packs.remove(body.name)
      return reply(200, { ok: true })
    }
    return reply(404, { error: 'not_found' })
  } catch (error) {
    if (error instanceof BodyError) return reply(error.reply.status, error.reply.body)
    if (error instanceof PackGoneError) return reply(410, { error: 'gone', message: error.message })
    if (error instanceof InvalidInstallSpecError) return reply(400, { error: 'invalid', message: error.message })
    if (error instanceof PackError)
      return reply(/正在进行|在等确认/.test(error.message) ? 409 : 400, {
        error: /正在进行|在等确认/.test(error.message) ? 'busy' : 'invalid',
        message: scrubMessage(error.message),
      })
    return reply(500, { error: 'internal' })
  }
}
