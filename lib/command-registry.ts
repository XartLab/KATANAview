// CommandRegistry —— 命令注册表（issue #20）。
// 目的：把 GO bar 命令表（面板别名 COMMAND_PANELS + 动词命令 parseGoCommand）升级成一份
// "可编程"的注册表：命令 + 别名 + 参数 schema + 来源（面板 spec / 内置动词 / 热键触发）。
// GO bar 与 HotkeyRegistry 都从同一份表里查命令，不双轨维护。
//
// 本模块不重写既有 panel-registry.tsx / dashboard.tsx 的行为——那两处仍是 SSOT
// （面板别名来自 PANEL_SPECS.commands，动词命令解析仍是 parseGoCommand 的字符串语法），
// CommandRegistry 是在它们之上加的一层"登记 + 查询 + 参数 schema 声明"薄封装，
// 供命令面板 UI（热键中心的"全部命令"视图）与未来热键→命令映射统一消费。
//
// 纯逻辑模块，不碰 window/DOM——仓内 vitest environment: 'node'。

export type CommandParamSchema = {
  name: string
  kind: 'string' | 'number' | 'symbol' | 'enum'
  required: boolean
  /** kind:'enum' 时的候选值 */
  options?: string[]
}

export type CommandSource =
  | { kind: 'panel'; panelType: string }
  | { kind: 'verb' }
  | { kind: 'action' }

export type CommandDefinition = {
  /** 命令 id，全局唯一（建议大写，如 'TICKET' 或 'bt'——保留原始大小写以兼容 GO bar 动词命令的小写习惯） */
  id: string
  label: string
  /** 别名集合（GO bar 输入可用任一别名触发），包含 id 本身 */
  aliases: string[]
  source: CommandSource
  params: CommandParamSchema[]
  /** 是否为交易类命令——交易类命令必须过 RiskGate，本表只做标记，不持有 RiskGate 引用（避免循环依赖） */
  trading: boolean
}

export type CommandConflict = {
  alias: string
  ids: string[]
}

/**
 * CommandRegistry：不可变数据结构式注册表，风格与 HotkeyRegistry / risk-gate.ts 一致
 * （register 返回新实例），可直接放进 React state。
 */
export class CommandRegistry {
  private readonly commands: ReadonlyMap<string, CommandDefinition>

  private constructor(commands: ReadonlyMap<string, CommandDefinition>) {
    this.commands = commands
  }

  static empty(): CommandRegistry {
    return new CommandRegistry(new Map())
  }

  static from(defs: CommandDefinition[]): CommandRegistry {
    let reg = CommandRegistry.empty()
    for (const d of defs) reg = reg.register(d)
    return reg
  }

  register(def: CommandDefinition): CommandRegistry {
    const next = new Map(this.commands)
    next.set(def.id, def)
    return new CommandRegistry(next)
  }

  unregister(id: string): CommandRegistry {
    if (!this.commands.has(id)) return this
    const next = new Map(this.commands)
    next.delete(id)
    return new CommandRegistry(next)
  }

  get(id: string): CommandDefinition | undefined {
    return this.commands.get(id)
  }

  all(): CommandDefinition[] {
    return Array.from(this.commands.values())
  }

  bySource(kind: CommandSource['kind']): CommandDefinition[] {
    return this.all().filter((c) => c.source.kind === kind)
  }

  /** 按别名查找命令（大小写不敏感，对齐 GO bar 既有的 .toUpperCase() 习惯） */
  resolveAlias(alias: string): CommandDefinition | null {
    const norm = alias.toUpperCase()
    for (const cmd of this.all()) {
      if (cmd.aliases.some((a) => a.toUpperCase() === norm)) return cmd
    }
    return null
  }

  /**
   * 别名冲突检测：同一别名（大小写不敏感）被 >=2 个不同命令占用。
   * 与 panel-registry.test.ts 的"alias collisions"测试同语义，这里做成可复用的通用检测，
   * 供任何命令来源（面板别名 + 动词命令 + 未来热键触发命令）合并注册后统一体检。
   */
  findConflicts(): CommandConflict[] {
    const byAlias = new Map<string, string[]>()
    for (const cmd of this.all()) {
      for (const alias of cmd.aliases) {
        const norm = alias.toUpperCase()
        const ids = byAlias.get(norm) ?? []
        if (!ids.includes(cmd.id)) ids.push(cmd.id)
        byAlias.set(norm, ids)
      }
    }
    const conflicts: CommandConflict[] = []
    for (const [alias, ids] of byAlias.entries()) {
      if (ids.length > 1) conflicts.push({ alias, ids: ids.sort() })
    }
    return conflicts.sort((a, b) => a.alias.localeCompare(b.alias))
  }

  /** 搜索：标签或任一别名包含 query（大小写不敏感），供热键中心命令搜索框使用 */
  search(query: string): CommandDefinition[] {
    const q = query.trim().toUpperCase()
    if (!q) return this.all()
    return this.all().filter(
      (cmd) => cmd.label.toUpperCase().includes(q) || cmd.aliases.some((a) => a.toUpperCase().includes(q)),
    )
  }
}

/* ---------- 面板命令 → CommandDefinition 适配（source:'panel'） ---------- */

/** 供调用方（panel-registry 消费处）把 PanelSpec 数组批量登记为 CommandDefinition，避免重复维护 */
export function panelCommandsFrom(
  specs: readonly { type: string; meta: { label: string }; commands: readonly string[] }[],
): CommandDefinition[] {
  return specs.map((spec) => ({
    id: spec.type,
    label: spec.meta.label,
    aliases: [...spec.commands],
    source: { kind: 'panel', panelType: spec.type },
    params: [],
    trading: false,
  }))
}

/* ---------- 内置 GO bar 动词命令登记（source:'verb'）——对齐 dashboard.tsx parseGoCommand ---------- */
// id 统一加 'verb.' 前缀：面板命令（panelCommandsFrom）用面板 type 字符串本身做 id
// （如 'news'/'risk'→'stresstest'），若动词命令也用裸 'news'/'risk' 当 id，会在合并进同一个
// CommandRegistry（按 id 去重的 Map）时互相覆盖，静默丢失一条命令——这不是别名冲突（两者别名
// 文本确实相同，如 'bt'/'BT'，属于已知有意重叠，见 command-registry.test.ts），而是更严重的
// id 命名空间碰撞。前缀彻底避免这类碰撞，不依赖"恰好没取到重名"的运气。

export const VERB_COMMAND_DEFS: CommandDefinition[] = [
  {
    id: 'verb.bt',
    label: '回测：策略 × 标的',
    aliases: ['BT'],
    source: { kind: 'verb' },
    params: [
      { name: 'strategy', kind: 'enum', required: true, options: ['RSI', 'MA', '均线', 'BB', 'BOLL'] },
      { name: 'symbol', kind: 'symbol', required: true },
    ],
    trading: false,
  },
  {
    id: 'verb.review',
    label: '复核回测运行',
    aliases: ['REVIEW'],
    source: { kind: 'verb' },
    params: [{ name: 'runId', kind: 'string', required: true }],
    trading: false,
  },
  {
    id: 'verb.news',
    label: '资讯：选中标的并打开资讯面板',
    aliases: ['NEWS'],
    source: { kind: 'verb' },
    params: [{ name: 'symbol', kind: 'symbol', required: true }],
    trading: false,
  },
  {
    id: 'verb.risk',
    label: '打开压力测试面板',
    aliases: ['RISK'],
    source: { kind: 'verb' },
    params: [],
    trading: false,
  },
  {
    id: 'verb.theme',
    label: '切换主题',
    aliases: ['THEME'],
    source: { kind: 'verb' },
    params: [],
    trading: false,
  },
  {
    id: 'verb.help',
    label: '查看全部命令',
    aliases: ['HELP', '?'],
    source: { kind: 'verb' },
    params: [],
    trading: false,
  },
]

/* ---------- 交易类热键触发的动作命令（source:'action'）——与 lib/risk-gate.ts TradingHotkeyAction 一一对应 ---------- */

const TRADING_ACTION_LABELS: Record<string, string> = {
  buyMarket: '市价买入',
  sellMarket: '市价卖出',
  buyAsk: '以 Ask 价买入',
  buyBid: '以 Bid 价买入',
  sellAsk: '以 Ask 价卖出',
  sellBid: '以 Bid 价卖出',
  cancelAll: '撤销全部挂单',
  cancelLimitOrders: '撤销全部限价单',
  cancelStopOrders: '撤销全部止损单',
  cancelAsks: '撤销全部卖方向挂单',
  cancelBids: '撤销全部买方向挂单',
  switchReduceOnly: '切换只减仓模式',
  tempReduceOnly: '临时只减仓（按住）',
  switchPostOnly: '切换只做 Maker 模式',
}

/** 由 lib/risk-gate.ts 的 DEFAULT_TRADING_HOTKEYS 的 key 集合批量生成 action 命令定义 */
export function tradingActionCommandsFrom(actionIds: readonly string[]): CommandDefinition[] {
  return actionIds.map((id) => ({
    id,
    label: TRADING_ACTION_LABELS[id] ?? id,
    aliases: [id.toUpperCase()],
    source: { kind: 'action' },
    params: [],
    trading: true,
  }))
}
