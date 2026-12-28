// SPDX-License-Identifier: AGPL-3.0-only
// 告警的存档（#1991 M1，决策记录 0041 第 1 条：告警存在本机服务里）：价格告警簿（格式与增删改在 @katanaview/alerts）、监控规则、静默、通知渠道。
// 落在数据目录的 alerts.json（原子替换：先写临时文件再改名）；没有数据目录就只在内存。
// 渠道的地址（URL）是秘密（飞书、Telegram 的 token 在里面）：只存进密钥保险箱（名字 alert-dest-<id>），alerts.json 里只有名字、预设、chatId、开关；
// 保险箱用不了就拒绝保存，不退回明文。接口返回给界面的渠道只带主机名，不带完整地址。
// 邮件渠道（#3089）：发信服务器、端口、加密方式、发件人、收件人、用户名、授权码整份存进保险箱（同一个名字 alert-dest-<id>），alerts.json 里同样只有名字、预设、开关；
// 界面看到服务器、端口、加密方式与收发件人（是用户自己填的、要认得出），授权码只回「已设置」。
// 企业微信智能机器人渠道（#3104）：BotID 与 Secret 存进保险箱（同一个名字 alert-dest-<id>）；记下的会话（编号、单聊或群、最近一次时刻）与勾了哪几个
// 在 alerts.json 里（不是秘密，要在设置里列出来勾），会话表最多 MAX_CHATS 个。界面看得到 BotID（认得出是哪个机器人），Secret 只回「已设置」。
// 邮件 HTML 的涨跌色跟外观设置里的涨跌约定：页面同步过来的最后一次存在 alerts.json 的 updown（不是秘密）。

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { decodeAlerts, type AlertBook } from '@katanaview/alerts'
import type { SecretVault } from '../secrets/vault.ts'
import type { Tier } from '../monitor/events.ts'
import { TIERS } from '../monitor/events.ts'
import { checkDestination, type WebhookPreset } from './webhook.ts'
import {
  checkEmailDestination,
  EMAIL_SECURITIES,
  loginOf,
  maskAddresses,
  parseRecipients,
  type EmailDestination,
  type EmailSecurity,
} from './email.ts'
import { DEFAULT_UPDOWN, UPDOWNS, type UpDown } from './email-message.ts'
import { MAX_CHATS, rememberChat, type BotChat, type WecomBotDestination } from './wecom-bot.ts'
import type { Destination, Silence } from './router.ts'

const PRESETS: readonly ChannelPreset[] = [
  'feishu',
  'wecom',
  'dingtalk',
  'slack',
  'discord',
  'telegram',
  'json',
  'email',
  'wecom-bot',
]

export type ChannelPreset = WebhookPreset | 'email' | 'wecom-bot'
const DESTINATION_ID = /^d[0-9a-f]{8}$/
export const MAX_RULES = 50
export const MAX_SILENCES = 50
export const MAX_DESTINATIONS = 10

/** 监控规则：目标组件的某个读数到了阈值就出一条事件（Grafana 的告警规则：条件加标签；这里标签只有目标与级别）。 */
export type HealthRule = {
  id: string
  name: string
  /** 组件 id：instance:<实例号>、account:<连接>、source:<数据源>、engine；instance:* 是所有实例。 */
  target: string
  /** errors：窗口内的错误次数；latencyP95：窗口内延迟的 p95（毫秒）。 */
  metric: 'errors' | 'latencyP95'
  /** 读数大于等于它就触发。 */
  threshold: number
  tier: Tier
  /** 只发给这几个渠道（渠道 id）；不写是所有开着的渠道。 */
  destinations?: string[]
}

/** 智能机器人渠道记下的会话与勾了哪几个（#3104）。 */
export type BotMeta = { chats: BotChat[]; picked: string[] }

export type DestinationMeta = {
  id: string
  name: string
  preset: ChannelPreset
  chatId?: string
  enabled: boolean
  bot?: BotMeta
}

/** 智能机器人渠道给界面看的：BotID、记下的会话、勾了哪几个；Secret 不回。连接状态由监控服务另外填。 */
export type BotView = {
  botId: string
  chats: BotChat[]
  picked: string[]
  /** 会话表满了、又全勾着：新会话不再记下（取消勾几个才能记新的）。 */
  full: boolean
}

/** 邮件渠道给界面看的：除了授权码都回（用户自己填的，要认得出发到哪），授权码只回有没有。 */
export type MailView = {
  host: string
  port: number
  security: EmailSecurity
  from: string
  to: string[]
  username?: string
  passwordSet: boolean
}

/** 界面看到的渠道：不含地址与密钥，只有主机名（认得出是哪个）和有没有设签名密钥；邮件渠道多一份 mail。 */
export type DestinationView = Omit<DestinationMeta, 'bot'> & {
  host: string | null
  signed: boolean
  mail?: MailView
  bot?: BotView
}

/** 添加智能机器人渠道的输入：连好的那一条记下的会话一起存下。 */
export type BotInput = {
  name: string
  botId: string
  secret: string
  chats: readonly BotChat[]
  picked: readonly string[]
}

const BOT_ID = /^[\x21-\x7e]{1,128}$/
const CHAT_ID = /^[^\s]{1,128}$/

/** 添加邮件渠道的输入（收件人可以是一串，按 parseRecipients 拆）。 */
export type EmailInput = {
  name: string
  host: string
  port: number
  security: EmailSecurity
  from: string
  to: string | readonly string[]
  username?: string
  password?: string
}

type Stored = {
  v: 1
  prices: AlertBook
  rules: HealthRule[]
  silences: Silence[]
  destinations: DestinationMeta[]
  updown?: UpDown
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

export function decodeRule(value: unknown): HealthRule | null {
  if (!isRecord(value)) return null
  const { id, name, target, metric, threshold, tier } = value
  if (typeof id !== 'string' || id === '' || id.length > 64) return null
  if (typeof name !== 'string' || name.trim() === '' || name.length > 100) return null
  if (typeof target !== 'string' || !/^(engine|(instance|account|source):[^\s]{1,64})$/.test(target)) return null
  if (metric !== 'errors' && metric !== 'latencyP95') return null
  if (!finite(threshold) || threshold <= 0) return null
  if (!TIERS.includes(tier as Tier)) return null
  const picked = Array.isArray(value.destinations)
    ? [
        ...new Set(
          value.destinations.filter((item): item is string => typeof item === 'string' && DESTINATION_ID.test(item)),
        ),
      ]
    : []
  return {
    id,
    name: name.trim(),
    target,
    metric,
    threshold,
    tier: tier as Tier,
    ...(picked.length > 0 ? { destinations: picked.slice(0, MAX_DESTINATIONS) } : {}),
  }
}

export function decodeSilence(value: unknown): Silence | null {
  if (!isRecord(value)) return null
  const { id, from, to, code, subject, note } = value
  if (typeof id !== 'string' || id === '' || !finite(from) || !finite(to) || to <= from) return null
  if (code !== undefined && (typeof code !== 'string' || code === '' || code.length > 64)) return null
  if (subject !== undefined && (typeof subject !== 'string' || subject === '' || subject.length > 128)) return null
  return {
    id,
    from,
    to,
    ...(code ? { code } : {}),
    ...(subject ? { subject } : {}),
    note: typeof note === 'string' ? note.slice(0, 200) : '',
  }
}

function decodeChat(value: unknown): BotChat | null {
  if (!isRecord(value)) return null
  const { id, type, at } = value
  if (typeof id !== 'string' || !CHAT_ID.test(id) || (type !== 'single' && type !== 'group') || !finite(at)) return null
  return { id, type, at }
}

/** 会话表按时刻收进上限，勾着的不丢（rememberChat 的规矩）。 */
const chatsKeeping = (value: unknown, keep: ReadonlySet<string>) =>
  (Array.isArray(value) ? value : [])
    .flatMap((item) => decodeChat(item) ?? [])
    .sort((a, b) => a.at - b.at)
    .reduce<BotChat[]>((list, chat) => rememberChat(list, chat, MAX_CHATS, keep), [])

/** 会话表与勾选按同一套规矩收一遍（不认识的项丢掉、超上限按 rememberChat 淘汰）。 */
function botMeta(chats: readonly unknown[], picked: readonly unknown[]): BotMeta {
  const kept = [...new Set(picked.filter((item): item is string => typeof item === 'string' && CHAT_ID.test(item)))]
  return { chats: chatsKeeping(chats, new Set(kept)), picked: kept.slice(0, MAX_CHATS) }
}

/** alerts.json 里的机器人配置；缺了或形状不对就是没有（渠道列出来让人删掉重加，不投递），不拿空表顶上。 */
function decodeBot(value: unknown): BotMeta | undefined {
  if (!isRecord(value) || !Array.isArray(value.chats) || !Array.isArray(value.picked)) return undefined
  return botMeta(value.chats, value.picked)
}

function decodeMeta(value: unknown): DestinationMeta | null {
  if (!isRecord(value)) return null
  const { id, name, preset, chatId, enabled } = value
  if (typeof id !== 'string' || !DESTINATION_ID.test(id) || typeof name !== 'string' || name.trim() === '') return null
  if (!PRESETS.includes(preset as ChannelPreset)) return null
  const bot = decodeBot(value.bot)
  return {
    id,
    name: name.trim().slice(0, 60),
    preset: preset as ChannelPreset,
    ...(typeof chatId === 'string' && chatId !== '' ? { chatId } : {}),
    enabled: enabled !== false,
    ...(preset === 'wecom-bot' && bot ? { bot } : {}),
  }
}

/** 「先发测试、发出去才存」的回答：存下的渠道；没过检查的 error；测试没发出去的 failed（原因里不带渠道名）。 */
export type TestedSave = DestinationView | { error: string } | { failed: string }

export type AlertStore = {
  prices(): AlertBook
  setPrices(book: AlertBook): void
  rules(): readonly HealthRule[]
  addRule(rule: Omit<HealthRule, 'id'>): HealthRule | { error: string }
  removeRule(id: string): boolean
  silences(): readonly Silence[]
  addSilence(silence: Omit<Silence, 'id'>): Silence | { error: string }
  removeSilence(id: string): boolean
  destinations(): DestinationView[]
  /** 路由要用的：带地址的渠道（保险箱读不出来的那一个跳过）。 */
  resolved(): Destination[]
  addDestination(input: {
    name: string
    url: string
    preset: WebhookPreset
    chatId?: string
    secret?: string
  }): DestinationView | { error: string }
  /** 邮件渠道保存前的全部检查，不写任何东西：服务端拿结果先发测试邮件，发出去了才 addEmailDestination。 */
  prepareEmail(input: EmailInput): { mail: EmailDestination } | { error: string }
  /** 添加邮件渠道（#3089）：连接与收发件人、授权码整份进保险箱。 */
  addEmailDestination(input: EmailInput): DestinationView | { error: string }
  /** 添加智能机器人渠道（#3104）：BotID 与 Secret 进保险箱，会话与勾选进 alerts.json。同一个 BotID 只能有一个渠道（一个机器人只能连一处）。 */
  addBotDestination(input: BotInput): DestinationView | { error: string }
  /** 智能机器人渠道保存前的检查与定名，不写任何东西（同 prepareEmail）：发测试消息之前先过它。 */
  prepareBot(
    input: Pick<BotInput, 'name' | 'botId' | 'secret'>,
  ): { bot: Pick<BotInput, 'name' | 'botId' | 'secret'> } | { error: string }
  /** 智能机器人渠道勾哪几个会话收提醒；只能勾记下的会话。 */
  setBotPicked(id: string, picked: readonly string[]): boolean | { error: string }
  /** 长连接记下了新会话（或时刻更新）：落盘。 */
  setBotChats(id: string, chats: readonly BotChat[]): void
  /** 已有的智能机器人渠道用的 BotID（添加时查重）。 */
  botIds(): string[]
  removeDestination(id: string): boolean
  setEnabled(id: string, enabled: boolean): boolean
  /** 测试发送要用的一个渠道。 */
  resolve(id: string): Destination | null
  /** 邮件里的涨跌色约定（页面同步来的外观设置）。 */
  updown(): UpDown
  setUpdown(value: UpDown): void
}

export function createAlertStore(options: {
  file?: string
  vault: SecretVault
  now?: () => number
  newId?: () => string
  log?: (message: string, error?: unknown) => void
}): AlertStore {
  const { vault, file } = options
  const newId = options.newId ?? (() => crypto.randomUUID())
  let prices: AlertBook = { alerts: [], log: [] }
  let rules: HealthRule[] = []
  let silences: Silence[] = []
  let metas: DestinationMeta[] = []
  let updown: UpDown = DEFAULT_UPDOWN

  if (file) {
    try {
      const raw: unknown = JSON.parse(readFileSync(file, 'utf8'))
      if (isRecord(raw)) {
        prices = decodeAlerts(raw.prices)
        rules = (Array.isArray(raw.rules) ? raw.rules : []).flatMap((item) => decodeRule(item) ?? [])
        silences = (Array.isArray(raw.silences) ? raw.silences : []).flatMap((item) => decodeSilence(item) ?? [])
        metas = (Array.isArray(raw.destinations) ? raw.destinations : []).flatMap((item) => decodeMeta(item) ?? [])
        if (metas.some((meta) => meta.preset === 'wecom-bot' && !meta.bot))
          options.log?.('a wecom bot channel in alerts.json has no bot settings; delete it and add it again')
        if (UPDOWNS.includes(raw.updown as UpDown)) updown = raw.updown as UpDown
      }
    } catch (error) {
      // 文件不存在是第一次用；读不出来的留着原文件、这次从空的开始（不覆盖前先不写，等第一次修改才写）。
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') options.log?.('alerts.json could not be read', error)
    }
  }

  const save = () => {
    if (!file) return
    const stored: Stored = { v: 1, prices, rules, silences, destinations: metas, updown }
    mkdirSync(dirname(file), { recursive: true })
    const temporary = `${file}.${process.pid}.tmp`
    writeFileSync(temporary, JSON.stringify(stored), { mode: 0o600 })
    renameSync(temporary, file)
  }
  const vaultName = (id: string) => `alert-dest-${id}`
  const urlOf = (id: string): string | null => {
    const read = vault.read(vaultName(id))
    return read.ok && isRecord(read.value) && typeof read.value.url === 'string' ? read.value.url : null
  }
  const secretOf = (id: string): string | null => {
    const read = vault.read(vaultName(id))
    return read.ok && isRecord(read.value) && typeof read.value.secret === 'string' && read.value.secret !== ''
      ? read.value.secret
      : null
  }
  /** 智能机器人渠道：保险箱里的 BotID 与 Secret 加 alerts.json 里的会话与勾选；缺哪一份都是 null。 */
  const botOf = (meta: DestinationMeta): (BotMeta & { botId: string; secret: string }) | null => {
    if (meta.preset !== 'wecom-bot' || !meta.bot) return null
    const read = vault.read(vaultName(meta.id))
    if (!read.ok || !isRecord(read.value) || !isRecord(read.value.bot)) return null
    const { botId, secret } = read.value.bot
    return typeof botId === 'string' && BOT_ID.test(botId) && typeof secret === 'string' && secret !== ''
      ? { ...meta.bot, botId, secret }
      : null
  }
  /** 邮件渠道在保险箱里的那一份；读不出或形状不对是 null。 */
  const mailOf = (meta: DestinationMeta): EmailDestination | null => {
    if (meta.preset !== 'email') return null
    const read = vault.read(vaultName(meta.id))
    if (!read.ok || !isRecord(read.value) || !isRecord(read.value.email)) return null
    const mail = read.value.email
    const value: EmailDestination = {
      name: meta.name,
      preset: 'email',
      host: typeof mail.host === 'string' ? mail.host : '',
      port: Number(mail.port),
      security: mail.security as EmailSecurity,
      from: typeof mail.from === 'string' ? mail.from : '',
      to: Array.isArray(mail.to) ? mail.to.filter((item): item is string => typeof item === 'string') : [],
      ...(isRecord(mail.login) && typeof mail.login.username === 'string' && typeof mail.login.password === 'string'
        ? { login: { username: mail.login.username, password: mail.login.password } }
        : {}),
    }
    return checkEmailDestination(value) === null ? value : null
  }
  const viewOf = (meta: DestinationMeta): DestinationView => {
    const { bot: _stored, ...rest } = meta
    if (meta.preset === 'wecom-bot') {
      const creds = botOf(meta)
      return {
        ...rest,
        host: null,
        signed: false,
        ...(creds
          ? {
              bot: {
                botId: creds.botId,
                chats: [...creds.chats],
                picked: [...creds.picked],
                full: creds.chats.length >= MAX_CHATS && creds.chats.every((chat) => creds.picked.includes(chat.id)),
              },
            }
          : {}),
      }
    }
    if (meta.preset !== 'email') return { ...rest, host: hostOf(meta.id), signed: secretOf(meta.id) !== null }
    const mail = mailOf(meta)
    if (!mail) return { ...rest, host: null, signed: false }
    return {
      ...rest,
      host: `${mail.host}:${mail.port}`,
      signed: false,
      mail: {
        host: mail.host,
        port: mail.port,
        security: mail.security,
        from: mail.from,
        to: [...mail.to],
        ...(mail.login ? { username: mail.login.username } : {}),
        passwordSet: mail.login !== undefined,
      },
    }
  }
  const destinationOf = (meta: DestinationMeta): Destination | null => {
    if (meta.preset === 'wecom-bot') {
      const creds = botOf(meta)
      if (!creds) return null
      const bot: WecomBotDestination = {
        name: meta.name,
        preset: 'wecom-bot',
        botId: creds.botId,
        secret: creds.secret,
        picked: [...creds.picked],
        chats: [...creds.chats],
      }
      return { ...bot, id: meta.id, enabled: meta.enabled }
    }
    if (meta.preset === 'email') {
      const mail = mailOf(meta)
      return mail ? { ...mail, id: meta.id, enabled: meta.enabled } : null
    }
    const url = urlOf(meta.id)
    const secret = secretOf(meta.id)
    return url ? { ...meta, preset: meta.preset, url, ...(secret ? { secret } : {}) } : null
  }
  const newDestinationId = () =>
    `d${newId()
      .replace(/[^0-9a-f]/g, '')
      .padEnd(8, '0')
      .slice(0, 8)}`
  const hostOf = (id: string): string | null => {
    const url = urlOf(id)
    try {
      return url ? new URL(url).host : null
    } catch {
      return null
    }
  }

  /** 渠道名会进失败原因、投递记录和事件流：里面的邮箱地址打码（界面默认拿发件邮箱当名字），重名的加序号。 */
  const channelName = (input: string) => {
    const base = maskAddresses(input.trim()).slice(0, 56)
    const taken = new Set(metas.map((meta) => meta.name))
    let name = base
    for (let n = 2; taken.has(name); n += 1) name = `${base} ${n}`
    return name
  }
  const prepareBot: AlertStore['prepareBot'] = (input) => {
    if (metas.length >= MAX_DESTINATIONS) return { error: 'too_many' }
    const botId = input.botId.trim()
    const secret = input.secret.trim()
    if (!input.name.trim() || !BOT_ID.test(botId) || secret === '') return { error: 'invalid' }
    if (metas.some((meta) => botOf(meta)?.botId === botId)) return { error: 'bot_exists' }
    if (vault.status().state !== 'ready') return { error: 'vault_unavailable' }
    return { bot: { name: channelName(input.name), botId, secret } }
  }
  const prepareEmail = (input: EmailInput): { mail: EmailDestination } | { error: string } => {
    if (metas.length >= MAX_DESTINATIONS) return { error: 'too_many' }
    const credentials = loginOf(input.username?.trim() || undefined, input.password || undefined)
    if ('error' in credentials) return credentials
    const mail: EmailDestination = {
      name: channelName(input.name),
      preset: 'email',
      host: input.host.trim(),
      port: input.port,
      security: input.security,
      from: input.from.trim(),
      to: parseRecipients(input.to),
      ...credentials,
    }
    if (!EMAIL_SECURITIES.includes(mail.security)) return { error: 'invalid' }
    const problem = checkEmailDestination(mail)
    if (problem) return { error: problem }
    if (vault.status().state !== 'ready') return { error: 'vault_unavailable' }
    return { mail }
  }

  return {
    prices: () => prices,
    setPrices(book) {
      prices = book
      save()
    },
    rules: () => rules,
    addRule(input) {
      if (rules.length >= MAX_RULES) return { error: 'too_many' }
      const decoded = decodeRule({ ...input, id: newId() })
      if (!decoded) return { error: 'invalid' }
      // 选的渠道要是存在的；选了却一个都对不上，是填错了，不悄悄改成「全发」。
      const known = decoded.destinations?.filter((item) => metas.some((meta) => meta.id === item))
      if (decoded.destinations && known?.length === 0) return { error: 'invalid' }
      const { destinations: _picked, ...plain } = decoded
      const rule: HealthRule = known && known.length > 0 ? { ...plain, destinations: known } : plain
      rules = [...rules, rule]
      save()
      return rule
    },
    removeRule(id) {
      const before = rules.length
      rules = rules.filter((rule) => rule.id !== id)
      if (rules.length === before) return false
      save()
      return true
    },
    silences: () => silences,
    addSilence(input) {
      if (silences.length >= MAX_SILENCES) return { error: 'too_many' }
      const silence = decodeSilence({ ...input, id: newId() })
      if (!silence) return { error: 'invalid' }
      silences = [...silences, silence]
      save()
      return silence
    },
    removeSilence(id) {
      const before = silences.length
      silences = silences.filter((silence) => silence.id !== id)
      if (silences.length === before) return false
      save()
      return true
    },
    destinations: () => metas.map(viewOf),
    resolved: () => metas.flatMap((meta) => destinationOf(meta) ?? []),
    resolve(id) {
      const meta = metas.find((item) => item.id === id)
      return meta ? destinationOf(meta) : null
    },
    updown: () => updown,
    setUpdown(value) {
      if (value === updown) return
      updown = value
      save()
    },
    addEmailDestination(input) {
      const prepared = prepareEmail(input)
      if ('error' in prepared) return prepared
      const id = newDestinationId()
      if (metas.some((meta) => meta.id === id)) return { error: 'exists' }
      const meta = decodeMeta({ id, name: prepared.mail.name, preset: 'email', enabled: true })
      if (!meta) return { error: 'invalid' }
      const { name: _name, preset: _preset, ...connection } = prepared.mail
      try {
        vault.write(vaultName(id), { email: connection })
      } catch {
        // 写失败：不存半截配置；不带异常内容，免得带出授权码。
        vault.remove(vaultName(id))
        return { error: 'vault_unavailable' }
      }
      metas = [...metas, meta]
      save()
      return viewOf(meta)
    },
    addBotDestination(input) {
      const prepared = prepareBot(input)
      if ('error' in prepared) return prepared
      const { name, botId, secret } = prepared.bot
      const id = newDestinationId()
      if (metas.some((meta) => meta.id === id)) return { error: 'exists' }
      const bot = botMeta(input.chats, input.picked)
      if (input.picked.some((item) => !bot.chats.some((chat) => chat.id === item))) return { error: 'invalid' }
      const meta = decodeMeta({ id, name, preset: 'wecom-bot', enabled: true, bot })
      if (!meta) return { error: 'invalid' }
      try {
        vault.write(vaultName(id), { bot: { botId, secret } })
      } catch {
        // 写失败：不存半截配置；不带异常内容，免得带出 Secret。
        vault.remove(vaultName(id))
        return { error: 'vault_unavailable' }
      }
      metas = [...metas, meta]
      save()
      return viewOf(meta)
    },
    setBotPicked(id, picked) {
      const meta = metas.find((item) => item.id === id)
      if (!meta?.bot) return false
      const { chats } = meta.bot
      const known = new Set(chats.map((chat) => chat.id))
      const next = [...new Set(picked)]
      if (next.some((item) => !known.has(item))) return { error: 'invalid' }
      metas = metas.map((item) => (item.id === id ? { ...item, bot: { chats, picked: next } } : item))
      save()
      return true
    },
    setBotChats(id, chats) {
      const meta = metas.find((item) => item.id === id)
      if (!meta?.bot) return
      const bot = botMeta(chats, meta.bot.picked)
      metas = metas.map((item) => (item.id === id ? { ...item, bot } : item))
      save()
    },
    botIds: () => metas.flatMap((meta) => botOf(meta)?.botId ?? []),
    prepareEmail,
    prepareBot,
    addDestination(input) {
      if (metas.length >= MAX_DESTINATIONS) return { error: 'too_many' }
      // 邮件渠道走 addEmailDestination、智能机器人走 addBotDestination：这里只收 Webhook 的预设。
      const preset = input.preset as ChannelPreset
      if (!PRESETS.includes(preset) || preset === 'email' || preset === 'wecom-bot') return { error: 'invalid' }
      const secret = input.secret?.trim() || undefined
      const problem = checkDestination({
        name: input.name,
        url: input.url,
        preset: input.preset,
        chatId: input.chatId,
        secret,
      })
      if (problem) return { error: problem }
      if (vault.status().state !== 'ready') return { error: 'vault_unavailable' }
      const id = newDestinationId()
      if (metas.some((meta) => meta.id === id)) return { error: 'exists' }
      const meta = decodeMeta({ id, name: input.name, preset: input.preset, chatId: input.chatId, enabled: true })
      if (!meta) return { error: 'invalid' }
      try {
        vault.write(vaultName(id), { url: input.url, ...(secret ? { secret } : {}) })
      } catch {
        // 写失败：不存半截配置（有名字没地址）；不带异常内容，免得带出地址。
        vault.remove(vaultName(id))
        return { error: 'vault_unavailable' }
      }
      metas = [...metas, meta]
      save()
      return viewOf(meta)
    },
    removeDestination(id) {
      const before = metas.length
      metas = metas.filter((meta) => meta.id !== id)
      if (metas.length === before) return false
      vault.remove(vaultName(id))
      // 规则里选了它的：去掉这一项；选的渠道全没了就回到「所有开着的渠道」，不让告警没处可去。
      rules = rules.map((rule) => {
        if (!rule.destinations?.includes(id)) return rule
        const { destinations, ...rest } = rule
        const left = destinations.filter((item) => item !== id)
        return left.length > 0 ? { ...rest, destinations: left } : rest
      })
      save()
      return true
    },
    setEnabled(id, enabled) {
      const meta = metas.find((item) => item.id === id)
      if (!meta) return false
      metas = metas.map((item) => (item.id === id ? { ...item, enabled } : item))
      save()
      return true
    },
  }
}
