// SPDX-License-Identifier: AGPL-3.0-only
// 监控与告警的 HTTP 接口（#1991 M1），只给 ui 角色（agent 角色一律 403：告警的渠道与静默是人的事），只有主范围有（测试车道没有）：
//   GET    /monitor                          现状：连接与引擎的灯、实例表（含同步与额度）、事件流（异常在前）、告警（价格告警簿、规则、静默、渠道、投递记录）
//   POST   /monitor/alerts                   {action: AlertAction}  价格告警的增删改（同 @katanaview/alerts 的 applyAlertAction），回 AlertResult
//   POST   /monitor/ack/<告警 id>           确认一条价格告警的触发（解除待处理事件，不再升级）
//   POST   /monitor/rules                    {name, target, metric, threshold, tier} → 规则；DELETE /monitor/rules/<id>
//   POST   /monitor/ashare                   {…规则字段，见 @katanaview/alerts 的 readAshareRule} → 规则（A 股监控，#2169）
//   POST   /monitor/ashare/<id>              {…要改的字段} → 规则（改了从这一刻起重新看）；DELETE /monitor/ashare/<id>
//   POST   /monitor/ashare-groups/<分组 id>  {name, symbols} 自选分组的成员变了，页面同步上来；回 {updated}（受影响的规则数）
//   POST   /monitor/silences                 {from, to, code?, subject?, note?} → 静默；DELETE /monitor/silences/<id>
//   POST   /monitor/destinations             {name, url, preset, chatId?} 或邮件 {name, preset: 'email', email: {host, port, security, username, from, to}, password} → 渠道（回里没有 url 与密码）；DELETE /monitor/destinations/<id>
//   POST   /monitor/destinations/<id>/enabled {enabled}       开关
//   POST   /monitor/destinations/<id>/test                    发一条测试消息，回 {ok, reason?}
// 错误回答是 {error} 加状态码：400 invalid（含渠道地址不合规的原因）、404 not_found、409/507 too_many、503 vault_unavailable。过的关同别的接口：Host、Origin、Bearer token（access.ts）。

import type { IncomingMessage, ServerResponse } from 'node:http'
import { MAX_ALERT_REQUEST } from '@katanaview/alerts'
import { MAIN_PRINCIPAL, type Principal } from '../access.ts'
import { BodyError, readJson } from '../credential-admin.ts'
import type { MonitorService } from './service.ts'

export const MONITOR_PATH = '/monitor'
const MAX_BODY = 8 * 1024
/** A 股规则与分组成员（一条规则最多 500 只，每只 20 个字符上下）：比别的请求大一些。 */
const MAX_ASHARE_BODY = 64 * 1024
/** 告警的请求可以带编好的指标脚本（多条件里可能有好几份）：上限由告警包从脚本与条件的上限推出来（MAX_ALERT_REQUEST）。 */
const MAX_ALERT_BODY = MAX_ALERT_REQUEST

export type MonitorAdmin = { of(principal: Principal): MonitorService | null }

export const mainOnly = (service: MonitorService): MonitorAdmin => ({
  of: (principal) => (principal === MAIN_PRINCIPAL ? service : null),
})

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** 不是这一族的路径返回 false（交给别的路由）；是就自己把响应写完。 */
export async function routeMonitor(
  admin: MonitorAdmin | undefined,
  request: IncomingMessage,
  response: ServerResponse,
  pathname: string,
  role: string,
  principal: Principal,
  cors: Record<string, string>,
): Promise<boolean> {
  if (pathname !== MONITOR_PATH && !pathname.startsWith(`${MONITOR_PATH}/`)) return false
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
  if (!service) return reply(404, { error: 'not_found' })
  const method = request.method
  const parts = pathname.slice(MONITOR_PATH.length).split('/').filter(Boolean)
  const added = (result: object | { error: string }) =>
    'error' in result
      ? reply(
          result.error === 'too_many'
            ? 409
            : result.error === 'not_found'
              ? 404
              : result.error === 'vault_unavailable'
                ? 503
                : 400,
          // 规则不合格时带上第一条问题的编号与中文，界面按编号翻。
          result,
        )
      : reply(200, result)
  try {
    if (parts.length === 0)
      return method === 'GET' ? reply(200, service.view()) : reply(405, { error: 'method_not_allowed' })
    const [kind, id, action] = parts
    if (kind === 'alerts' && parts.length === 1) {
      if (method !== 'POST') return reply(405, { error: 'method_not_allowed' })
      const body = await readJson(request, MAX_ALERT_BODY)
      if (!isRecord(body) || !isRecord(body.action) || typeof body.action.type !== 'string')
        return reply(400, { error: 'invalid' })
      // applyAlertAction 直接解构动作：缺字段会抛，在这里按动作类型挡成 400。
      const { type } = body.action
      if (type === 'create' && typeof body.action.symbol !== 'string') return reply(400, { error: 'invalid' })
      if (type === 'edit' && (typeof body.action.id !== 'string' || !isRecord(body.action.patch)))
        return reply(400, { error: 'invalid' })
      if ((type === 'stop' || type === 'resume' || type === 'delete') && typeof body.action.id !== 'string')
        return reply(400, { error: 'invalid' })
      return reply(200, service.act(body.action as never))
    }
    if (kind === 'ack' && method === 'POST' && parts.length === 2)
      return service.ack(id!) ? reply(200, { ok: true }) : reply(404, { error: 'not_found' })
    if (kind === 'ashare') {
      if (method === 'POST' && parts.length === 1)
        return added(service.ashare.add(await readJson(request, MAX_ASHARE_BODY)))
      if (method === 'POST' && id && parts.length === 2) {
        const body = await readJson(request, MAX_ASHARE_BODY)
        return isRecord(body) ? added(service.ashare.edit(id, body)) : reply(400, { error: 'invalid' })
      }
      if (method === 'DELETE' && id && parts.length === 2)
        return service.ashare.remove(id) ? reply(200, { ok: true }) : reply(404, { error: 'not_found' })
    }
    if (kind === 'ashare-groups' && method === 'POST' && id && parts.length === 2) {
      const body = await readJson(request, MAX_ASHARE_BODY)
      if (
        !isRecord(body) ||
        typeof body.name !== 'string' ||
        !Array.isArray(body.symbols) ||
        body.symbols.some((item) => typeof item !== 'string')
      )
        return reply(400, { error: 'invalid' })
      const updated = service.ashare.syncGroup({ id, name: body.name }, body.symbols as string[])
      return typeof updated === 'number' ? reply(200, { updated }) : added(updated)
    }
    if (kind === 'rules') {
      if (method === 'POST' && parts.length === 1) {
        const body = await readJson(request, MAX_BODY)
        return isRecord(body) ? added(service.rules.addRule(body as never)) : reply(400, { error: 'invalid' })
      }
      if (method === 'DELETE' && id && parts.length === 2)
        return service.rules.removeRule(id) ? reply(200, { ok: true }) : reply(404, { error: 'not_found' })
    }
    if (kind === 'silences') {
      if (method === 'POST' && parts.length === 1) {
        const body = await readJson(request, MAX_BODY)
        return isRecord(body) ? added(service.silences.addSilence(body as never)) : reply(400, { error: 'invalid' })
      }
      if (method === 'DELETE' && id && parts.length === 2)
        return service.silences.removeSilence(id) ? reply(200, { ok: true }) : reply(404, { error: 'not_found' })
    }
    if (kind === 'destinations') {
      if (method === 'POST' && parts.length === 1) {
        const body = await readJson(request, MAX_BODY)
        if (!isRecord(body) || typeof body.name !== 'string' || typeof body.preset !== 'string')
          return reply(400, { error: 'invalid' })
        // 邮件：服务器、端口、连接方式、登录名、发件人、收件人是配置，密码单独给（进保险箱）；字段的取值由存储里的 checkEmail 查。
        if (body.preset === 'email') {
          const { email, password } = body
          if (
            !isRecord(email) ||
            typeof password !== 'string' ||
            typeof email.host !== 'string' ||
            typeof email.port !== 'number' ||
            typeof email.security !== 'string' ||
            typeof email.username !== 'string' ||
            typeof email.from !== 'string' ||
            !Array.isArray(email.to) ||
            email.to.some((item) => typeof item !== 'string')
          )
            return reply(400, { error: 'invalid' })
          return added(
            service.destinations.addDestination({
              name: body.name,
              preset: 'email',
              email: email as never,
              password,
            }),
          )
        }
        if (typeof body.url !== 'string') return reply(400, { error: 'invalid' })
        return added(
          service.destinations.addDestination({
            name: body.name,
            url: body.url,
            preset: body.preset as never,
            ...(typeof body.chatId === 'string' && body.chatId !== '' ? { chatId: body.chatId } : {}),
          }),
        )
      }
      if (method === 'DELETE' && id && parts.length === 2)
        return service.destinations.removeDestination(id)
          ? reply(200, { ok: true })
          : reply(404, { error: 'not_found' })
      if (method === 'POST' && id && action === 'enabled' && parts.length === 3) {
        const body = await readJson(request, 1024)
        if (!isRecord(body) || typeof body.enabled !== 'boolean') return reply(400, { error: 'invalid' })
        return service.destinations.setEnabled(id, body.enabled)
          ? reply(200, { ok: true })
          : reply(404, { error: 'not_found' })
      }
      if (method === 'POST' && id && action === 'test' && parts.length === 3) {
        const result = await service.test(id)
        return result ? reply(200, result) : reply(404, { error: 'not_found' })
      }
    }
    return reply(404, { error: 'not_found' })
  } catch (error) {
    if (error instanceof BodyError) return reply(error.reply.status, error.reply.body)
    throw error
  }
}
