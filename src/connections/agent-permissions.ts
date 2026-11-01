// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
// Agent 的权限（#266，决策记录 0018）：资源 × 档位，加一个工作区范围。纯数据与纯函数，不碰存储、不碰界面。
// 参照（2026-10-14 读）：
// - Claude Code 权限（code.claude.com/docs/en/permissions）：allow / ask / deny 三档，deny 优先，规则由程序执行而不是模型，
//   改了从下一次调用起生效；
// - GitHub App 权限（docs.github.com 的 choosing-permissions-for-a-github-app）：按资源给权限，默认最小，要变就要人批准；
// - 浏览器扩展按站点授权（developer.chrome.com 的 runtime-host-permissions）：范围可以收窄到指定的几个站点。
// 判定的是「一次调用」：它碰到的每一项资源取档位，取最严的一档；档位超出这项资源的上限，压到上限；有目标工作区而范围不含它，拒绝。

/** 6 项资源。读界面状态与读交易数据只有允许 / 拒绝（读是同步返回数据的，没法停下来等人）。 */
export const RESOURCES = ['state', 'tradeRead', 'panels', 'watch', 'ledgerWrite', 'orders'] as const
export type Resource = (typeof RESOURCES)[number]

export type Level = 'allow' | 'ask' | 'deny'
/** 由严到宽。 */
export const LEVELS: readonly Level[] = ['deny', 'ask', 'allow']
export const LEVEL_NAMES: Record<Level, string> = {
  get allow() {
    return t`允许`
  },
  get ask() {
    return t`先问`
  },
  get deny() {
    // 与其他地方的「拒绝」（Reject）分开：权限档位是 Deny（#1536）
    return t({ message: '拒绝', context: 'permission' })
  },
}

export type ResourceInfo = {
  name: string
  /** 能选的档位。订单是 0006 的底线、台账补录是 0014 的「先进待确认批次」，所以最高到先问。 */
  levels: readonly Level[]
  /** 范围（指定工作区）管不管它：只有跟着工作区走的资源才管；自选、台账、订单是账户级的。 */
  scoped: boolean
  note: string
}

export const RESOURCE_INFO: Record<Resource, ResourceInfo> = {
  state: {
    get name() {
      return t`读界面状态`
    },
    levels: ['deny', 'allow'],
    scoped: true,
    get note() {
      return t`工作区、面板、新面板目录、自选、收藏、提醒、数据集`
    },
  },
  tradeRead: {
    get name() {
      return t`读交易数据`
    },
    levels: ['deny', 'allow'],
    scoped: false,
    get note() {
      return t`台账、订单、仓位、交易锁状态`
    },
  },
  panels: {
    get name() {
      return t`改面板与工作区`
    },
    levels: ['deny', 'ask', 'allow'],
    scoped: true,
    get note() {
      return t`加面板、改设置 / 品种 / 列 / 图层`
    },
  },
  watch: {
    get name() {
      return t`改自选与提醒`
    },
    levels: ['deny', 'ask', 'allow'],
    scoped: false,
    get note() {
      return t`自选列表、品种收藏、价格提醒`
    },
  },
  ledgerWrite: {
    get name() {
      return t`台账补录`
    },
    levels: ['deny', 'ask'],
    scoped: false,
    get note() {
      return t`成交、委托、资金流水先进待确认批次；开账户、加品种、写备注也要人确认`
    },
  },
  orders: {
    get name() {
      return t`提交订单`
    },
    levels: ['deny', 'ask'],
    scoped: false,
    get note() {
      return t`只能提交待确认的订单，人接受后才下单`
    },
  },
}

export type Levels = Record<Resource, Level>

export type AgentKind = 'openalice' | 'script' | 'other'
export const AGENT_KINDS: readonly AgentKind[] = ['openalice', 'script', 'other']
export const AGENT_KIND_NAMES: Record<AgentKind, string> = {
  openalice: 'OpenAlice',
  get script() {
    return t`本地脚本`
  },
  get other() {
    return t`其他`
  },
}

/** Agent 自报的身份。授权用 kind:name；session 只写进日志，不参与授权（会话一个接一个开，没法每个都设一遍）。 */
export type AgentIdentity = { kind: AgentKind; name: string; session?: string }

export const MAX_AGENT_NAME = 64
const NAME_PATTERN = /^[\p{L}\p{N}_.:@/ -]+$/u

export const agentKey = (identity: Pick<AgentIdentity, 'kind' | 'name'>): string => `${identity.kind}:${identity.name}`

/** 授权键拆回 kind 与名字（待确认、日志里只存键）。 */
export function parseAgentKey(key: string): Pick<AgentIdentity, 'kind' | 'name'> {
  const cut = key.indexOf(':')
  const kind = key.slice(0, cut)
  return AGENT_KINDS.includes(kind as AgentKind)
    ? { kind: kind as AgentKind, name: key.slice(cut + 1) }
    : { kind: 'other', name: key }
}

/** 校验自报的身份；不合法返回原因。 */
export function checkIdentity(value: unknown): AgentIdentity | string {
  const record = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 给 Agent 看的参数说明（协议里的文字），不翻
  if (!record) return 'connect 要传 { kind, name }'
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 给 Agent 看的参数说明（协议里的文字），不翻
  if (!AGENT_KINDS.includes(record.kind as AgentKind)) return `kind 是 ${AGENT_KINDS.join(' / ')}`
  const name = typeof record.name === 'string' ? record.name.trim() : ''
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 给 Agent 看的参数说明（协议里的文字），不翻
  if (name === '') return '要给 Agent 起个名字（name）'
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 给 Agent 看的参数说明（协议里的文字），不翻
  if (name.length > MAX_AGENT_NAME) return `name 不超过 ${MAX_AGENT_NAME} 个字符`
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 给 Agent 看的参数说明（协议里的文字），不翻
  if (!NAME_PATTERN.test(name)) return 'name 只能用字母、数字、中日韩文字、空格和 _ . : @ / -'
  const session = typeof record.session === 'string' ? record.session.trim().slice(0, 128) : ''
  return { kind: record.kind as AgentKind, name, ...(session ? { session } : {}) }
}

/** 工作区范围：全部，或指定的几个（存工作区 id）。新建的工作区不在指定的范围里。 */
export type AgentScope = 'all' | string[]

export type AgentGrant = {
  name: string
  kind: AgentKind
  levels: Levels
  scope: AgentScope
  createdAt: number
}

export type AgentPermissions = { version: 1; agents: Record<string, AgentGrant> }

export const MAX_AGENTS = 50
const MAX_SCOPE = 200

/** 新 Agent（和没登记的）的默认档：只能读界面状态。 */
export const DEFAULT_LEVELS: Levels = {
  state: 'allow',
  tradeRead: 'deny',
  panels: 'deny',
  watch: 'deny',
  ledgerWrite: 'deny',
  orders: 'deny',
}

/** 三个预设只是把 6 项一次填好，不是新概念；存的还是 6 项。 */
export const PRESETS: readonly { id: string; name: string; note: string; levels: Levels }[] = [
  {
    id: 'readonly',
    get name() {
      return t`只读`
    },
    get note() {
      return t`能看界面和交易数据，什么都改不了`
    },
    levels: { ...DEFAULT_LEVELS, tradeRead: 'allow' },
  },
  {
    id: 'collab',
    get name() {
      return t`协作`
    },
    get note() {
      return t`改面板、自选提醒、台账补录都先问`
    },
    levels: { ...DEFAULT_LEVELS, tradeRead: 'allow', panels: 'ask', watch: 'ask', ledgerWrite: 'ask' },
  },
  {
    id: 'delegate',
    get name() {
      return t`委托`
    },
    get note() {
      return t`面板、自选提醒直接改；补录、订单仍先问`
    },
    levels: {
      ...DEFAULT_LEVELS,
      tradeRead: 'allow',
      panels: 'allow',
      watch: 'allow',
      ledgerWrite: 'ask',
      orders: 'ask',
    },
  },
]

/** 这套档位正好是哪个预设（都不是返回 null）。 */
export const presetOf = (levels: Levels): string | null =>
  PRESETS.find((preset) => RESOURCES.every((resource) => preset.levels[resource] === levels[resource]))?.id ?? null

/** 设置里灰掉的档位为什么选不了（能选返回 null）。 */
export function levelBlockedReason(resource: Resource, level: Level): string | null {
  if (RESOURCE_INFO[resource].levels.includes(level)) return null
  if (level === 'ask') return t`读是立刻返回数据的，没法停下来等人确认；只能允许或拒绝`
  if (resource === 'orders') return t`下单必须经人确认（决策记录 0006），不提供「允许」`
  return t`台账补录必须经人确认（决策记录 0014），不提供「允许」`
}

/** 「开启」缺的那项时设成哪一档：能先问的先问（人在回路里），否则允许。 */
export const firstOpenLevel = (resource: Resource): Level =>
  RESOURCE_INFO[resource].levels.find((level) => level !== 'deny') ?? 'deny'

/**
 * 把一个档位压到这项资源能选的范围里：不合法的只往更严的一边压，绝不放宽。
 * 例：订单写了 allow 压到先问；读写了 ask（读没有先问）压到拒绝；不认识的是拒绝。
 */
export function clampLevel(resource: Resource, level: unknown): Level {
  if (typeof level !== 'string' || !LEVELS.includes(level as Level)) return 'deny'
  const allowed = RESOURCE_INFO[resource].levels
  if (allowed.includes(level as Level)) return level as Level
  const rank = LEVELS.indexOf(level as Level)
  return allowed
    .filter((item) => LEVELS.indexOf(item) <= rank)
    .reduce((widest, item) => (LEVELS.indexOf(item) > LEVELS.indexOf(widest) ? item : widest), 'deny' as Level)
}

export const strictest = (levels: readonly Level[]): Level =>
  levels.reduce<Level>((worst, level) => (LEVELS.indexOf(level) < LEVELS.indexOf(worst) ? level : worst), 'allow')

export function normalizeLevels(value: unknown): Levels {
  const record = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
  const levels = { ...DEFAULT_LEVELS }
  for (const resource of RESOURCES) if (resource in record) levels[resource] = clampLevel(resource, record[resource])
  return levels
}

export function normalizeScope(value: unknown): AgentScope {
  if (value === 'all') return 'all'
  if (!Array.isArray(value)) return 'all'
  return [...new Set(value.filter((id): id is string => typeof id === 'string' && id !== ''))].slice(0, MAX_SCOPE)
}

export function newGrant(identity: Pick<AgentIdentity, 'kind' | 'name'>, now: number): AgentGrant {
  return { name: identity.name, kind: identity.kind, levels: { ...DEFAULT_LEVELS }, scope: 'all', createdAt: now }
}

export const EMPTY_PERMISSIONS: AgentPermissions = { version: 1, agents: {} }

/** 读出来的一律压一遍：手改存储也放不出「订单允许」。格式不认就当没有（不写迁移）。 */
export function decodeAgentPermissions(value: unknown): AgentPermissions {
  const record = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
  if (record.version !== 1 || typeof record.agents !== 'object' || record.agents === null) return EMPTY_PERMISSIONS
  const agents: Record<string, AgentGrant> = {}
  for (const [key, raw] of Object.entries(record.agents as Record<string, unknown>)) {
    if (Object.keys(agents).length >= MAX_AGENTS) break
    const entry = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : null
    const identity = checkIdentity(entry)
    if (!entry || typeof identity === 'string' || agentKey(identity) !== key) continue
    agents[key] = {
      name: identity.name,
      kind: identity.kind,
      levels: normalizeLevels(entry.levels),
      scope: normalizeScope(entry.scope),
      createdAt: typeof entry.createdAt === 'number' && Number.isFinite(entry.createdAt) ? entry.createdAt : 0,
    }
  }
  return { version: 1, agents }
}

/** 一次调用碰到了什么：哪些资源、哪些工作区、是不是跨工作区的改动。 */
export type CallTarget = {
  resources: readonly Resource[]
  /** 目标工作区（没有工作区的调用留空）。 */
  workspaces?: readonly string[]
  /** 改的东西不只在目标工作区里（例：模板簿，改名删除会动所有工作区里的同类面板）。 */
  crossWorkspace?: boolean
}

/** 被拒的原因：缺这项资源的权限 / 目标不在范围里 / 跨工作区的改动而范围不是全部。 */
export type DeniedReason = 'resource' | 'scope' | 'cross'
export type Decision = { level: Level; resource: Resource | null; reason: DeniedReason | '' }

/**
 * 判一次调用。grant 是 undefined（没登记、被删了）时按默认档。
 * 先取每项资源的档位里最严的（deny 优先）；不是拒绝的再看范围：范围不是「全部」时，目标工作区必须在里面，跨工作区的改动一律拒绝。
 */
export function decide(grant: AgentGrant | undefined, call: CallTarget): Decision {
  const levels = grant?.levels ?? DEFAULT_LEVELS
  const per = call.resources.map((resource) => ({ resource, level: clampLevel(resource, levels[resource]) }))
  const level = strictest(per.map((item) => item.level))
  const blocking = per.find((item) => item.level === level)?.resource ?? null
  if (level === 'deny') return { level, resource: blocking, reason: 'resource' }
  const scope = grant?.scope ?? 'all'
  if (scope !== 'all') {
    if (call.crossWorkspace) return { level: 'deny', resource: blocking, reason: 'cross' }
    const scoped = call.resources.some((resource) => RESOURCE_INFO[resource].scoped)
    if (scoped && (call.workspaces ?? []).some((id) => !scope.includes(id)))
      return { level: 'deny', resource: blocking, reason: 'scope' }
  }
  return { level, resource: blocking, reason: '' }
}

/** 给 Agent 看的拒绝说明：缺哪一项、去哪里开。 */
export function deniedMessage(decision: Decision, who: string): string {
  const where = t`在「连接」里的 Agent 权限中开启`
  const resource = decision.resource ? RESOURCE_INFO[decision.resource].name : ''
  if (decision.reason === 'cross')
    return t`这个调用会改到所有工作区，而 ${who} 只被授权了指定的工作区；${where}「全部工作区」`
  if (decision.reason === 'scope') return t`目标不在 ${who} 被授权的工作区范围内；${where}`
  return t`${who} 没有「${resource}」的权限；${where}`
}
