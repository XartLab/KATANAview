// SPDX-License-Identifier: AGPL-3.0-only
// 备份里密钥的 HTTP 接口（#2925），只给 ui 角色（agent 角色一律 403：导入会覆盖密钥，是人的事），只有主范围有：
//   POST /backup/secrets/export   {passphrase}                 → {file, count, envelope}；file 是口令信封（secrets.enc.json 的内容）
//   POST /backup/secrets/inspect  {file, passphrase?}          → {locked: true} 或 {items: [{name, state}]}（不写）
//   POST /backup/secrets/apply    {file, passphrase, names}    → {batch, written: [{name, op}], failed}；写之前把旧值存进保险箱
//   POST /backup/secrets/undo     {batch}                      → {restored, failed}；这一批找不到 404 no_undo
// 错误是 {error} 加状态码：400 invalid / bad_passphrase / passphrase_required / passphrase_short、404 no_undo、413 too_large、503 vault_unavailable。
// 口令只在请求体里，不进日志、不进回答；回答里没有密钥的值。过的关同别的接口：Host、Origin、Bearer token（access.ts）。

import type { IncomingMessage, ServerResponse } from 'node:http'
import { MAIN_PRINCIPAL, type Principal } from '../access.ts'
import { BodyError, readJson } from '../credential-admin.ts'
import { BackupError, type SecretsBackup } from './service.ts'

export const BACKUP_PATH = '/backup/secrets'
/** 请求体上限 1 MiB（待定，没有实测）：一份信封是几十条密钥的 JSON 加 base64（约 4/3 倍），量级在几十 KB。 */
export const MAX_BODY = 1024 * 1024

export type BackupAdmin = { of(principal: Principal): SecretsBackup | null }
export const mainOnlyBackup = (service: SecretsBackup): BackupAdmin => ({
  of: (principal) => (principal === MAIN_PRINCIPAL ? service : null),
})

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const optionalText = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined)

export async function routeBackup(
  admin: BackupAdmin | undefined,
  request: IncomingMessage,
  response: ServerResponse,
  pathname: string,
  role: string,
  principal: Principal,
  cors: Record<string, string>,
): Promise<boolean> {
  if (pathname !== '/backup' && !pathname.startsWith('/backup/')) return false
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
  const service = admin?.of(principal)
  const action = pathname.startsWith(`${BACKUP_PATH}/`) ? pathname.slice(BACKUP_PATH.length + 1) : ''
  if (!service || !['export', 'inspect', 'apply', 'undo'].includes(action)) return reply(404, { error: 'not_found' })
  if (request.method !== 'POST') return reply(405, { error: 'method_not_allowed' })
  try {
    const body = await readJson(request, MAX_BODY)
    if (!isRecord(body)) return reply(400, { error: 'invalid' })
    const passphrase = optionalText(body.passphrase)
    if (action === 'export') return reply(200, await service.export(passphrase))
    if (action === 'undo')
      return typeof body.batch === 'string' ? reply(200, service.undo(body.batch)) : reply(400, { error: 'invalid' })
    if (typeof body.file !== 'string') return reply(400, { error: 'invalid' })
    if (action === 'inspect') return reply(200, await service.inspect(body.file, passphrase))
    if (!Array.isArray(body.names) || !body.names.every((name) => typeof name === 'string'))
      return reply(400, { error: 'invalid' })
    return reply(200, await service.apply(body.file, passphrase, body.names as string[]))
  } catch (error) {
    if (error instanceof BodyError) return reply(error.reply.status, error.reply.body)
    if (error instanceof BackupError) return reply(error.status, { error: error.code })
    throw error
  }
}
