// SPDX-License-Identifier: MIT

// 部件与宿主之间的协议（决策记录 0053）：一个部件跑在 `sandbox="allow-scripts"` 的跨源 iframe 里，只经 postMessage 之上的
// 一层带版本的 RPC（penpal）跟宿主说话。这份文件是两头共用的类型与常量；宿主给的接口就只有 WidgetHost 里这几个，
// 没有下单、账户、密钥、改工作区以外的接口，也没有往父页注入任何对象。

/**
 * 协议版本。两头握手时比对：不同直接拒（不写兼容层，AGENTS.md「不保留兼容层」）；宿主与客户端一起改、一起升。
 * 2（#2237）：加了 setLinkedSymbol 与平台函数 bars。
 */
export const WIDGET_API_VERSION = 2

/** JSON 值：参数与查询结果只能是它（结构化克隆之外再卡一道，部件传不进函数、DOM 节点这类东西）。 */
export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue }

/** 部件看得到的上下文：宿主在建好与每次变化时推给部件。 */
export type WidgetContext = {
  /** 面板的品种（品种 id，如 SIM1USDT-PERP.SIM）；没选是 null。 */
  symbol: string | null
  /** 联动组（A、B…）；没进组是 null。 */
  group: string | null
  /** 面板设置里的周期。 */
  interval: string
  /** 界面语言（BCP 47）。 */
  locale: string
  /** 设置里存的部件参数（JSON 对象）；部件用 setParams 改。 */
  params: Record<string, JsonValue>
  /** 主题 token：CSS 变量名（`--bg-100`）→ 值。SDK 的客户端会把它们写到 `:root`；主题切换时宿主再推一次。 */
  tokens: Record<string, string>
  /**
   * 根节点上的外观开关（`data-theme`、`data-updown`、`data-transparency`，只有 WIDGET_APPEARANCE 这几个名字），客户端原样写到 iframe 的 `<html>`。
   * 用 @katana-ui/react 的部件把 KatanaUI 的 tokens.css 一起打进来，这几个开关就让它跟宿主同一套主题与涨跌色；没开的不出现。
   */
  appearance: Partial<Record<(typeof WIDGET_APPEARANCE)[number], string>>
}

/** 宿主推给部件的外观开关的名字（`<html>` 上 `data-<名字>`）；值只许小写字母与短横线，客户端按这个形状核对再写。 */
export const WIDGET_APPEARANCE = ['theme', 'updown', 'transparency'] as const
export const APPEARANCE_VALUE = /^[a-z][a-z-]{0,31}$/

/**
 * 数据集目录里的类型（`katana-pack types` 生成，按数据集编号登记）：生成的 `.d.ts` 往这个接口里加项，每项是 `{ params, row }`，
 * 之后 `host.query('cn.indices', { … })` 的参数与返回的行就有类型。没生成时它是空的，`query` 退回到 JSON 值。
 * 用接口不用类型别名，是因为只有接口能被别的文件用 `declare module` 追加。
 */
export interface KatanaDatasets {}
/** 目录里登记过的数据集编号；没生成类型时是 never。 */
export type DatasetId = Extract<keyof KatanaDatasets, string>
export type DatasetParams<K extends DatasetId> = KatanaDatasets[K] extends { params: infer P }
  ? P
  : Record<string, JsonValue>
export type DatasetRow<K extends DatasetId> = KatanaDatasets[K] extends { row: infer R } ? R : JsonValue

/** 数据集的一次查询结果（原样转给部件：字段说明、时点、来源、行）。Row 是行的类型，默认只知道是 JSON。 */
export type QueryTable<Row = JsonValue> = {
  name: string
  fields: JsonValue
  asOf: number
  availableAt: number
  source: JsonValue
  rows: Row[]
}

/**
 * 部件能查的数据集：只放行情与分析类的命名空间（数据集编号的第一段）。账户、台账、持仓、委托、对账这类编号
 * （account.*、ledger.*、position.*、order.*、reconcile.*）不在里面，将来新加的命名空间也默认不放行（2026-11-15 独立安全审，决策记录 0053）。
 * 宿主按它拦，数据集目录（GET /datasets）也按它列：目录里有的，部件才查得到。sim 与 test 只在开发 / 测试入口里有数据集。
 */
export const WIDGET_DATASET_NAMESPACES: ReadonlySet<string> = new Set(['cn', 'crypto', 'macro', 'us', 'sim', 'test'])

/** 一根 K 线（OHLCV）：time 是开盘时间（毫秒 epoch）；成交量单位照数据源（加密是基础币数量，A 股是股）。 */
export type Bar = { time: number; open: number; high: number; low: number; close: number; volume: number }

/** 平台函数（0011）：数只来自数据集与这些函数。closes 是收盘价序列，bars 是完整的 OHLCV；两个的参数一样。 */
export type PlatformCall =
  | { name: 'closes'; args: { symbol: string; interval: string; count: number } }
  | { name: 'bars'; args: { symbol: string; interval: string; count: number } }
export type PlatformResult = { closes: number[]; bars: Bar[] }

/**
 * setLinkedSymbol 的结果：成功，或没做并写原因（原因是给开发者看的英文短句，部件不必展示给用户）。
 * 不抛错：「没进联动组」是部件常见的合法状态（用户可以随时把格子的联动组摘掉），部件应该照常画，只是点了没效果。
 */
export type SetLinkedSymbolResult = { ok: true } | { ok: false; reason: string }

/**
 * 宿主给部件的接口（部件调用，宿主执行）。
 * 部件自己联网取来的数不在这里：它走部件自己的 fetch（受 CSP connect-src 限制，只许清单声明的域名），宿主会在格子上标「扩展自取，未经数据集」。
 */
export type WidgetHost = {
  /**
   * 按数据集取一张表（本机服务登记的）；params 照数据集的参数写。数据集有哪些、字段与参数是什么，看数据集目录（本机服务的 `GET /datasets`）；
   * `katana-pack types` 从目录生成类型，生成以后编号、参数与行都有类型提示。目录里没有的编号（扩展自带的运行器数据集）走第二种写法。
   */
  query<K extends DatasetId>(dataset: K, params?: DatasetParams<K>): Promise<QueryTable<DatasetRow<K>>>
  // 编号是目录里登记过的，就只认第一种写法（参数写错要报错，不能悄悄退到没有类型的这一种）。
  query<S extends string>(
    dataset: S extends DatasetId ? never : S,
    params?: Record<string, JsonValue>,
  ): Promise<QueryTable>
  /** 调平台函数：closes 是品种最近 count 根 K 线的收盘价；bars 是这 count 根的 OHLCV（升序，最后一根是最新的）。 */
  call<N extends PlatformCall['name']>(
    name: N,
    args: Extract<PlatformCall, { name: N }>['args'],
  ): Promise<PlatformResult[N]>
  /** 改部件参数（合并进设置里存的参数；值为 null 的键删掉）。宿主经 panelAction 写，跟联动组、存档走。 */
  setParams(patch: Record<string, JsonValue>): Promise<void>
  /**
   * 把这个格子所在联动组的品种换成 symbol（同组的图表、自选等跟着换）：经 panelAction，跟用户在格子里换品种是同一条路。
   * 什么都不做、返回 { ok: false, reason } 的情形：格子没加入联动组；用户此刻没在这一格里操作（指针不在格子上，或刚才没有点击、按键；
   * 部件在后台调用一律被拒）；两次换品种隔不到 200 ms；品种没有已连接的数据源提供、品种目录里也查不到。校验都在宿主端。
   * 只改品种，不能改联动组本身（加入、退出联动组是用户的事）。
   */
  setLinkedSymbol(symbol: string): Promise<SetLinkedSymbolResult>
  /** 打开或聚焦某种面板（只给面板种类，不带设置）。 */
  openPanel(kind: string): Promise<void>
  /** 问 Agent：把这段话放进对话输入框，不发送，由人看过再发。 */
  askAgent(text: string): Promise<void>
  /** 告诉宿主部件想要多高（像素）；格子放不下时在格子里滚动。 */
  resize(height: number): Promise<void>
}

/** 部件往宿主报的事（SDK 客户端自动报，部件不用管）。 */
export type WidgetReport = { kind: 'error'; message: string } | { kind: 'csp'; directive: string; blocked: string }

/** 宿主暴露给 SDK 客户端的内部方法（不在 WidgetHost 里，部件作者看不到）。 */
export type HostInternals = {
  /** 握手后第一件事：报协议版本，不对宿主就停掉这一格。 */
  hello(version: number): Promise<void>
  report(report: WidgetReport): Promise<void>
}

/** 部件端暴露给宿主的方法。 */
export type WidgetClientMethods = {
  /** 推新的上下文（建好时一次，之后每次变化一次）。 */
  update(context: WidgetContext): void
  /** 心跳：宿主按间隔调，超时没回就当部件卡死（死循环）。 */
  ping(): true
}

/** meta 标签里宿主交给客户端的启动信息：宿主的 origin（客户端只认它）与连接的频道名。 */
export type WidgetBootstrap = { hostOrigin: string; channel: string }

/** 启动信息放在 iframe 地址的 `#` 里：片段不发给服务，服务端不需要知道宿主在哪个 origin。 */
export function encodeBootstrap(bootstrap: WidgetBootstrap): string {
  return `#${encodeURIComponent(JSON.stringify(bootstrap))}`
}
export function decodeBootstrap(hash: string): WidgetBootstrap | null {
  if (!hash.startsWith('#')) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(decodeURIComponent(hash.slice(1)))
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null) return null
  const { hostOrigin, channel } = parsed as Record<string, unknown>
  return typeof hostOrigin === 'string' && typeof channel === 'string' ? { hostOrigin, channel } : null
}

/** 拦下一格的原因。 */
export type StopReason =
  | 'error'
  | 'timeout'
  | 'flood'
  | 'handshake'
  | 'version'
  | 'unavailable'
  | 'navigated'
  | 'subframe'
export type RealmStop = { reason: StopReason; detail: string }

/**
 * 资源上限（决策记录 0053）：数字都是「待定」，还没有实测依据，先取偏宽松的值保证正常部件不被误停，
 * 测量票（见 PR 说明里的 issue）负责量出真实部件的消息频率与心跳延迟后再定。
 */
export type RealmLimits = {
  /** 部件页最多等多久载完（毫秒）：`load` 事件触发为止；机器忙、服务慢时页面与脚本载入就是慢，所以单独算，且比握手宽得多。待定。 */
  loadMs: number
  /** 页面载完之后，部件最多等多久连上宿主（毫秒）：载完时脚本已经跑过，剩下只是握手。待定。 */
  handshakeMs: number
  /** 心跳间隔与单次最长等待（毫秒）：部件死循环时 ping 回不来。待定。 */
  heartbeatMs: number
  heartbeatTimeoutMs: number
  /** 一个滑动窗口里最多收几条消息（含调用、回复，以及握手之外的一切）与窗口长度。待定。 */
  floodMessages: number
  floodWindowMs: number
  /** 同时挂着的宿主调用最多几个。待定。 */
  maxPending: number
  /** 部件参数、一次调用的参数序列化后最大字节。待定。 */
  maxArgBytes: number
  /** 部件发来的一条消息（含 penpal 的封套）最大字节：超了不处理、直接拆掉这一格。待定。 */
  maxMessageBytes: number
  /** 部件要的最大高度（像素）。待定。 */
  maxHeight: number
}

export const DEFAULT_LIMITS: RealmLimits = {
  loadMs: 60_000,
  handshakeMs: 8000,
  heartbeatMs: 1000,
  heartbeatTimeoutMs: 3000,
  floodMessages: 600,
  floodWindowMs: 1000,
  maxPending: 32,
  maxArgBytes: 65_536,
  maxMessageBytes: 131_072,
  maxHeight: 4000,
}

/**
 * 宿主推给部件的主题 token（CSS 变量名，不带 `--` 的是 @katana-ui/tokens 里的名字）。这是一份对部件作者承诺的清单，不是整套 token：
 * 部件读 `var(--bg-300)`、`var(--ink-100)` 这样的变量，主题（Console / Graphite / Paper）切换时宿主再推一次。
 */
export const WIDGET_TOKENS = [
  'bg-000',
  'bg-100',
  'bg-200',
  'bg-300',
  'bg-400',
  'line-100',
  'line-200',
  'ink-100',
  'ink-200',
  'ink-300',
  'ink-400',
  'accent',
  'signal-amber',
  'signal-green',
  'signal-red',
  'signal-blue',
  'pnl-up',
  'pnl-down',
  'bid',
  'ask',
  'series-1',
  'series-2',
  'series-3',
  'series-4',
  'series-5',
  'series-6',
  'series-7',
  'focus-ring',
] as const
