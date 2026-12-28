// SPDX-License-Identifier: AGPL-3.0-only
// 监控与告警的 HTTP 接口（#1991 M1），只给 ui 角色（agent 角色一律 403：告警的渠道与静默是人的事），只有主范围有（测试车道没有）：
//   GET    /monitor                          现状：连接与引擎的灯、实例表（含同步与额度）、事件流（异常在前）、告警（价格告警簿、规则、静默、渠道、投递记录）
//   GET    /monitor/alerts[?rev=<指纹>]     页面只读的价格告警镜像（轻：{rev, at, alerts, log, escalated, unjudged, faults}）；rev（或 If-None-Match）跟现在的一样回 304、没有正文
//   POST   /monitor/alerts                   {action: AlertAction}  价格告警的增删改（同 @katanaview/alerts 的 applyAlertAction，含持仓提醒的 setLot / endLots），回 AlertResult
//   POST   /monitor/ack/<告警 id>           确认一条价格告警的触发（解除待处理事件，不再升级）
//   POST   /monitor/rules                    {name, target, metric, threshold, tier} → 规则；DELETE /monitor/rules/<id>
//   POST   /monitor/silences                 {from, to, code?, subject?, note?} → 静默；DELETE /monitor/silences/<id>
//   POST   /monitor/destinations             {name, url, preset, chatId?, secret?} → 渠道（回里没有 url）；DELETE /monitor/destinations/<id>
//   POST   /monitor/destinations/email       {name, host, port, security, from, to, username?, password?} → 邮件渠道（回里没有授权码，#3089）
//   POST   /monitor/destinations/telegram-chats {token}       机器人收到过消息的对话 → {ok, chats:[{id,title}]} 或 {ok:false, reason}
//   POST   /monitor/destinations/<id>/enabled {enabled}       开关
//   POST   /monitor/destinations/<id>/test                    发一条测试消息（邮件渠道发一封测试邮件），回 {ok, reason?}
//   POST   /monitor/wecom-bot/connect        {botId, secret} 企业微信智能机器人：先连一条草稿（不存）→ {id}；同一个 BotID 已有渠道 409 bot_exists（#3104）
//   GET    /monitor/wecom-bot/drafts/<id>    草稿的连接状态与记下的会话 → {state, chats}；DELETE 关掉草稿
//   POST   /monitor/wecom-bot/drafts/<id>/save {name, picked} 先给勾的会话发测试消息，都发到了才存 → {ok:true, destination} 或 {ok:false, reason}
//   POST   /monitor/destinations/<id>/chats  {picked}          智能机器人渠道勾哪几个会话收提醒
//   POST   /monitor/destinations/<id>/reconnect                 智能机器人渠道重新连接（被挤下线、凭证不对之后）
//   POST   /monitor/updown                   {updown: 'intl'|'cn'} 页面同步外观里的涨跌约定，推送邮件的涨跌色跟它
// 错误回答是 {error} 加状态码：400 invalid（含渠道地址不合规的原因）、404 not_found、409/507 too_many、503 vault_unavailable。过的关同别的接口：Host、Origin、Bearer token（access.ts）。

import type { IncomingMessage, ServerResponse } from 'node:http'
import { MAIN_PRINCIPAL, type Principal } from '../access.ts'
import { BodyError, readJson } from '../credential-admin.ts'
import type { MonitorService } from './service.ts'

export const MONITOR_PATH = '/monitor'
const MAX_BODY = 8 * 1024
/** 提醒的动作可能带两份指标脚本（左右各一，每份最多 32000 字，中文一个字三字节）。 */
const MAX_ALERT_BODY = 256 * 1024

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
      ? reply(result.error === 'too_many' ? 409 : result.error === 'vault_unavailable' ? 503 : 400, {
          error: result.error,
        })
      : reply(200, result)
  try {
    if (parts.length === 0)
      return method === 'GET' ? reply(200, service.view()) : reply(405, { error: 'method_not_allowed' })
    const [kind, id, action] = parts
    if (kind === 'alerts' && parts.length === 1) {
      if (method === 'GET') {
        const view = service.alertsView()
        const known = new URL(request.url ?? '', 'http://localhost').searchParams.get('rev')
        const header = request.headers['if-none-match']
        if (known === view.rev || header === view.rev || header === `"${view.rev}"`) {
          response.writeHead(304, { 'cache-control': 'no-store', ...cors })
          response.end()
          return true
        }
        return reply(200, view)
      }
      if (method !== 'POST') return reply(405, { error: 'method_not_allowed' })
      const body = await readJson(request, MAX_ALERT_BODY)
      if (!isRecord(body) || !isRecord(body.action) || typeof body.action.type !== 'string')
        return reply(400, { error: 'invalid' })
      // applyAlertAction 直接解构动作：缺字段会抛，在这里按动作类型挡成 400。
      const { type } = body.action
      if (type === 'create' && typeof body.action.symbol !== 'string') return reply(400, { error: 'invalid' })
      if (type === 'edit' && (typeof body.action.id !== 'string' || !isRecord(body.action.patch)))
        return reply(400, { error: 'invalid' })
      if (
        (type === 'stop' || type === 'resume' || type === 'delete' || type === 'follow' || type === 'changing') &&
        typeof body.action.id !== 'string'
      )
        return reply(400, { error: 'invalid' })
      // 持仓提醒（#3067）：setLot 要批次与草稿列表，endLots 要批次列表。
      if (
        type === 'setLot' &&
        (typeof body.action.account !== 'string' ||
          typeof body.action.trade !== 'string' ||
          typeof body.action.symbol !== 'string' ||
          !Array.isArray(body.action.drafts) ||
          !body.action.drafts.every(isRecord))
      )
        return reply(400, { error: 'invalid' })
      if (
        type === 'endLots' &&
        (!Array.isArray(body.action.lots) ||
          !body.action.lots.every(
            (lot) => isRecord(lot) && typeof lot.account === 'string' && typeof lot.trade === 'string',
          ))
      )
        return reply(400, { error: 'invalid' })
      return reply(200, service.act(body.action as never))
    }
    if (kind === 'ack' && method === 'POST' && parts.length === 2)
      return service.ack(id!) ? reply(200, { ok: true }) : reply(404, { error: 'not_found' })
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
    if (kind === 'updown' && parts.length === 1) {
      if (method !== 'POST') return reply(405, { error: 'method_not_allowed' })
      const body = await readJson(request, 1024)
      if (!isRecord(body) || (body.updown !== 'intl' && body.updown !== 'cn')) return reply(400, { error: 'invalid' })
      service.setUpdown(body.updown)
      return reply(200, { ok: true })
    }
    if (kind === 'wecom-bot') {
      if (method === 'POST' && parts.length === 2 && id === 'connect') {
        const body = await readJson(request, 2048)
        if (!isRecord(body) || typeof body.botId !== 'string' || typeof body.secret !== 'string')
          return reply(400, { error: 'invalid' })
        const result = service.wecomBot.connect(body.botId, body.secret)
        return 'error' in result
          ? reply(result.error === 'bot_exists' ? 409 : 400, { error: result.error })
          : reply(200, result)
      }
      const draft = parts[2]
      if (id === 'drafts' && draft && parts.length === 3 && method === 'GET') {
        const view = service.wecomBot.draft(draft)
        return view ? reply(200, view) : reply(404, { error: 'not_found' })
      }
      if (id === 'drafts' && draft && parts.length === 3 && method === 'DELETE')
        return service.wecomBot.cancel(draft) ? reply(200, { ok: true }) : reply(404, { error: 'not_found' })
      if (id === 'drafts' && draft && parts.length === 4 && parts[3] === 'save' && method === 'POST') {
        const body = await readJson(request, MAX_BODY)
        if (
          !isRecord(body) ||
          typeof body.name !== 'string' ||
          !Array.isArray(body.picked) ||
          !body.picked.every((item) => typeof item === 'string')
        )
          return reply(400, { error: 'invalid' })
        const result = await service.wecomBot.save(draft, { name: body.name, picked: body.picked as string[] })
        if ('error' in result)
          return reply(
            result.error === 'not_found'
              ? 404
              : result.error === 'too_many' || result.error === 'bot_exists'
                ? 409
                : result.error === 'vault_unavailable'
                  ? 503
                  : 400,
            { error: result.error },
          )
        return reply(200, result)
      }
      return reply(404, { error: 'not_found' })
    }
    if (kind === 'destinations') {
      if (method === 'POST' && id && action === 'chats' && parts.length === 3) {
        const body = await readJson(request, MAX_BODY)
        if (!isRecord(body) || !Array.isArray(body.picked) || !body.picked.every((item) => typeof item === 'string'))
          return reply(400, { error: 'invalid' })
        const result = service.wecomBot.pick(id, body.picked as string[])
        return result === true
          ? reply(200, { ok: true })
          : result === false
            ? reply(404, { error: 'not_found' })
            : reply(400, result)
      }
      if (method === 'POST' && id && action === 'reconnect' && parts.length === 3)
        return service.wecomBot.reconnect(id) ? reply(200, { ok: true }) : reply(404, { error: 'not_found' })
      if (method === 'POST' && parts.length === 2 && parts[1] === 'email') {
        const body = await readJson(request, MAX_BODY)
        const text = (value: unknown) => (typeof value === 'string' ? value : undefined)
        if (
          !isRecord(body) ||
          typeof body.name !== 'string' ||
          typeof body.host !== 'string' ||
          typeof body.port !== 'number' ||
          typeof body.security !== 'string' ||
          typeof body.from !== 'string' ||
          !(
            typeof body.to === 'string' ||
            (Array.isArray(body.to) && body.to.every((item) => typeof item === 'string'))
          )
        )
          return reply(400, { error: 'invalid' })
        return added(
          service.destinations.addEmailDestination({
            name: body.name,
            host: body.host,
            port: body.port,
            security: body.security as never,
            from: body.from,
            to: body.to as string | string[],
            ...(text(body.username) ? { username: text(body.username) } : {}),
            ...(text(body.password) ? { password: text(body.password) } : {}),
          }),
        )
      }
      if (method === 'POST' && parts.length === 2 && parts[1] === 'telegram-chats') {
        const body = await readJson(request, 1024)
        if (!isRecord(body) || typeof body.token !== 'string') return reply(400, { error: 'invalid' })
        return reply(200, await service.telegramChats(body.token))
      }
      if (method === 'POST' && parts.length === 1) {
        const body = await readJson(request, MAX_BODY)
        if (
          !isRecord(body) ||
          typeof body.name !== 'string' ||
          typeof body.url !== 'string' ||
          typeof body.preset !== 'string'
        )
          return reply(400, { error: 'invalid' })
        return added(
          service.destinations.addDestination({
            name: body.name,
            url: body.url,
            preset: body.preset as never,
            ...(typeof body.chatId === 'string' && body.chatId !== '' ? { chatId: body.chatId } : {}),
            ...(typeof body.secret === 'string' && body.secret !== '' ? { secret: body.secret } : {}),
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
