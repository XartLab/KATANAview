// SPDX-License-Identifier: AGPL-3.0-only
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { draftOf, type CnWatchRuleDraft } from '@katanaview/market/cn-watch-rules'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { MAIN_PRINCIPAL } from '../access.ts'
import type { DestinationView } from '../alerts/store.ts'
import type { DirectMessage } from '../alerts/router.ts'
import { createManualClock } from '../dev/manual-clock.ts'
import { simAdapter } from '../dev/sim-source.ts'
import { createInboxStore, type InboxStore } from '../inbox/store.ts'
import type { ReportChannels } from '../monitor/service.ts'
import { createService, type Service } from '../server.ts'
import { createScope } from '../sources.ts'
import { goodHeaders, send } from '../test-support.ts'
import { CN_WATCH_SOURCE, createCnWatchService, type CnWatchService } from './cn-watch.ts'
import { createCnWatchHub } from './cn-watch-route.ts'
import { createCnWatchStore } from './cn-watch-store.ts'

// A 股异动规则在服务这一层（#3038）：存档（第一次写进内置五条）、按规则判出的事件进收件箱（几条规则命中同一件事合成一条）、
// 需要处理的规则推到它选的渠道（没选就是所有开着的）、每条规则最近一次的结论、HTTP 接口。行情是模拟 A 股（dev/sim-source.ts）加手动钟。

const at = (clock: string) => Date.parse(`2026-10-22T${clock}+08:00`)

const dirs: string[] = []
const open: CnWatchService[] = []
const running: Service[] = []
afterEach(async () => {
  for (const watch of open.splice(0)) watch.close()
  await Promise.all(running.splice(0).map((service) => service.close()))
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** 假的通知渠道：记下每次点名发送。 */
function fakeChannels(destinations: Partial<DestinationView>[]): ReportChannels & { sent: DirectMessage[] } {
  const sent: DirectMessage[] = []
  const list = destinations.map(
    (item, index) =>
      ({
        id: `d${index}`,
        name: `渠道${index}`,
        preset: 'json',
        enabled: true,
        host: null,
        signed: false,
        ...item,
      }) as DestinationView,
  )
  return {
    sent,
    list: () => list,
    silenced: () => undefined,
    push: async (message) => {
      sent.push(message)
      return message.targets.map((id) => ({ destination: id, name: id, status: 'sent' as const, at: 0 }))
    },
  }
}

async function rig(start: string, channels?: ReportChannels) {
  const clock = createManualClock(at(start))
  const scope = createScope([simAdapter()], clock)
  const inbox = createInboxStore()
  const store = createCnWatchStore({ now: clock.now })
  const watch = createCnWatchService({ scope, inbox, store, ...(channels ? { channels: () => channels } : {}) })
  open.push(watch)
  await watch.settled()
  const advance = async (to: string) => {
    clock.set(at(to))
    await watch.settled()
  }
  return { clock, inbox, store, watch, advance }
}

const entries = (inbox: InboxStore) => inbox.read({ source: CN_WATCH_SOURCE }).entries

const robot = { kind: 'industry' as const, code: 'BK9101', name: '机器人' }

describe('存档', () => {
  const file = () => {
    const dir = mkdtempSync(join(tmpdir(), 'kc-cn-watch-'))
    dirs.push(dir)
    return join(dir, 'cn-watch-rules.json')
  }

  it('第一次启动写进内置的五条；再起来照文件读（改过的停用还在）；内置的不让删，自己建的能删', () => {
    const path = file()
    const first = createCnWatchStore({ file: path, now: () => 1 })
    expect(first.rules().map((rule) => rule.builtin)).toEqual([
      'limit_up',
      'limit_broken',
      'resealed',
      'rocket',
      'board',
    ])
    const rocket = first.rules()[3]!
    const { id: _id, builtin: _b, createdAt: _c, updatedAt: _u, ...draft } = rocket
    expect(first.update(rocket.id, { ...draft, enabled: false, rocketPercent: 7 })).toMatchObject({ ok: true })
    const added = first.add({ ...draftOf('stock'), name: '自己的' })
    expect(added.ok).toBe(true)
    const again = createCnWatchStore({ file: path, now: () => 2 })
    expect(again.rules()).toHaveLength(6)
    expect(again.rules()[3]).toMatchObject({ enabled: false, rocketPercent: 7, builtin: 'rocket' })
    expect(again.remove(rocket.id)).toEqual({ ok: false, reason: 'builtin' })
    expect(again.remove(added.ok ? added.rule.id : '')).toEqual({ ok: true })
    expect(JSON.parse(readFileSync(path, 'utf8')).rules).toHaveLength(5)
  })

  it('删除时写盘失败：回 write_failed，规则还在（不报成功）', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kc-cn-watch-'))
    dirs.push(dir)
    const path = join(dir, 'sub', 'cn-watch-rules.json')
    const store = createCnWatchStore({ file: path, now: () => 1, log: () => {} })
    const added = store.add({ ...draftOf('stock'), name: '要删的' })
    if (!added.ok) throw new Error('add failed')
    // 存档目录换成同名的普通文件：之后写盘建不了目录，写不下去。
    rmSync(join(dir, 'sub'), { recursive: true, force: true })
    writeFileSync(join(dir, 'sub'), 'not a directory')
    expect(store.remove(added.rule.id)).toEqual({ ok: false, reason: 'write_failed' })
    expect(store.rules().some((rule) => rule.id === added.rule.id)).toBe(true)
  })

  it('整份读不出（形状不认识、不是 JSON、读失败）：一条都不判、不写盘，修好后自己恢复', () => {
    for (const bad of [JSON.stringify({ version: 0, rules: [] }), '{"version":1,"rules":[', '']) {
      const path = file()
      writeFileSync(path, bad)
      const store = createCnWatchStore({ file: path, now: () => 1, log: () => {} })
      expect(store.rules()).toEqual([])
      expect(store.problem()).toEqual({ kind: 'unreadable' })
      expect(store.add({ ...draftOf('stock'), name: 'x' })).toEqual({ ok: false, problem: { reason: 'write_failed' } })
      expect(readFileSync(path, 'utf8')).toBe(bad)
      rmSync(path)
      expect(store.rules()).toHaveLength(5)
      expect(store.problem()).toBeNull()
    }
    const path = file()
    mkdirSync(path)
    const store = createCnWatchStore({ file: path, now: () => 1, log: () => {} })
    expect(store.rules()).toEqual([])
    expect(store.problem()).toEqual({ kind: 'unreadable' })
  })

  it('其中一条坏了：好的照用，坏的原样留在文件里并报名字', () => {
    const path = file()
    const good = createCnWatchStore({ file: path, now: () => 1 }).rules()
    const broken = { id: 'mine', name: '我的规则', kind: 'stock', threshold: 'oops' }
    writeFileSync(path, JSON.stringify({ version: 1, rules: [good[0], broken, good[1]] }))
    const store = createCnWatchStore({ file: path, now: () => 2, log: () => {} })
    expect(store.rules().map((rule) => rule.id)).toEqual([good[0]!.id, good[1]!.id])
    expect(store.problem()).toEqual({ kind: 'bad_rules', names: ['我的规则'] })
    expect(store.add({ ...draftOf('stock'), name: '新的' }).ok).toBe(true)
    const rules = JSON.parse(readFileSync(path, 'utf8')).rules
    expect(rules).toHaveLength(4)
    expect(rules[1]).toEqual(broken)
  })

  it('不合格的草稿拒，写明字段；内置规则不能换种类', () => {
    const store = createCnWatchStore({ now: () => 1 })
    expect(store.add({ ...draftOf('sector') })).toMatchObject({ ok: false, problem: { field: 'targets' } })
    const builtin = store.rules()[0]!
    expect(store.update(builtin.id, { ...draftOf('seal') })).toMatchObject({ ok: false, problem: { field: 'kind' } })
  })
})

describe('判定与收件箱', () => {
  it('「机器人板块内任一只涨停」与内置的「涨停」命中同一件事：收件箱只有一条，正文写两条规则；板块外的不报', async () => {
    const r = await rig('10:00')
    const draft: CnWatchRuleDraft = {
      ...draftOf('stock'),
      name: '机器人涨停',
      scope: { type: 'sector', boards: [robot] },
    } as CnWatchRuleDraft
    expect(r.store.add(draft).ok).toBe(true)
    await r.advance('10:16')
    const found = entries(r.inbox)
    expect(found).toHaveLength(1)
    expect(found[0]!.title).toBe('涨停：模拟沪主板')
    expect(found[0]!.body).toContain('- 规则：涨停（不冷却）、机器人涨停（冷却 60 分钟）')
    const view = r.watch.view()
    const mine = view.rules.find((rule) => rule.name === '机器人涨停')!
    expect(view.status[mine.id]).toMatchObject({ check: { state: 'fired' }, last: { name: '模拟沪主板' }, today: 1 })
  })

  it('需要处理的规则推到它选的渠道；没选渠道推到所有开着的；只进收件箱的两档不推', async () => {
    const channels = fakeChannels([{}, {}, { enabled: false }])
    const r = await rig('10:00', channels)
    const [limitUp, broken] = r.store.rules()
    const { id: _a, builtin: _b, createdAt: _c, updatedAt: _d, ...upDraft } = limitUp!
    const { id: _e, builtin: _f, createdAt: _g, updatedAt: _h, ...brokenDraft } = broken!
    r.store.update(limitUp!.id, { ...upDraft, tier: 'action', channels: ['d1'] })
    r.store.update(broken!.id, { ...brokenDraft, tier: 'action', channels: [] })
    await r.advance('10:16')
    await r.advance('10:31')
    await r.advance('10:46')
    expect(channels.sent.map((message) => [message.code, message.targets])).toEqual([
      ['cn.limit_up', ['d1']],
      ['cn.limit_broken', ['d0', 'd1']],
    ])
    const body = channels.sent[0]!.body({ id: 'd1', name: '渠道1', preset: 'json', enabled: true, url: 'http://x' })
    expect(body).toMatchObject({
      code: 'cn.limit_up',
      subject: '605990.XSHG',
      text: expect.stringContaining('[需要处理] 涨停'),
    })
    const upEntry = entries(r.inbox).find((entry) => entry.title?.startsWith('涨停'))!
    expect(upEntry.body).toContain('- 推送：推到 渠道1')
    // 回封还是请知悉：不推，正文照旧写注意力路由的渠道与原因。
    expect(entries(r.inbox).find((entry) => entry.title?.startsWith('回封'))!.body).toContain('不推送（与持仓无关）')
  })

  it('选的板块成分只有 3 只（不到 5 只）：不判，规则行的结论是覆盖不足，写有效只数', async () => {
    const r = await rig('10:00')
    r.store.add({ ...draftOf('sector'), name: '机器人板块', targets: [robot], percent: 0.5 })
    await r.advance('10:01')
    const view = r.watch.view()
    const rule = view.rules.find((item) => item.name === '机器人板块')!
    expect(view.status[rule.id]?.check).toMatchObject({
      state: 'coverage',
      thin: { name: '机器人', validCount: 3, total: 3, coverage: 1 },
    })
  })

  it('盘外：每条规则的结论是不在盘中，关着的是已停用', async () => {
    const r = await rig('12:00')
    const first = r.store.rules()[0]!
    const { id: _a, builtin: _b, createdAt: _c, updatedAt: _d, ...draft } = first
    r.store.update(first.id, { ...draft, enabled: false })
    await r.watch.settled()
    const { status, rules } = r.watch.view()
    expect(status[rules[0]!.id]?.check?.state).toBe('disabled')
    expect(status[rules[1]!.id]?.check?.state).toBe('closed')
  })
})

describe('重启与推送记录', () => {
  it('停机那一段写明；当天的冷却接着用', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kc-cn-watch-'))
    dirs.push(dir)
    const boot = async (time: string) => {
      const clock = createManualClock(at(time))
      const store = createCnWatchStore({ file: join(dir, 'cn-watch-rules.json'), now: clock.now })
      const watch = createCnWatchService({
        scope: createScope([simAdapter()], clock),
        inbox: createInboxStore(),
        store,
      })
      open.push(watch)
      await watch.settled()
      return watch
    }
    const first = await boot('10:00')
    expect(first.view().gap).toEqual({ from: null, to: at('10:00') })
    first.close()
    const again = await boot('10:20')
    expect(again.view().gap).toEqual({ from: at('10:00'), to: at('10:20') })
  })

  it('停了、删了、静默中的渠道：记录里不写推到了它', async () => {
    const channels = fakeChannels([{ enabled: false }, {}])
    const r = await rig('10:00', channels)
    const [limitUp, broken] = r.store.rules()
    const { id: _a, builtin: _b, createdAt: _c, updatedAt: _d, ...upDraft } = limitUp!
    const { id: _e, builtin: _f, createdAt: _g, updatedAt: _h, ...brokenDraft } = broken!
    r.store.update(limitUp!.id, { ...upDraft, tier: 'action', channels: ['d0', 'gone'] })
    r.store.update(broken!.id, { ...brokenDraft, tier: 'action', channels: ['d1'] })
    channels.silenced = (event) => (event.code === 'cn.limit_broken' ? { note: '开会' } : undefined)
    await r.advance('10:16')
    await r.advance('10:31')
    expect(channels.sent).toEqual([])
    const body = (title: string) => entries(r.inbox).find((entry) => entry.title?.startsWith(title))!.body
    expect(body('涨停')).toContain('没有推送（渠道0 已停用、1 个渠道已删除）')
    expect(body('炸板')).toContain('静默中（开会），没有推到 渠道1')
  })
})

describe('改规则与坏文件', () => {
  it('自选成员同步（加了一只不相干的票）：今天触发过的记录和次数还在', async () => {
    const r = await rig('10:00')
    const scope = (symbols: string[]) => ({ type: 'watchlist' as const, id: 'w', name: '持仓', symbols })
    const draft = { ...draftOf('stock'), name: '自选涨停', scope: scope(['605990.XSHG']) } as CnWatchRuleDraft
    const added = r.store.add(draft)
    if (!added.ok) throw new Error('add failed')
    await r.advance('10:16')
    expect(r.watch.view().status[added.rule.id]?.today).toBe(1)
    r.store.update(added.rule.id, { ...draft, scope: scope(['605990.XSHG', '600000.XSHG']) } as CnWatchRuleDraft)
    await r.watch.settled()
    expect(r.watch.view().status[added.rule.id]).toMatchObject({ today: 1, last: { name: '模拟沪主板' } })
  })

  it('规则文件读不出来：不开面板也看得到——进收件箱，只写一条', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kc-cn-watch-'))
    dirs.push(dir)
    const file = join(dir, 'cn-watch-rules.json')
    writeFileSync(file, '{')
    const clock = createManualClock(at('10:00'))
    const inbox = createInboxStore()
    const store = createCnWatchStore({ file, now: clock.now, log: () => {} })
    const watch = createCnWatchService({ scope: createScope([simAdapter()], clock), inbox, store })
    open.push(watch)
    await watch.settled()
    clock.set(at('10:01'))
    await watch.settled()
    expect(entries(inbox).map((entry) => entry.title)).toEqual(['异动提醒停了：规则文件读不出来'])
  })
})

describe('HTTP 接口', () => {
  it('读规则与结论、新建、改（不合格写明字段）、删内置 409、删自己的、删没有的 404', async () => {
    const TOKEN = 'a'.repeat(43)
    const ORIGIN = 'http://127.0.0.1:5173'
    const { watch } = await rig('10:00')
    const hub = createCnWatchHub()
    hub.set(MAIN_PRINCIPAL, watch)
    const service = createService({ token: TOKEN, allowedOrigins: [ORIGIN], version: 't', cnWatch: hub })
    running.push(service)
    const port = await service.listen()
    const call = async (path: string, method = 'GET', body?: unknown) => {
      const reply = await send({
        port,
        path,
        method,
        headers: {
          ...goodHeaders(port, ORIGIN, TOKEN),
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
      return { status: reply.status, json: reply.body ? (JSON.parse(reply.body) as Record<string, any>) : null }
    }
    const listed = await call('/watch/cn/rules')
    expect(listed.status).toBe(200)
    expect(listed.json?.rules).toHaveLength(5)
    expect(listed.json?.channels).toBeNull()
    const made = await call('/watch/cn/rules', 'POST', { ...draftOf('seal'), name: '炸板预警' })
    expect(made.status).toBe(200)
    const id = made.json?.rule.id as string
    expect((await call(`/watch/cn/rules/${id}`, 'PUT', { ...draftOf('seal'), threshold: 0 })).json).toEqual({
      error: 'invalid',
      field: 'threshold',
      reason: 'range',
    })
    expect((await call(`/watch/cn/rules/${id}`, 'PUT', { ...draftOf('seal'), name: '改名' })).json?.rule.name).toBe(
      '改名',
    )
    expect((await call(`/watch/cn/rules/${listed.json?.rules[0].id}`, 'DELETE')).status).toBe(409)
    expect((await call(`/watch/cn/rules/${id}`, 'DELETE')).json).toEqual({ ok: true })
    expect((await call('/watch/cn/rules/nope', 'DELETE')).status).toBe(404)
  })
})
