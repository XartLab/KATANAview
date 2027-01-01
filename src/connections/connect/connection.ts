// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import '../../i18n/i18n'
import { setConnectionGatedSources } from './connection-gate'

// 统一的「连接」对象（#1455 实现决定 1，#1457）：一个提供方（交易所、行情源）的一份连接设置，行情和交易账户共用。
// 免 key 的公开行情（币安公开行情等）也是列表里的一行，字段为空。参照 ATAS X 连接管理器（help.atas.net，2026-10-30 读）：
// 一行一个连接，列是类型、名称、状态、Auto-Connect、设置、删除、连接 / 断开。
//
// 连接列表在本机服务里，不在浏览器偏好里（#1688，决策记录 0037）：界面读服务给的列表、经服务改（connection-registry.ts）。
// 密钥不在这里：Key / Secret / Passphrase 只经一次 PUT 交给本机服务的保险箱（每个连接一个保险箱，见 connection-vault.ts），
// fields 只放不保密的设置，parseConnections 会丢掉叫密钥名字的项，免得哪天有人把密钥写进来。读不懂的项丢掉，不迁移（AGENTS.md）。

export const CHANNELS = ['market', 'account', 'trading'] as const
export type ChannelId = (typeof CHANNELS)[number]

export type ConnectionEnv = 'demo' | 'live'

export type Connection = {
  id: string
  /** 名字。autoName 为 true 时它只是创建时那种语言的兜底文字，界面上显示的是 connectionName(connection)。 */
  name: string
  /** 名字是自动起的默认名（没手填、没改过）：显示时按当前语言再翻，不在创建时写死（#1506）。 */
  autoName?: true
  /** 提供方的 id，同本机服务里数据源的 id（service:<provider> 就是它供数的数据源）。 */
  provider: string
  /** 模拟盘还是实盘：实盘 key 和模拟 key 不能放同一个槽位，所以是连接自己的一项，不是提供方的开关。 */
  env: ConnectionEnv
  /** 启动时自动连接。 */
  autoConnect: boolean
  /** 不保密的设置（保险箱以外的东西）；没有就是空对象。 */
  fields: Readonly<Record<string, string>>
  /** 现在连着没有（用户要它连着）。服务启动时不信存档里的值，按 autoConnect 与 manual 重新算（startsConnected）。 */
  on: boolean
  /** 上一次断开是用户手动点的：下次启动不自动连，直到用户再点「连接」。 */
  manual: boolean
}

/**
 * 提供方要人填的一项（通用的提供方声明，所有连接走同一个表单）：表单照它画输入框，填的值按 key 原名交给本机服务
 * （PUT /connections/<id> 的请求体 {provider, env, ...值}），怎么验、怎么存、怎么连由服务按提供方实现。
 */
export type ProviderField = {
  /** 交给服务的字段名，也是服务报错时 field 指回来的名字。 */
  key: string
  label: () => string
  /** 必填；不必填的有默认值，放在「高级」里。 */
  required: boolean
  /** 保密：输入框遮住，服务存进保险箱；不保密的明文显示。 */
  secret: boolean
  placeholder?: () => string
  /** 不是打字而是从已有连接里挑一个：填这个提供方的连接 id；不挑就不交。 */
  pick?: 'okx'
  /** 从固定的几项里选一个：[交给服务的值, 显示的字]；第一项是不选时的样子。 */
  choices?: () => readonly (readonly [string, string])[]
  /** 控件下面的一行说明：选项里放不下的话写这里，下拉框里的字要能看全。 */
  note?: () => string
  /** 不必填、但不收进「高级」：选它会换掉接下来发生的事。 */
  top?: true
}

export type ProviderInfo = {
  id: string
  /** 要填的项；空表示点一下就连（公开行情）。 */
  fields: readonly ProviderField[]
  /** 能选的环境，第一个是默认。 */
  envs: readonly ConnectionEnv[]
  /** 环境必须用户自己选：QMT 的账户类型查不到，标签选错实盘单会被当模拟下。 */
  envRequired?: true
  /** 卡片上的提示（不给就按有没有要填的项写）。 */
  hint?: () => string
  /** 表单里的一段说明。 */
  help?: () => string
  /** 有账户通道；下单权限另判。 */
  account?: true
  /**
   * 读本机文件夹的提供方（本地通达信，#1616）：路径交给本机服务校验并存着（tdx-local.ts），没有环境、没有连接 / 断开。
   * 它不是本机服务里单独的数据源，而是 A 股数据源（ashare）能力路由里的一个候选。
   */
  localPath?: true
  /** 本机服务替人拉起并看着的后台进程（策略引擎）：不是数据源，状态看服务里这一行。 */
  process?: true
}

export const SECRET_FIELDS = ['apiKey', 'apiSecret', 'passphrase'] as const

const apiKey: ProviderField = { key: 'apiKey', label: () => 'API Key', required: true, secret: true }
const apiSecret: ProviderField = { key: 'apiSecret', label: () => 'Secret', required: true, secret: true }

// 已知的提供方。别的数据源（模拟行情、A 股……）是免 key 的公开行情。
export type BitOptions = { bitApi: 'securities' | 'uta'; symbols: string }

// BIT 证券与 UTA 共用本机保险箱的字段名。切到 UTA 时不展示、也不提交上一种模式的令牌。
export function bitKeys(mode: BitOptions['bitApi']): readonly ProviderField[] {
  return mode === 'uta'
    ? [
        { ...apiKey, label: () => 'Access Key' },
        { ...apiSecret, label: () => 'Secret Key' },
      ]
    : [
        { ...apiKey, label: () => 'App Key' },
        { ...apiSecret, label: () => 'App Secret' },
        { key: 'passphrase', label: () => 'Access Token', required: true, secret: true },
      ]
}

const PROVIDERS: readonly ProviderInfo[] = [
  {
    id: 'okx',
    fields: [
      apiKey,
      apiSecret,
      {
        key: 'passphrase',
        label: () => 'Passphrase',
        required: true,
        secret: true,
        placeholder: () => t`建 Key 时自己设的口令`,
      },
    ],
    envs: ['demo', 'live'],
    account: true,
    help: () => t`实盘或模拟交易（Demo Trading）的 API，环境要和密钥对得上；权限选「读取」，要下单再加「交易」。`,
  },
  {
    id: 'binance',
    fields: [
      { ...apiKey, placeholder: () => t`建 Key 时选「系统生成（HMAC）」` },
      { ...apiSecret, label: () => 'Secret Key' },
    ],
    envs: ['demo', 'live'],
    account: true,
    help: () =>
      t`实盘或模拟盘（Demo Trading）的 API，环境要和密钥对得上。勾「读取」就能看；要下单再勾「现货」和「合约」。`,
  },
  // QMT：填 qmtcli 命令，本机服务经它读资金、持仓、委托、成交，也经它下单与撤单。
  {
    id: 'qmt',
    fields: [
      {
        key: 'command',
        label: () => t`qmtcli 命令`,
        required: true,
        secret: false,
        placeholder: () => 'qmtcli',
      },
    ],
    envs: ['demo', 'live'],
    envRequired: true,
    account: true,
    hint: () => t`填 qmtcli 命令`,
    help: () =>
      t`在装 QMT 的这台电脑上装好 qmtcli，QMT 登录、策略桥跑起来（qmtcli doctor --accept 全绿），这里填命令（一般就是 qmtcli）。能看账户，也能下单（下单走执行网关）。`,
  },
  {
    id: 'bit',
    fields: bitKeys('securities'),
    envs: ['live'],
    account: true,
    hint: () => t`美股行情与账户同步 · 只读`,
  },
  // 美股 Alpaca 行情（#1995）：只读行情；现在只开放模拟盘（paper）的密钥，免费账户就有（Alpaca 没有下单，下单推迟）。
  {
    id: 'alpaca',
    fields: [apiKey, apiSecret],
    envs: ['demo'],
    hint: () => t`只读行情 · 填 API 密钥`,
    help: () =>
      t`Alpaca 的 Key ID 与 Secret（模拟盘 paper 的密钥即可，免费账户就有）；只读行情，默认 IEX 数据源，不下单。密钥只存在本机。`,
  },
  {
    id: 'tdx-local',
    fields: [
      {
        key: 'path',
        label: () => t`vipdoc 路径`,
        required: true,
        secret: false,
        placeholder: () => t`例：D:/new_tdx/vipdoc`,
      },
    ],
    envs: ['live'],
    localPath: true,
    hint: () => t`填 vipdoc 路径`,
    help: () => t`只读通达信的文件，先做「盘后数据下载」，再在「数据来源」里指定目录、日 K 和分钟 K`,
  },
  // 策略引擎（k-atana 的 engine_node）：填 k-atana 文件夹，本机服务替人起 `python scripts/katana.py engine --config <toml>` 并看着它，
  // 运行中心经引擎桥连上它（docs/user/engine.md）。
  {
    id: 'engine',
    fields: [
      {
        key: 'matching',
        label: () => t`成交方式`,
        required: false,
        secret: false,
        top: true,
        choices: () => [
          ['config', t`按 engine.toml（可能是实盘）`],
          ['sandbox', t`本机模拟撮合（不连账户）`],
        ],
        note: () => t`按 engine.toml：以文件里写的为准，可能是实盘。本机模拟撮合：只读行情，不用密钥。`,
      },
      {
        key: 'folder',
        label: () => t`k-atana 文件夹`,
        required: false,
        secret: false,
        placeholder: () => t`默认：安装包自带的引擎`,
      },
      {
        key: 'config',
        label: () => t`engine.toml`,
        required: false,
        secret: false,
        placeholder: () => t`默认：k-atana 状态目录下的 engine/engine.toml`,
      },
      {
        key: 'python',
        label: () => t`Python 命令`,
        required: false,
        secret: false,
        placeholder: () => t`默认：装了 uv 用 uv run python，否则 python`,
      },
      {
        key: 'account',
        label: () => t`交给引擎的 OKX 账户`,
        required: false,
        secret: false,
        pick: 'okx',
      },
    ],
    envs: ['live'],
    process: true,
    hint: () => t`跑策略用`,
    help: () => t`从源码运行填 k-atana 文件夹，安装版不用填；有多个 OKX 账户时选一个`,
  },
]

export function providerInfo(provider: string): ProviderInfo {
  return PROVIDERS.find((item) => item.id === provider) ?? { id: provider, fields: [], envs: ['live'] }
}

/**
 * 「自定义 API」连接的提供方 id（#1658）：用户自己写配置接进来的数据源（custom-sources.ts）。配置与 token 在本机服务那边，
 * 连接对象只在 fields.source 里记它是服务里哪一个；它只供表格（数据集），没有账户和下单，也不进行情源的开关。
 */
export const CUSTOM_API = 'custom'

export const isCustomConnection = (connection: Pick<Connection, 'provider'>): boolean =>
  connection.provider === CUSTOM_API

/** 自定义 API 连接对应的服务里的数据源 id；不是自定义连接是 null。 */
export const customSourceOf = (connection: Pick<Connection, 'provider' | 'fields'>): string | null =>
  connection.provider === CUSTOM_API ? (connection.fields.source ?? null) : null

/** 这个提供方的设置经本机服务的 /connections 存（保险箱或服务自己的设置文件），服务里有它的一行现状。 */
export const needsSecrets = (provider: string): boolean => {
  const info = providerInfo(provider)
  return info.fields.length > 0 && info.localPath !== true
}

/**
 * 不填密钥的 OKX 公开行情（行情本来就不要密钥）：provider 还是 okx（数据源是同一个 service:okx），用固定的 id 认它，
 * 没有账户和下单。要密钥的 OKX 模拟盘、实盘是别的连接，同时存在也不冲突。
 */
export const OKX_PUBLIC_ID = 'okx-public'

/** 币安也是行情和账户两种连接。行情那条的 id 早先是随机的，所以反过来认账户：账户的 id 带这个前缀（newAccountId）。 */
const ACCOUNT_ID_PREFIX = 'acct-'

/** 交易所自带的公开行情在「加行情」里的那一格 → 是哪一家的。 */
export const PUBLIC_PICKS: Readonly<Record<string, string>> = { [OKX_PUBLIC_ID]: 'okx', 'binance-public': 'binance' }

/** 这一家自带的公开行情在「加行情」里是哪一格；没有自带行情的（不是交易所）是 undefined。 */
export const publicPickOf = (provider: string): string | undefined =>
  Object.keys(PUBLIC_PICKS).find((id) => PUBLIC_PICKS[id] === provider)

/** 这一条是交易所自带的公开行情，不是账户：不填密钥，没有余额和下单。 */
export function isPublicMarket({ provider, id }: Pick<Connection, 'provider' | 'id'>): boolean {
  if (provider === 'okx') return id === OKX_PUBLIC_ID
  return provider === 'binance' && !id.startsWith(ACCOUNT_ID_PREFIX)
}

/** 新账户的 id；OKX 沿用不带前缀的。 */
export const accountIdFor = (provider: string, id: string): string =>
  provider === 'binance' ? `${ACCOUNT_ID_PREFIX}${id}` : id

/** 这一条连接要不要填密钥：同 needsSecrets，只是交易所自带的公开行情不要。 */
export const needsSecretsFor = (connection: Pick<Connection, 'provider' | 'id'>): boolean =>
  !isPublicMarket(connection) && needsSecrets(connection.provider)

/** 添加时要不要先填表：有要填的项；别的点一下卡片就连。 */
export const needsForm = (provider: string): boolean => providerInfo(provider).fields.length > 0

/** 从别处点「添加」进来，要直接打开哪一家的表单；要的是交易所自带的行情时不用密钥，没有表单。 */
export const formToOpen = (add: { provider?: string; market?: true } | undefined): string | null =>
  add?.provider && needsForm(add.provider) && !(add.market && publicPickOf(add.provider)) ? add.provider : null

/** 有账户通道的提供方，包括只读同步。 */
export const hasAccount = (provider: string): boolean => providerInfo(provider).account === true

/** 本机服务看着的后台进程（策略引擎）：不供数据源，状态看服务里这一行。 */
export const isProcessConnection = (connection: Pick<Connection, 'provider'>): boolean =>
  providerInfo(connection.provider).process === true

/** 读本机文件夹的连接（本地通达信）：不供本机服务里的某个数据源，没有连接 / 断开，也不进开着的数据源。 */
export const isLocalPathConnection = (connection: Pick<Connection, 'provider'>): boolean =>
  providerInfo(connection.provider).localPath === true

/** 能下单的那一类（交易账户）：绑了 Key 或登录的账户，和本机进程（策略引擎）。BIT 只读、OKX 自带的行情那条都算行情。 */
export const isTradingProvider = (provider: string): boolean =>
  (hasAccount(provider) && provider !== 'bit') || providerInfo(provider).process === true

export type ConnectionGroup = { provider: string; accounts: Connection[] }

/**
 * 连接窗的两块（2026-12-30 用户定：交易接口和行情接口分开）：trading 按提供方归组，一家可以有几个账户；market 只看价格，一条一行。
 * A 股只有一行（同日第六轮）：公开数据和本机通达信不分开给人选，ashare、tdx 单独交出来由那一行一起管。
 * 只是呈现上的分法，存的还是一条条连接。
 */
export function splitConnections(connections: readonly Connection[]): {
  trading: ConnectionGroup[]
  market: Connection[]
  ashare: Connection | null
  tdx: Connection | null
} {
  let ashare: Connection | null = null
  let tdx: Connection | null = null
  const trading: ConnectionGroup[] = []
  const market: Connection[] = []
  for (const item of connections) {
    if (item.provider === 'ashare') {
      // 正常只有一条（合成「A 股数据」那一行）；手改或导入出多条的，多出来的照普通行列着，能看能删。
      if (ashare === null) ashare = item
      else market.push(item)
      continue
    }
    if (isLocalPathConnection(item)) {
      if (tdx === null) tdx = item
      else market.push(item)
      continue
    }
    if (!isTradingProvider(item.provider) || isPublicMarket(item)) {
      market.push(item)
      continue
    }
    const group = trading.find((old) => old.provider === item.provider)
    if (group) group.accounts.push(item)
    else trading.push({ provider: item.provider, accounts: [item] })
  }
  return { trading, market, ashare, tdx }
}

const PROVIDER_ID = /^[a-z][a-z0-9-]{0,31}$/
const CONNECTION_ID = /^[a-z][a-z0-9-]{0,31}$/
const MAX_FIELDS = 8

/** 提供方给人看的名字；不认识的用它的 id。 */
export function providerName(provider: string): string {
  switch (provider) {
    case 'okx':
      return 'OKX'
    case 'binance':
      return t`币安`
    case 'qmt':
      return 'QMT'
    case 'bit':
      return t`BIT 美股`
    case 'alpaca':
      return 'Alpaca'
    case 'ashare':
      return t`A 股数据`
    case 'tdx-local':
      return t`本地通达信`
    case 'engine':
      return t`策略引擎`
    case CUSTOM_API:
      return t`自定义 API`
    default:
      return provider
  }
}

export const envName = (env: ConnectionEnv) => (env === 'demo' ? t`模拟盘` : t`实盘`)

/** 环境牌上的字：公开行情没有账户，写「公开」，不写「实盘」；模拟行情是「模拟」（没有真钱的东西不挂实盘牌，#1649）；别的按环境。 */
export function connectionEnvName(provider: string, env: ConnectionEnv, id?: string): string {
  if (provider === 'sim') return t`模拟`
  if (provider === CUSTOM_API) return t`数据`
  if (providerInfo(provider).process) return t`本机`
  if (!needsSecretsFor({ provider, id: id ?? '' })) return t`公开`
  // 填密钥但没有账户、不能下单的（BIT、Alpaca）：写只读，不叫模拟盘。
  if (provider === 'bit' || !hasAccount(provider)) return t`只读`
  return envName(env)
}

/** 环境牌的样子：live 是真钱账户（醒目），sim 是不碰真钱的账户，plain 没有账户、只写字。 */
export const connectionEnvTone = ({
  provider,
  env,
  id,
}: Pick<Connection, 'provider' | 'env' | 'id'>): 'live' | 'sim' | 'plain' =>
  !hasAccount(provider) || provider === 'bit' || !needsSecretsFor({ provider, id })
    ? 'plain'
    : env === 'live'
      ? 'live'
      : 'sim'

/** 新连接的默认名字：提供方的名字；模拟账户后面加「模拟」。label 是服务报的数据源名字。 */
export function defaultName(provider: string, env: ConnectionEnv, label?: string): string {
  const name = label ?? providerName(provider)
  // 行情自带、真账户都只写提供方的名字；只有模拟账户在后面加「模拟」（2026-12-30 用户定：一家只有一个名字）。
  if (env !== 'demo' || !hasAccount(provider) || provider === 'bit') return name
  return t({ message: `${name} 模拟`, context: 'newdata' })
}

/** 界面上显示的连接名：自动起的默认名按当前语言翻，用户写的照写。 */
export const connectionName = (connection: Pick<Connection, 'id' | 'name' | 'autoName' | 'provider' | 'env'>): string =>
  connection.autoName
    ? defaultName(connection.provider, isPublicMarket(connection) ? 'live' : connection.env)
    : connection.name

/**
 * 启动时自动连接的默认值：模拟盘默认连，实盘默认不连（#1455 决定 3）。免 key 的公开行情没有账户、不能下单，
 * 开着没有风险，也算默认连（这是对「实盘默认不连」的一处明说的例外）。
 */
export const defaultAutoConnect = (provider: string, env: ConnectionEnv): boolean =>
  env === 'demo' || !hasAccount(provider)

/** 启动时这个连接是不是连着：勾了自动连接、上次又不是手动断开的才连。 */
export const startsConnected = (connection: Pick<Connection, 'autoConnect' | 'manual'>): boolean =>
  connection.autoConnect && !connection.manual

/** 这个连接的数据源 id（service:<provider>）。 */
export const sourceIdOf = (connection: Pick<Connection, 'provider'>): string => `service:${connection.provider}`

/** 这个连接在本机服务保险箱里的名字（符合保险箱的命名规则：字母开头，小写字母、数字、短横线，不超过 48 个字符）。 */
export const vaultNameOf = (connection: Pick<Connection, 'id'>): string => `conn-${connection.id}`

/**
 * 新连接：存好的行默认是断开的（on 为 false），要用户在列表里点「连接」。autoConnect 不给就按默认值。
 * id 由调用方给（界面用随机的），名字不给就用默认名。
 */
export function newConnection(input: {
  id: string
  provider: string
  env?: ConnectionEnv
  name?: string
  autoConnect?: boolean
  fields?: Readonly<Record<string, string>>
}): Connection {
  const env = input.env ?? providerInfo(input.provider).envs[0]
  const written = input.name?.trim()
  return {
    id: input.id,
    name: written || defaultName(input.provider, env),
    ...(written ? {} : { autoName: true as const }),
    provider: input.provider,
    env,
    autoConnect: input.autoConnect ?? defaultAutoConnect(input.provider, env),
    fields: input.fields ?? {},
    on: false,
    manual: false,
  }
}

/** 这个提供方不填密钥就能看行情：免 key 的提供方，和自带公开行情的交易所。 */
export const hasPublicMarket = (provider: string): boolean =>
  publicPickOf(provider) !== undefined || !needsSecrets(provider)

/** 新建一条公开行情连接：交易所自带的用固定的 id，别的免 key 提供方按默认设置。只有密钥连接的提供方没有，返回 null。 */
export function newPublicConnection(provider: string): Connection | null {
  if (!hasPublicMarket(provider)) return null
  const id = publicPickOf(provider)
  if (id === undefined) return newConnection({ id: provider, provider })
  return newConnection({ id, provider, env: 'live', autoConnect: true })
}

/**
 * 「连接行情」该打开哪一条：只在公开行情连接里挑一条（没被手动断开过的优先），带密钥的账户从不在里面。
 * 打开账户会接上交易通道，那是用户在连接列表里自己点的事。
 */
export function publicConnectionOf(connections: readonly Connection[], sourceId: string): Connection | null {
  const rows = connections.filter((item) => sourceIdOf(item) === sourceId && !needsSecretsFor(item))
  return rows.find((item) => !item.manual) ?? rows[0] ?? null
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function decodeFields(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {}
  const secret: readonly string[] = SECRET_FIELDS
  const entries = Object.entries(value).filter(
    (entry): entry is [string, string] =>
      typeof entry[1] === 'string' &&
      entry[1].length <= 200 &&
      /^[A-Za-z][A-Za-z0-9]{0,31}$/.test(entry[0]) &&
      !secret.includes(entry[0]),
  )
  return Object.fromEntries(entries.slice(0, MAX_FIELDS))
}

function decodeOne(value: unknown): Connection | null {
  if (!isRecord(value)) return null
  const { id, name, provider, env, autoConnect, fields, manual, on } = value
  if (typeof id !== 'string' || !CONNECTION_ID.test(id)) return null
  if (typeof provider !== 'string' || !PROVIDER_ID.test(provider)) return null
  if (env !== 'demo' && env !== 'live') return null
  if (typeof name !== 'string' || typeof autoConnect !== 'boolean') return null
  const written = name.trim().slice(0, 60)
  return {
    id,
    name: written || defaultName(provider, env),
    ...(written === '' || value.autoName === true ? { autoName: true as const } : {}),
    provider,
    env,
    autoConnect,
    fields: decodeFields(fields),
    on: on === true,
    manual: manual === true,
  }
}

/** 本机服务给的连接列表（#1688）；形状不对返回 null，读不懂的项丢掉。on 与 manual 以服务为准。 */
export function parseConnections(value: unknown): Connection[] | null {
  if (!Array.isArray(value)) return null
  const seen = new Set<string>()
  const out: Connection[] = []
  for (const item of value) {
    const connection = decodeOne(item)
    if (!connection || seen.has(connection.id)) continue
    seen.add(connection.id)
    out.push(connection)
  }
  return out
}

// ---- 开着的数据源 ----

let lastIds: readonly string[] = []

/**
 * 现在连着的连接供数的数据源 id（去重，按连接的顺序）。面板、告警这些只关心「哪些数据源开着」的地方都读它；
 * 内容没变就返回同一个数组，订阅它的组件不会白重渲染。
 * 自定义 API 连接供的是服务里它自己的那个只供表格的源（service:<fields.source>）：连着才在里面，断开了数据层就不再选它（#1658）。
 */
export function openSourceIds(connections: readonly Connection[]): readonly string[] {
  setConnectionGatedSources(new Set(connections.flatMap((item) => customSourceId(item) ?? [])))
  const ids = [
    ...new Set(
      connections
        .filter((item) => item.on && !isLocalPathConnection(item) && !isProcessConnection(item))
        .map((item) => customSourceId(item) ?? sourceIdOf(item)),
    ),
  ]
  if (ids.length === lastIds.length && ids.every((id, index) => id === lastIds[index])) return lastIds
  lastIds = ids
  return ids
}

const customSourceId = (connection: Connection): string | null => {
  const source = customSourceOf(connection)
  return source === null ? null : `service:${source}`
}

/** 打开（或关掉）这个数据源的连接，返回新的列表。关掉记为手动断开；打开时没有对应的连接就新建一个（默认设置，免 key 的才会有）。 */
export function withSourceOn(
  connections: readonly Connection[],
  sourceId: string,
  on: boolean,
  make: () => Connection,
): Connection[] {
  const matching = connections.filter((item) => sourceIdOf(item) === sourceId)
  if (matching.length === 0) return on ? [...connections, { ...make(), on: true }] : [...connections]
  return connections.map((item) => (sourceIdOf(item) === sourceId ? { ...item, on, manual: on ? false : true } : item))
}
