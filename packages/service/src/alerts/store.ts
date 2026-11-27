// SPDX-License-Identifier: AGPL-3.0-only
// 告警的存档（#1991 M1，决策记录 0041 第 1 条：告警存在本机服务里）：价格告警簿（格式与增删改在 @katanaview/alerts）、监控规则、静默、通知渠道。
// 落在数据目录的 alerts.json（原子替换：先写临时文件再改名）；没有数据目录就只在内存。
// 渠道的地址（URL）是秘密（飞书、Telegram 的 token 在里面）：只存进密钥保险箱（名字 alert-dest-<id>），alerts.json 里只有名字、预设、chatId、开关；
// 保险箱用不了就拒绝保存，不退回明文。接口返回给界面的渠道只带主机名，不带完整地址。

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import {
  MAX_ASHARE_RULES,
  MAX_ASHARE_SYMBOLS,
  decodeAshareRules,
  readAshareRule,
  type AlertBook,
  type AshareRule,
  decodeAlerts,
} from '@katanaview/alerts'
import type { SecretVault } from '../secrets/vault.ts'
import type { Tier } from '../monitor/events.ts'
import { TIERS } from '../monitor/events.ts'
import { checkEmail, type EmailConfig } from './email.ts'
import { checkDestination, normalizeWebhookUrl, type WebhookPreset } from './webhook.ts'
import type { Destination, Silence } from './router.ts'

const PRESETS: readonly WebhookPreset[] = ['feishu', 'discord', 'telegram', 'wecom', 'json']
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
}

/** 渠道的非秘密部分：Webhook 预设的地址与邮件的密码都在保险箱里；邮件的服务器、登录名、收件人不是秘密，写在这里。 */
export type DestinationMeta = {
  id: string
  name: string
  preset: WebhookPreset | 'email'
  chatId?: string
  email?: EmailConfig
  enabled: boolean
}

/** 界面看到的渠道：不含地址与密码，只有主机名（认得出是哪个）。 */
export type DestinationView = DestinationMeta & { host: string | null }

/** 新建渠道的输入：Webhook 给地址，邮件给 SMTP 配置与密码。 */
export type DestinationInput =
  | { name: string; url: string; preset: WebhookPreset; chatId?: string }
  | { name: string; preset: 'email'; email: EmailConfig; password: string }

type Stored = {
  v: 1
  prices: AlertBook
  rules: HealthRule[]
  silences: Silence[]
  destinations: DestinationMeta[]
  /** A 股监控规则（#2169）。 */
  ashare: AshareRule[]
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
  return { id, name: name.trim(), target, metric, threshold, tier: tier as Tier }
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

function decodeEmail(value: unknown): EmailConfig | null {
  if (!isRecord(value)) return null
  const { host, port, security, username, from, to } = value
  if (typeof host !== 'string' || typeof port !== 'number' || typeof username !== 'string') return null
  if (security !== 'ssl' && security !== 'starttls' && security !== 'none') return null
  if (!Array.isArray(to) || to.some((item) => typeof item !== 'string')) return null
  const config: EmailConfig = {
    host: host.trim(),
    port,
    security,
    username: username.trim(),
    from: typeof from === 'string' ? from.trim() : '',
    to: [...new Set((to as string[]).map((item) => item.trim()))],
  }
  return checkEmail('x', config) === null ? config : null
}

function decodeMeta(value: unknown): DestinationMeta | null {
  if (!isRecord(value)) return null
  const { id, name, preset, chatId, enabled } = value
  if (typeof id !== 'string' || !/^d[0-9a-f]{8}$/.test(id) || typeof name !== 'string' || name.trim() === '')
    return null
  const base = { id, name: name.trim().slice(0, 60), enabled: enabled !== false }
  if (preset === 'email') {
    const email = decodeEmail(value.email)
    return email ? { ...base, preset, email } : null
  }
  if (!PRESETS.includes(preset as WebhookPreset)) return null
  return {
    ...base,
    preset: preset as WebhookPreset,
    ...(typeof chatId === 'string' && chatId !== '' ? { chatId } : {}),
  }
}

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
  addDestination(input: DestinationInput): DestinationView | { error: string }
  removeDestination(id: string): boolean
  setEnabled(id: string, enabled: boolean): boolean
  /** 测试发送要用的一个渠道。 */
  resolve(id: string): Destination | null
  ashareRules(): readonly AshareRule[]
  /** 新建一条 A 股监控规则：输入是界面或 Agent 给的原始字段，不合格回第一条问题。 */
  addAshareRule(input: unknown): AshareRule | AshareError
  /** 改一条：把 patch 盖在原规则上重新校验；改了就从这一刻起重新看（armedAt），停用的再启用也一样。 */
  editAshareRule(id: string, patch: unknown): AshareRule | AshareError
  removeAshareRule(id: string): boolean
  /** 自选分组的成员变了（页面同步上来的）：所有挂在这个分组上的规则换成新的成员，每条都照 readAshareRule 重新校验（分组名、成员），有一条不过就整个不写、回 invalid。回受影响的规则数。 */
  syncAshareGroup(group: { id: string; name: string }, symbols: readonly string[]): number | AshareError
}

export type AshareError = { error: 'too_many' | 'not_found' | 'invalid'; id?: string; message?: string }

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
  let ashare: AshareRule[] = []

  if (file) {
    try {
      const raw: unknown = JSON.parse(readFileSync(file, 'utf8'))
      if (isRecord(raw)) {
        prices = decodeAlerts(raw.prices)
        rules = (Array.isArray(raw.rules) ? raw.rules : []).flatMap((item) => decodeRule(item) ?? [])
        silences = (Array.isArray(raw.silences) ? raw.silences : []).flatMap((item) => decodeSilence(item) ?? [])
        metas = (Array.isArray(raw.destinations) ? raw.destinations : []).flatMap((item) => decodeMeta(item) ?? [])
        ashare = decodeAshareRules(raw.ashare, (id, problem) =>
          options.log?.(`alerts.json: ashare rule ${id} was dropped (${problem})`),
        )
      }
    } catch (error) {
      // 文件不存在是第一次用；读不出来的留着原文件、这次从空的开始（不覆盖前先不写，等第一次修改才写）。
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') options.log?.('alerts.json could not be read', error)
    }
  }

  const save = () => {
    if (!file) return
    const stored: Stored = { v: 1, prices, rules, silences, destinations: metas, ashare }
    mkdirSync(dirname(file), { recursive: true })
    const temporary = `${file}.${process.pid}.tmp`
    writeFileSync(temporary, JSON.stringify(stored), { mode: 0o600 })
    renameSync(temporary, file)
  }
  const vaultName = (id: string) => `alert-dest-${id}`
  const secretOf = (id: string, field: 'url' | 'password'): string | null => {
    const read = vault.read(vaultName(id))
    return read.ok && isRecord(read.value) && typeof read.value[field] === 'string' ? read.value[field] : null
  }
  const hostOf = (meta: DestinationMeta): string | null => {
    if (meta.email) return meta.email.host
    const url = secretOf(meta.id, 'url')
    try {
      return url ? new URL(url).host : null
    } catch {
      return null
    }
  }
  /** 带秘密的渠道：保险箱读不出来的（没写过、被删了）是 null。 */
  const resolveMeta = (meta: DestinationMeta): Destination | null => {
    if (meta.preset === 'email') {
      const password = secretOf(meta.id, 'password')
      return password !== null && meta.email
        ? { id: meta.id, name: meta.name, enabled: meta.enabled, preset: 'email', config: meta.email, password }
        : null
    }
    const url = secretOf(meta.id, 'url')
    return url
      ? {
          id: meta.id,
          name: meta.name,
          enabled: meta.enabled,
          preset: meta.preset,
          url,
          ...(meta.chatId ? { chatId: meta.chatId } : {}),
        }
      : null
  }
  const stamp = (id: string, createdAt: number, armedAt: number) => ({ id, createdAt, armedAt })

  return {
    prices: () => prices,
    setPrices(book) {
      prices = book
      save()
    },
    rules: () => rules,
    addRule(input) {
      if (rules.length >= MAX_RULES) return { error: 'too_many' }
      const rule = decodeRule({ ...input, id: newId() })
      if (!rule) return { error: 'invalid' }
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
    destinations: () => metas.map((meta) => ({ ...meta, host: hostOf(meta) })),
    resolved: () => metas.flatMap((meta) => resolveMeta(meta) ?? []),
    resolve(id) {
      const meta = metas.find((item) => item.id === id)
      return meta ? resolveMeta(meta) : null
    },
    addDestination(input) {
      if (metas.length >= MAX_DESTINATIONS) return { error: 'too_many' }
      const email = input.preset === 'email' ? input : null
      const hook = input.preset === 'email' ? null : input
      // 企业微信只填 key 的补全成完整地址再查、再存。
      const url = hook ? normalizeWebhookUrl(hook.preset, hook.url) : ''
      const problem = email
        ? checkEmail(email.name, email.email, email.password)
        : checkDestination({ name: hook!.name, url, preset: hook!.preset, chatId: hook!.chatId })
      if (problem) return { error: problem }
      if (vault.status().state !== 'ready') return { error: 'vault_unavailable' }
      const id = `d${newId()
        .replace(/[^0-9a-f]/g, '')
        .padEnd(8, '0')
        .slice(0, 8)}`
      if (metas.some((meta) => meta.id === id)) return { error: 'exists' }
      const meta = decodeMeta(
        email
          ? { id, name: email.name, preset: 'email', email: email.email, enabled: true }
          : { id, name: hook!.name, preset: hook!.preset, chatId: hook!.chatId, enabled: true },
      )
      if (!meta) return { error: 'invalid' }
      try {
        vault.write(vaultName(id), email ? { password: email.password } : { url })
      } catch {
        // 写失败：不存半截配置（有名字没地址）；不带异常内容，免得带出地址。
        vault.remove(vaultName(id))
        return { error: 'vault_unavailable' }
      }
      metas = [...metas, meta]
      save()
      return { ...meta, host: hostOf(meta) }
    },
    removeDestination(id) {
      const before = metas.length
      metas = metas.filter((meta) => meta.id !== id)
      if (metas.length === before) return false
      vault.remove(vaultName(id))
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
    ashareRules: () => ashare,
    addAshareRule(input) {
      if (ashare.length >= MAX_ASHARE_RULES) return { error: 'too_many' }
      const now = options.now?.() ?? Date.now()
      const read = readAshareRule(input, stamp(newId(), now, now))
      if ('problem' in read) return { error: 'invalid', id: read.problem.id, message: read.problem.message ?? '' }
      ashare = [...ashare, read.rule]
      save()
      return read.rule
    },
    editAshareRule(id, patch) {
      const old = ashare.find((rule) => rule.id === id)
      if (!old) return { error: 'not_found' }
      if (!isRecord(patch)) return { error: 'invalid' }
      const now = options.now?.() ?? Date.now()
      const read = readAshareRule({ ...old, ...patch }, stamp(old.id, old.createdAt, now))
      if ('problem' in read) return { error: 'invalid', id: read.problem.id, message: read.problem.message ?? '' }
      ashare = ashare.map((rule) => (rule.id === id ? read.rule : rule))
      save()
      return read.rule
    },
    removeAshareRule(id) {
      const before = ashare.length
      ashare = ashare.filter((rule) => rule.id !== id)
      if (ashare.length === before) return false
      save()
      return true
    },
    syncAshareGroup(group, symbols) {
      const members = [...new Set(symbols)].slice(0, MAX_ASHARE_SYMBOLS)
      const targets = ashare.filter((rule) => rule.scope === 'watchlist_group' && rule.group?.id === group.id)
      if (targets.length === 0) return 0
      // 照 readAshareRule 重新校验：分组名空了或太长，读存档时这条规则会被丢掉，所以这里就拒绝，不写。
      const next = new Map<string, AshareRule>()
      for (const rule of targets) {
        const read = readAshareRule(
          { ...rule, group: { id: group.id, name: group.name }, symbols: members },
          stamp(rule.id, rule.createdAt, rule.armedAt),
        )
        if ('problem' in read) return { error: 'invalid', id: read.problem.id, message: read.problem.message ?? '' }
        next.set(rule.id, read.rule)
      }
      ashare = ashare.map((rule) => next.get(rule.id) ?? rule)
      save()
      return targets.length
    },
  }
}
