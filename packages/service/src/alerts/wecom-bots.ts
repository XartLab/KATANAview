// SPDX-License-Identifier: AGPL-3.0-only
/* oxlint-disable katana-i18n/no-cjk-literal -- 失败原因这一版只有中文（同 webhook.ts 的说明） */
// 智能机器人渠道的长连接们（#3104）：一个渠道一条长连接（一个机器人只能连一处），加上「添加中」的草稿连接。
// 添加的流程（设计见 #3104 第 4、5 条）：填 BotID 与 Secret → 先连上（草稿，不存）→ 用户在企业微信里给机器人发话或拉进群，会话出现 →
// 勾会话 → 保存前先给勾的会话发测试消息，发不出去不存、草稿留着改；发出去了才存，草稿那条连接直接转成渠道的连接（不断开重连，免得自己挤自己）。
// 草稿没人看就关：设置页每秒问一次草稿的状态（前端 MONITOR_POLL_MS），DRAFT_IDLE_MS 内一次都没问，当表单已经关了。

import type { AlertStore, DestinationView } from './store.ts'
import { testMarkdown } from './wecom-bot-message.ts'
import {
  createWecomBotLink,
  sendWecomBot,
  stateText,
  type BotChat,
  type BotSendOptions,
  type BotState,
  type BotTiming,
  type WecomBotDestination,
  type WecomBotLink,
} from './wecom-bot.ts'
import type { SendResult } from './webhook.ts'

/** 草稿多久没人问就关：设置页每秒问一次，60 次没问到算表单关了（推导，起步值）。 */
export const DRAFT_IDLE_MS = 60_000

export type BotLinkOptions = {
  /** 连接地址：开发与测试换成本机假服务端；不给是官方地址。 */
  url?: string
  timing?: Partial<BotTiming>
  send?: BotSendOptions
}

export type DraftView = { state: BotState; chats: BotChat[] }

export type BotChannels = {
  /** 按存档开关各渠道的连接：开着的连上，关了的、删了的断开。 */
  sync(): void
  /** 渠道的连接状态（停用的是 stopped）。 */
  state(id: string): BotState
  /** 给路由用：发一段 markdown 到渠道勾的会话。 */
  send(destination: WecomBotDestination & { id: string }, content: string): Promise<SendResult>
  /** 测试发送（设置里的「发测试消息」）。 */
  test(destination: WecomBotDestination & { id: string }): Promise<SendResult>
  reconnect(id: string): boolean
  /** 添加：先连一条草稿。同一个 BotID 已有渠道回 bot_exists。 */
  connect(botId: string, secret: string): { id: string } | { error: string }
  draft(id: string): DraftView | null
  /** 保存草稿：先给勾的会话发测试消息，都发到了才存。 */
  save(
    id: string,
    input: { name: string; picked: readonly string[] },
  ): Promise<{ ok: true; destination: DestinationView } | { ok: false; reason: string } | { error: string }>
  cancel(id: string): boolean
  close(): void
}

type Draft = { link: WecomBotLink; botId: string; secret: string; idle: ReturnType<typeof setTimeout> }

export function createBotChannels(options: {
  store: Pick<AlertStore, 'resolved' | 'addBotDestination' | 'setBotChats' | 'botIds' | 'destinations'>
  link?: BotLinkOptions
  now: () => number
  /** 渠道断了要人处理（凭证不对、被挤下线）：告诉事件流。 */
  down?: (name: string, detail: string) => void
}): BotChannels {
  const { store, now } = options
  const links = new Map<string, WecomBotLink>()
  const drafts = new Map<string, Draft>()
  const linkOptions = {
    ...(options.link?.url ? { url: options.link.url } : {}),
    timing: options.link?.timing ?? {},
    now,
  }

  const watchState = (name: () => string) => (state: BotState) => {
    if (state.kind === 'auth' || state.kind === 'kicked') options.down?.(name(), stateText(state, now()))
  }

  const bots = () =>
    store
      .resolved()
      .flatMap((item) =>
        item.preset === 'wecom-bot' ? [item as WecomBotDestination & { id: string; enabled: boolean }] : [],
      )

  const handlersFor = (bot: WecomBotDestination & { id: string }) => ({
    onChats: (next: BotChat[]) => store.setBotChats(bot.id, next),
    keep: () => store.destinations().find((item) => item.id === bot.id)?.bot?.picked ?? [],
    onState: watchState(() => bots().find((item) => item.id === bot.id)?.name ?? bot.name),
  })
  const startLink = (bot: WecomBotDestination & { id: string }) =>
    createWecomBotLink({
      ...linkOptions,
      botId: bot.botId,
      secret: bot.secret,
      chats: bot.chats,
      ...handlersFor(bot),
    })

  const dropDraft = (id: string) => {
    const draft = drafts.get(id)
    if (!draft) return false
    clearTimeout(draft.idle)
    drafts.delete(id)
    draft.link.close()
    return true
  }
  const touch = (id: string, draft: Draft) => {
    clearTimeout(draft.idle)
    draft.idle = setTimeout(() => dropDraft(id), DRAFT_IDLE_MS)
    draft.idle.unref?.()
  }

  const sync = () => {
    const wanted = new Map(bots().map((bot) => [bot.id, bot]))
    for (const [id, link] of links) {
      const bot = wanted.get(id)
      if (!bot || !bot.enabled || bot.botId !== link.botId) {
        link.close()
        links.delete(id)
      }
    }
    for (const bot of wanted.values()) if (bot.enabled && !links.has(bot.id)) links.set(bot.id, startLink(bot))
  }

  const sendWith = (
    link: WecomBotLink | undefined,
    destination: Pick<WecomBotDestination, 'name' | 'picked'>,
    content: string,
  ) => sendWecomBot(link, destination, content, options.link?.send)

  return {
    sync,
    state: (id) => links.get(id)?.state() ?? { kind: 'stopped', since: now() },
    send: (destination, content) => sendWith(links.get(destination.id), destination, content),
    test: (destination) => sendWith(links.get(destination.id), destination, testMarkdown(destination.name)),
    reconnect(id) {
      const link = links.get(id)
      if (!link) return false
      link.reconnect()
      return true
    },
    connect(botId, secret) {
      const id = botId.trim()
      if (id === '' || secret.trim() === '') return { error: 'invalid' }
      if (store.botIds().includes(id)) return { error: 'bot_exists' }
      // 同一个 BotID 的旧草稿（用户点了两次「连接」）先关掉，免得两条草稿互相挤。
      for (const [key, draft] of drafts) if (draft.botId === id) dropDraft(key)
      const key = `w${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`
      const draft: Draft = {
        link: createWecomBotLink({ ...linkOptions, botId: id, secret: secret.trim() }),
        botId: id,
        secret: secret.trim(),
        idle: setTimeout(() => {}, 0),
      }
      drafts.set(key, draft)
      touch(key, draft)
      return { id: key }
    },
    draft(id) {
      const draft = drafts.get(id)
      if (!draft) return null
      touch(id, draft)
      return { state: draft.link.state(), chats: draft.link.chats() }
    },
    async save(id, input) {
      const draft = drafts.get(id)
      if (!draft) return { error: 'not_found' }
      touch(id, draft)
      const picked = [...new Set(input.picked)]
      const known = new Set(draft.link.chats().map((chat) => chat.id))
      if (picked.length === 0 || picked.some((chat) => !known.has(chat))) return { error: 'invalid' }
      const name = input.name.trim()
      // 等回执期间还会进来新会话：这次勾的先护住，免得会话表满了把它们挤掉。
      draft.link.watch({ keep: () => picked })
      const tested = await sendWith(draft.link, { name, picked }, testMarkdown(name))
      // 等回执期间草稿没了（取消、改了凭证重新连、服务要停）：什么都不存。
      if (drafts.get(id) !== draft) return { error: 'not_found' }
      if (!tested.ok) {
        // 原因带着渠道名前缀（同 webhook.ts）；这里就在这个表单里，去掉前缀。
        const reason = tested.reason.startsWith(`${name}：`) ? tested.reason.slice(name.length + 1) : tested.reason
        return { ok: false, reason }
      }
      const added = store.addBotDestination({
        name,
        botId: draft.botId,
        secret: draft.secret,
        chats: draft.link.chats(),
        picked,
      })
      if ('error' in added) return added
      // 草稿那条连接转成渠道的连接：不断开重连（重连会自己挤自己，还要再等一轮订阅）。
      clearTimeout(draft.idle)
      drafts.delete(id)
      const bot = bots().find((item) => item.id === added.id)
      if (bot) {
        draft.link.watch(handlersFor(bot))
        links.set(bot.id, draft.link)
      } else draft.link.close()
      return { ok: true, destination: added }
    },
    cancel: (id) => dropDraft(id),
    close() {
      for (const id of drafts.keys()) dropDraft(id)
      for (const link of links.values()) link.close()
      links.clear()
    },
  }
}
