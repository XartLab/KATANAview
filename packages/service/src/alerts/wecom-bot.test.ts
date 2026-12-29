// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { startFakeWecomBot, type FakeWecomBot } from '../dev/fake-wecom-bot.ts'
import { createMemoryVault } from '../dev/memory-vault.ts'
import type { MonitorEvent } from '../monitor/events.ts'
import { createRouter, type Destination } from './router.ts'
import { createAlertStore, MAX_DESTINATIONS } from './store.ts'
import {
  backoffMs,
  createWecomBotLink,
  fitMarkdown,
  rememberChat,
  sendWecomBot,
  type BotState,
  type WecomBotLink,
} from './wecom-bot.ts'
import { WECOM_BOT_MAX_BYTES } from './wecom-bot-message.ts'
import { createBotChannels } from './wecom-bots.ts'

// 企业微信智能机器人长连接（#3104）：对本机假服务端（dev/fake-wecom-bot.ts，按官方帧格式应答）跑订阅成功、凭证错、被挤下线、断线重连四种状态，
// 记会话、只发给勾的会话、测试发送没过不存。不连外网。

const fast = { heartbeatMs: 100, subscribeTimeoutMs: 1000, reconnectBaseMs: 50, reconnectCapMs: 200 }
const servers: FakeWecomBot[] = []
const links: WecomBotLink[] = []
const closers: (() => void)[] = []
afterEach(async () => {
  for (const link of links.splice(0)) link.close()
  for (const close of closers.splice(0)) close()
  for (const server of servers.splice(0)) await server.close()
})

async function fake() {
  const server = await startFakeWecomBot({ botId: 'bot-1', secret: 'right-secret' })
  servers.push(server)
  return server
}

function link(
  server: FakeWecomBot,
  secret = 'right-secret',
  extra: Partial<Parameters<typeof createWecomBotLink>[0]> = {},
) {
  const states: BotState[] = []
  const made = createWecomBotLink({
    botId: 'bot-1',
    secret,
    url: server.url,
    timing: fast,
    onState: (state) => states.push(state),
    ...extra,
  })
  links.push(made)
  return { link: made, states }
}

async function until(check: () => boolean, ms = 3000) {
  const deadline = Date.now() + ms
  while (!check()) {
    if (Date.now() > deadline) throw new Error('timed out')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describe('长连接的四种状态', () => {
  it('订阅成功：已连上，用户发话、进会话都记下会话（单聊记 userid，群记 chatid）', async () => {
    const server = await fake()
    const { link: bot } = link(server)
    await until(() => bot.state().kind === 'online')
    expect(server.subscribes).toBe(1)
    server.say({ type: 'single', userid: 'zhangsan' })
    server.say({ type: 'group', chatid: 'wrkSFfCgAA', userid: 'lisi' })
    server.enter('wangwu')
    await until(() => bot.chats().length === 3)
    expect(
      bot
        .chats()
        .map((chat) => [chat.id, chat.type])
        .sort((a, b) => a[0]!.localeCompare(b[0]!)),
    ).toEqual([
      ['wangwu', 'single'],
      ['wrkSFfCgAA', 'group'],
      ['zhangsan', 'single'],
    ])
  })

  it('凭证错：写「凭证不对」，停下不重连', async () => {
    const server = await fake()
    const { link: bot } = link(server, 'wrong-secret')
    await until(() => bot.state().kind === 'auth')
    const state = bot.state()
    expect(state.kind === 'auth' && state.code).toBe(40001)
    await sleep(400)
    expect(bot.state().kind).toBe('auth')
    expect(server.subscribes).toBe(0)
  })

  it('被别处挤下线：收到 disconnected_event 后停在「被挤下线」，不抢回；点重新连接才再连', async () => {
    const server = await fake()
    const { link: here } = link(server)
    await until(() => here.state().kind === 'online')
    // 另一台机器用同一个机器人连上：服务端挤掉旧连接。
    const { link: there } = link(server)
    await until(() => here.state().kind === 'kicked')
    await until(() => there.state().kind === 'online')
    await sleep(400)
    expect(here.state().kind).toBe('kicked')
    expect(there.state().kind).toBe('online')
    expect(server.subscribes).toBe(2)
    there.close()
    here.reconnect()
    await until(() => here.state().kind === 'online')
    expect(server.subscribes).toBe(3)
  })

  it('断线：重连中（第 1 次、退避后）再连上', async () => {
    const server = await fake()
    const { link: bot, states } = link(server)
    await until(() => bot.state().kind === 'online')
    server.drop()
    await until(() => bot.state().kind === 'online' && server.subscribes === 2)
    const retry = states.find((state) => state.kind === 'retrying')
    expect(retry).toMatchObject({ kind: 'retrying', attempt: 1 })
    expect(retry && retry.kind === 'retrying' && retry.next - retry.since).toBe(fast.reconnectBaseMs)
  })

  it('心跳连着两次没回执：当连接已死，走重连', async () => {
    const server = await fake()
    const { link: bot, states } = link(server)
    await until(() => bot.state().kind === 'online')
    server.ignorePings = true
    await until(() => states.some((state) => state.kind === 'retrying'))
    server.ignorePings = false
    await until(() => bot.state().kind === 'online')
  })

  it('退避：1 秒起翻倍、封顶 30 秒（官方 SDK 的数）', () => {
    const timing = { reconnectBaseMs: 1000, reconnectCapMs: 30_000 }
    expect([1, 2, 3, 4, 5, 6, 7].map((n) => backoffMs(n, timing))).toEqual([
      1000, 2000, 4000, 8000, 16_000, 30_000, 30_000,
    ])
  })
})

describe('发送', () => {
  it('只发给勾的会话：每个会话一条 aibot_send_msg，markdown 原样带上', async () => {
    const server = await fake()
    const { link: bot } = link(server)
    await until(() => bot.state().kind === 'online')
    const result = await sendWecomBot(bot, { name: '机器人', picked: ['zhangsan', 'wrkSFfCgAA'] }, '**提醒触发**')
    expect(result).toEqual({ ok: true, attempts: 1 })
    expect(server.sent).toEqual([
      { chatid: 'zhangsan', msgtype: 'markdown', content: '**提醒触发**' },
      { chatid: 'wrkSFfCgAA', msgtype: 'markdown', content: '**提醒触发**' },
    ])
  })

  it('企业微信拒收：写 errcode，不重试；没勾会话、没连上都失败并写原因', async () => {
    const server = await fake()
    const { link: bot } = link(server)
    await until(() => bot.state().kind === 'online')
    server.sendErrcode = 93006
    const rejected = await sendWecomBot(bot, { name: '机器人', picked: ['zhangsan'] }, 'x', { retryDelayMs: 0 })
    expect(rejected).toMatchObject({ ok: false, attempts: 1 })
    expect(!rejected.ok && rejected.reason).toContain('errcode 93006')
    const none = await sendWecomBot(bot, { name: '机器人', picked: [] }, 'x')
    expect(!none.ok && none.reason).toBe('机器人：还没勾收提醒的会话')
    bot.close()
    const offline = await sendWecomBot(bot, { name: '机器人', picked: ['zhangsan'] }, 'x', { retryDelayMs: 0 })
    expect(!offline.ok && offline.reason).toContain('机器人没连上')
  })

  it('超长按字节截到上限内，末尾写「全文见 KATANAview」', () => {
    const long = '涨'.repeat(10_000)
    const cut = fitMarkdown(long)
    expect(Buffer.byteLength(cut)).toBeLessThanOrEqual(WECOM_BOT_MAX_BYTES)
    expect(cut.endsWith('全文见 KATANAview')).toBe(true)
    expect(fitMarkdown('短的')).toBe('短的')
  })

  it('会话表：同一个只更新时刻，超过上限丢最久没动静的', () => {
    let list = rememberChat([], { id: 'a', type: 'single', at: 1 }, 2)
    list = rememberChat(list, { id: 'b', type: 'group', at: 2 }, 2)
    list = rememberChat(list, { id: 'a', type: 'single', at: 3 }, 2)
    expect(list.map((chat) => chat.id)).toEqual(['a', 'b'])
    list = rememberChat(list, { id: 'c', type: 'single', at: 4 }, 2)
    expect(list.map((chat) => chat.id)).toEqual(['c', 'a'])
  })
})

describe('会话表满了：勾着的会话不被挤掉（#3113 评审）', () => {
  it('超过上限只淘汰没勾的最旧会话；全是勾着的就不再记新会话', () => {
    let list = rememberChat([], { id: 'old-picked', type: 'single', at: 1 }, 2, new Set(['old-picked']))
    list = rememberChat(list, { id: 'b', type: 'group', at: 2 }, 2, new Set(['old-picked']))
    list = rememberChat(list, { id: 'c', type: 'single', at: 3 }, 2, new Set(['old-picked']))
    expect(list.map((chat) => chat.id)).toEqual(['c', 'old-picked'])
    const full = new Set(['c', 'old-picked'])
    expect(rememberChat(list, { id: 'd', type: 'single', at: 4 }, 2, full).map((chat) => chat.id)).toEqual([
      'c',
      'old-picked',
    ])
  })

  it('存档：51 个会话进来，最早勾上的那个还在表里、还能改勾选，表满时写明', () => {
    const vault = createMemoryVault()
    const store = createAlertStore({ vault })
    const first = { id: 'u0', type: 'single' as const, at: 1 }
    const added = store.addBotDestination({
      name: '机器人',
      botId: 'bot-1',
      secret: 's',
      chats: [first],
      picked: ['u0'],
    })
    if ('error' in added) throw new Error(added.error)
    const chats = [
      first,
      ...Array.from({ length: 50 }, (_, n) => ({ id: `u${n + 1}`, type: 'single' as const, at: n + 2 })),
    ]
    // 长连接那边按勾选淘汰后交过来的表，存档再按勾选收一遍。
    store.setBotChats(added.id, chats)
    const view = store.destinations()[0]!.bot!
    expect(view.chats).toHaveLength(50)
    expect(view.chats.some((chat) => chat.id === 'u0')).toBe(true)
    expect(view.full).toBe(false)
    expect(store.setBotPicked(added.id, ['u0', 'u50'])).toBe(true)
    store.setBotPicked(
      added.id,
      view.chats.map((chat) => chat.id),
    )
    expect(store.destinations()[0]!.bot!.full).toBe(true)
  })

  it('长连接：表满时新会话不挤掉勾着的', async () => {
    const server = await fake()
    const picked = ['zhangsan']
    const { link: bot } = link(server, 'right-secret', {
      chats: [{ id: 'zhangsan', type: 'single', at: 1 }],
      keep: () => picked,
      maxChats: 1,
    })
    await until(() => bot.state().kind === 'online')
    server.say({ type: 'single', userid: 'lisi' })
    server.say({ type: 'single', userid: 'zhangsan' })
    await until(() => (bot.chats()[0]?.at ?? 0) > 1)
    expect(bot.chats().map((chat) => chat.id)).toEqual(['zhangsan'])
  })
})

describe('存档里的机器人配置', () => {
  it('alerts.json 里缺机器人配置：渠道还在列表里但不带 bot、不投递，日志写明；不当成「没勾会话」', () => {
    const dir = mkdtempSync(join(tmpdir(), 'katana-bot-'))
    const file = join(dir, 'alerts.json')
    const vault = createMemoryVault()
    const added = createAlertStore({ file, vault }).addBotDestination({
      name: '机器人',
      botId: 'bot-1',
      secret: 'right-secret',
      chats: [{ id: 'u0', type: 'single', at: 1 }],
      picked: ['u0'],
    })
    if ('error' in added) throw new Error(added.error)
    const stored = JSON.parse(readFileSync(file, 'utf8')) as { destinations: Record<string, unknown>[] }
    expect(JSON.stringify(stored)).not.toContain('right-secret')
    delete stored.destinations[0]!.bot
    writeFileSync(file, JSON.stringify(stored))
    const logs: string[] = []
    const store = createAlertStore({ file, vault, log: (message) => logs.push(message) })
    expect(store.destinations()).toHaveLength(1)
    expect(store.destinations()[0]).not.toHaveProperty('bot')
    expect(store.resolved()).toEqual([])
    expect(store.setBotPicked(added.id, [])).toBe(false)
    expect(logs).toEqual([expect.stringContaining('bot settings')])
    expect(store.removeDestination(added.id)).toBe(true)
  })

  it('勾了会话表里没有的会话：拒绝保存，不悄悄丢掉那一个', () => {
    const store = createAlertStore({ vault: createMemoryVault() })
    expect(
      store.addBotDestination({
        name: '机器人',
        botId: 'bot-1',
        secret: 's',
        chats: [{ id: 'u0', type: 'single', at: 1 }],
        picked: ['u0', 'gone'],
      }),
    ).toEqual({ error: 'invalid' })
    expect(store.destinations()).toEqual([])
  })
})

describe('进通知路由', () => {
  it('一条要处理的提醒经路由发到勾的会话，没勾的不收', async () => {
    const server = await fake()
    const { link: bot } = link(server, 'right-secret', {
      chats: [
        { id: 'zhangsan', type: 'single', at: 1 },
        { id: 'lisi', type: 'single', at: 1 },
      ],
    })
    await until(() => bot.state().kind === 'online')
    const destination: Destination = {
      id: 'd00000001',
      name: '企业微信机器人',
      preset: 'wecom-bot',
      botId: 'bot-1',
      secret: 'right-secret',
      picked: ['zhangsan'],
      chats: [],
      enabled: true,
    }
    const pending: (() => void)[] = []
    const router = createRouter({
      now: () => 0,
      after: (_ms, run) => {
        pending.push(run)
        return () => {}
      },
      destinations: () => [destination],
      silences: () => [],
      publish: () => {},
      isOpen: () => true,
      bot: (target, content) => sendWecomBot(bot, target, content),
      failed: () => {},
    })
    closers.push(() => router.close())
    const event: MonitorEvent = {
      id: 'e1',
      at: Date.UTC(2026, 11, 24, 2, 0),
      tier: 'action',
      needsAction: true,
      code: 'alert.price',
      subject: '600519.XSHG',
      detail: '最新价 1500 高于 1490',
      resolvedAt: null,
    }
    router.handle(event)
    for (const run of pending.splice(0)) run()
    await router.settled()
    expect(server.sent.map((item) => item.chatid)).toEqual(['zhangsan'])
    expect(server.sent[0]!.content).toContain('**提醒触发**')
    expect(server.sent[0]!.content).toContain('600519.XSHG 最新价 1500 高于 1490')
    expect(router.deliveries()[0]).toMatchObject({ destination: '企业微信机器人', ok: true })
  })
})

describe('添加：先连草稿，测试发送没过不存', () => {
  function channels(server: FakeWecomBot) {
    const store = createAlertStore({ vault: createMemoryVault() })
    const made = createBotChannels({
      store,
      link: { url: server.url, timing: fast, send: { retryDelayMs: 0 } },
      now: Date.now,
    })
    closers.push(() => made.close())
    return { store, bots: made }
  }

  /** 草稿连上、记满 count 个单聊（u0 最旧）。 */
  async function draftWith(server: FakeWecomBot, bots: ReturnType<typeof channels>['bots'], count: number) {
    const draft = bots.connect('bot-1', 'right-secret')
    if ('error' in draft) throw new Error(draft.error)
    await until(() => bots.draft(draft.id)?.state.kind === 'online')
    for (let n = 0; n < count; n += 1) {
      server.say({ type: 'single', userid: `u${n}` })
      await until(() => bots.draft(draft.id)!.chats.some((chat) => chat.id === `u${n}`))
      await new Promise((resolve) => setTimeout(resolve, 2))
    }
    return draft.id
  }

  it('渠道名跟邮件渠道同一套：里面的邮箱打码、重名加序号；满了在发测试消息之前就拒绝', async () => {
    const server = await fake()
    const { store, bots } = channels(server)
    const webhook = { url: 'https://example.test/hook', preset: 'json' as const }
    store.addDestination({ name: 'b***@example.test', ...webhook })
    const id = await draftWith(server, bots, 1)
    const added = await bots.save(id, { name: 'bot@example.test', picked: ['u0'] })
    expect(added).toMatchObject({ name: 'b***@example.test 2' })
    for (let n = store.destinations().length; n < MAX_DESTINATIONS; n += 1)
      store.addDestination({ name: `h${n}`, ...webhook })
    const other = bots.connect('bot-2', 'right-secret')
    if ('error' in other) throw new Error(other.error)
    expect(store.prepareBot({ name: 'x', botId: 'bot-2', secret: 's' })).toEqual({ error: 'too_many' })
  })

  it('等测试回执时又进来新会话：勾着的最旧会话不被挤掉，存下后提醒还发得到', async () => {
    const server = await fake()
    const { store, bots } = channels(server)
    const id = await draftWith(server, bots, 50)
    server.holdSends = true
    const pending = bots.save(id, { name: '机器人', picked: ['u0'] })
    await server.waitFor(1)
    server.say({ type: 'single', userid: 'u50' })
    await until(() => bots.draft(id)!.chats.some((chat) => chat.id === 'u50'))
    server.holdSends = false
    server.release()
    expect(await pending).toMatchObject({ preset: 'wecom-bot' })
    const [row] = store.resolved()
    expect(row).toMatchObject({ preset: 'wecom-bot', picked: ['u0'] })
    expect(await bots.send(row as never, '下一条提醒')).toMatchObject({ ok: true })
    expect(server.sent.at(-1)!.chatid).toBe('u0')
  })

  it('等测试回执时取消了草稿（关了表单、改了凭证）：什么都不存', async () => {
    const server = await fake()
    const { store, bots } = channels(server)
    const id = await draftWith(server, bots, 1)
    server.holdSends = true
    const pending = bots.save(id, { name: '机器人', picked: ['u0'] })
    await server.waitFor(1)
    server.holdSends = false
    server.release()
    bots.cancel(id)
    expect(await pending).toEqual({ error: 'not_found' })
    expect(store.destinations()).toEqual([])
  })

  it('企业微信的 errmsg 里回显了 Secret：失败原因里抹掉', async () => {
    const server = await fake()
    const { bots } = channels(server)
    const id = await draftWith(server, bots, 1)
    server.sendErrcode = 93006
    server.sendErrmsg = `bad secret right-secret`
    const failed = await bots.save(id, { name: '机器人', picked: ['u0'] })
    expect(failed).toEqual({ failed: expect.stringContaining('errcode 93006') })
    expect(JSON.stringify(failed)).not.toContain('right-secret')
  })

  it('凭证对、会话进来、勾上：测试消息发到才存，草稿那条连接直接转正（不再订阅一次）', async () => {
    const server = await fake()
    const { store, bots } = channels(server)
    const draft = bots.connect('bot-1', 'right-secret')
    if ('error' in draft) throw new Error(draft.error)
    await until(() => bots.draft(draft.id)?.state.kind === 'online')
    server.say({ type: 'single', userid: 'zhangsan' })
    await until(() => (bots.draft(draft.id)?.chats.length ?? 0) === 1)

    server.sendErrcode = 93006
    const failed = await bots.save(draft.id, { name: '机器人', picked: ['zhangsan'] })
    expect(failed).toEqual({ failed: expect.stringContaining('errcode 93006') })
    expect(store.destinations()).toEqual([])

    server.sendErrcode = 0
    const saved = await bots.save(draft.id, { name: '机器人', picked: ['zhangsan'] })
    expect(saved).toMatchObject({ preset: 'wecom-bot' })
    const [row] = store.destinations()
    expect(row).toMatchObject({ preset: 'wecom-bot', bot: { botId: 'bot-1', picked: ['zhangsan'] } })
    expect(JSON.stringify(row)).not.toContain('right-secret')
    expect(server.subscribes).toBe(1)
    expect(bots.state(row!.id).kind).toBe('online')
    expect(bots.draft(draft.id)).toBeNull()
    // 转正后新进来的会话记到渠道上。
    server.say({ type: 'group', chatid: 'wrkGroup', userid: 'lisi' })
    await until(() => (store.destinations()[0]?.bot?.chats.length ?? 0) === 2)
    // 同一个机器人不能再加一个渠道。
    expect(bots.connect('bot-1', 'right-secret')).toEqual({ error: 'bot_exists' })
  })
})
