// SPDX-License-Identifier: AGPL-3.0-only
// 告警的存档（#1991 M1，决策记录 0041 第 1 条：告警存在本机服务里）：价格告警簿（格式与增删改在 @katanaview/alerts）、监控规则、静默、通知渠道。
// 落在数据目录的 alerts.json（原子替换：先写临时文件再改名）；没有数据目录就只在内存。
// 渠道的地址（URL）是秘密（飞书、Telegram 的 token 在里面）：只存进密钥保险箱（名字 alert-dest-<id>），alerts.json 里只有名字、预设、chatId、开关；
// 保险箱用不了就拒绝保存，不退回明文。接口返回给界面的渠道只带主机名，不带完整地址。

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { decodeAlerts, type AlertBook } from '@katanaview/alerts'
import type { SecretVault } from '../secrets/vault.ts'
import type { Tier } from '../monitor/events.ts'
import { TIERS } from '../monitor/events.ts'
import { checkDestination, type WebhookPreset } from './webhook.ts'
import type { Destination, Silence } from './router.ts'

const PRESETS: readonly WebhookPreset[] = ['feishu', 'discord', 'telegram', 'json']
export const MAX_RULES = 50
export const MAX_SILENCES = 50
export const MAX_DESTINATIONS = 10

export const RULE_METRICS = ['errors', 'latencyP95', 'latencyP99', 'lateShare'] as const
export type RuleMetric = (typeof RULE_METRICS)[number]

/** 监控规则：目标组件的某个读数到了阈值就出一条事件（Grafana 的告警规则：条件加标签；这里标签只有目标与级别）。 */
export type HealthRule = {
  id: string
  name: string
  /** 组件 id：instance:<实例号>、account:<连接>、source:<数据源>、engine；instance:* 是所有实例。 */
  target: string
  /** errors：窗口内的错误次数；latencyP95、latencyP99：窗口内延迟的 p95、p99（毫秒）；lateShare：窗口内晚到（≥ 1 秒）的占比，0 到 1 的小数（#2415）。 */
  metric: RuleMetric
  /** 读数大于等于它就触发。 */
  threshold: number
  tier: Tier
}

export type DestinationMeta = { id: string; name: string; preset: WebhookPreset; chatId?: string; enabled: boolean }

/** 界面看到的渠道：不含地址，只有主机名（认得出是哪个）。 */
export type DestinationView = DestinationMeta & { host: string | null }

type Stored = { v: 1; prices: AlertBook; rules: HealthRule[]; silences: Silence[]; destinations: DestinationMeta[] }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

export function decodeRule(value: unknown): HealthRule | null {
  if (!isRecord(value)) return null
  const { id, name, target, metric, threshold, tier } = value
  if (typeof id !== 'string' || id === '' || id.length > 64) return null
  if (typeof name !== 'string' || name.trim() === '' || name.length > 100) return null
  if (typeof target !== 'string' || !/^(engine|(instance|account|source):[^\s]{1,64})$/.test(target)) return null
  if (!RULE_METRICS.includes(metric as RuleMetric)) return null
  if (!finite(threshold) || threshold <= 0) return null
  // 占比是 0 到 1 的小数：写成 5（想的是 5%）的规则永远不会触发，当场拒绝，不静默收下。
  if (metric === 'lateShare' && threshold > 1) return null
  if (!TIERS.includes(tier as Tier)) return null
  return { id, name: name.trim(), target, metric: metric as RuleMetric, threshold, tier: tier as Tier }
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

function decodeMeta(value: unknown): DestinationMeta | null {
  if (!isRecord(value)) return null
  const { id, name, preset, chatId, enabled } = value
  if (typeof id !== 'string' || !/^d[0-9a-f]{8}$/.test(id) || typeof name !== 'string' || name.trim() === '')
    return null
  if (!PRESETS.includes(preset as WebhookPreset)) return null
  return {
    id,
    name: name.trim().slice(0, 60),
    preset: preset as WebhookPreset,
    ...(typeof chatId === 'string' && chatId !== '' ? { chatId } : {}),
    enabled: enabled !== false,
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
  addDestination(input: {
    name: string
    url: string
    preset: WebhookPreset
    chatId?: string
  }): DestinationView | { error: string }
  removeDestination(id: string): boolean
  setEnabled(id: string, enabled: boolean): boolean
  /** 测试发送要用的一个渠道。 */
  resolve(id: string): Destination | null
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

  if (file) {
    try {
      const raw: unknown = JSON.parse(readFileSync(file, 'utf8'))
      if (isRecord(raw)) {
        prices = decodeAlerts(raw.prices)
        rules = (Array.isArray(raw.rules) ? raw.rules : []).flatMap((item) => decodeRule(item) ?? [])
        silences = (Array.isArray(raw.silences) ? raw.silences : []).flatMap((item) => decodeSilence(item) ?? [])
        metas = (Array.isArray(raw.destinations) ? raw.destinations : []).flatMap((item) => decodeMeta(item) ?? [])
      }
    } catch (error) {
      // 文件不存在是第一次用；读不出来的留着原文件、这次从空的开始（不覆盖前先不写，等第一次修改才写）。
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') options.log?.('alerts.json could not be read', error)
    }
  }

  const save = () => {
    if (!file) return
    const stored: Stored = { v: 1, prices, rules, silences, destinations: metas }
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
  const hostOf = (id: string): string | null => {
    const url = urlOf(id)
    try {
      return url ? new URL(url).host : null
    } catch {
      return null
    }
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
    destinations: () => metas.map((meta) => ({ ...meta, host: hostOf(meta.id) })),
    resolved: () =>
      metas.flatMap((meta) => {
        const url = urlOf(meta.id)
        return url ? [{ ...meta, url }] : []
      }),
    resolve(id) {
      const meta = metas.find((item) => item.id === id)
      const url = meta ? urlOf(id) : null
      return meta && url ? { ...meta, url } : null
    },
    addDestination(input) {
      if (metas.length >= MAX_DESTINATIONS) return { error: 'too_many' }
      const problem = checkDestination({ name: input.name, url: input.url, preset: input.preset, chatId: input.chatId })
      if (problem) return { error: problem }
      if (vault.status().state !== 'ready') return { error: 'vault_unavailable' }
      const id = `d${newId()
        .replace(/[^0-9a-f]/g, '')
        .padEnd(8, '0')
        .slice(0, 8)}`
      if (metas.some((meta) => meta.id === id)) return { error: 'exists' }
      const meta = decodeMeta({ id, name: input.name, preset: input.preset, chatId: input.chatId, enabled: true })
      if (!meta) return { error: 'invalid' }
      try {
        vault.write(vaultName(id), { url: input.url })
      } catch {
        // 写失败：不存半截配置（有名字没地址）；不带异常内容，免得带出地址。
        vault.remove(vaultName(id))
        return { error: 'vault_unavailable' }
      }
      metas = [...metas, meta]
      save()
      return { ...meta, host: hostOf(id) }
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
  }
}
