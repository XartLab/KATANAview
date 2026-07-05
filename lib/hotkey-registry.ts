// HotkeyRegistry —— 全局热键注册中心（issue #20）。
// 纯逻辑模块，不碰 window/DOM——仓内 vitest environment: 'node'。真正的
// window.addEventListener 接线在消费方（components/terminal 里的一个薄 hook）里做，
// 本文件只负责：注册表数据结构 + 冲突检测 + scope 分层解析 + 锁定态感知的静默判定。
//
// 语义对齐 docs/atas-reference/hotkeys-riskgate.md：
//   - scope 分层：'global'（任何时候，含面板未聚焦）vs 'panel'（仅当声明的面板类型聚焦时触发）。
//   - 交易类热键（category:'trading'）必须尊重 RiskGate 锁定态语义与 replay 态语义：
//     锁定态（fixture playback）—— 触发但静默由 CommandRegistry/调用方决定是否弹"演示模式"提示，
//     本注册表只负责"是否应该派发"这一层判断（shouldDispatch），不关心具体动作副作用。
//   - replay 态：交易类热键完全不响应（不进入 shouldDispatch 的候选，与"响应但拦截"的锁定态语义
//     是两种不同状态——见文档验收标准 12）。
//   - 非交易类热键（category !== 'trading'）永远不受锁定态/replay 态影响。
//   - 输入框聚焦时（isTextInputFocused）多数热键不应触发，Escape 类（allowWhenTyping:true）例外。

export type HotkeyScope = 'global' | 'panel'
export type HotkeyCategory = 'global' | 'trading' | 'charting' | 'smartDom' | 'screenshot'

export type HotkeyBinding = {
  /** 动作 id，全局唯一——建议与 CommandRegistry 的 command id 同名，便于两边对照 */
  id: string
  /** 展示用名称（中文） */
  label: string
  category: HotkeyCategory
  scope: HotkeyScope
  /** scope==='panel' 时必须声明所属面板类型（对应 panel-registry 的 PanelType 字符串，不在此处做类型耦合） */
  panelType?: string
  /** 当前绑定键位；null = 未绑定（对应文档 `<Not set>`） */
  key: string | null
  /** 输入框聚焦时是否仍然触发（Escape 类例外），默认 false */
  allowWhenTyping?: boolean
  /** 是否需要"按住"语义（keydown 激活/keyup 恢复），默认 false（走一次性 keydown 触发） */
  hold?: boolean
}

export type HotkeyConflict = {
  key: string
  ids: string[]
}

/**
 * 键位归一化：支持 'Ctrl+Shift+I' 这类组合键字符串（截图热键三项：Ctrl+Shift+I / Ctrl+K / Ctrl+Alt+C）。
 * 单字符主键大小写不敏感（与 risk-gate.hotkeyActionForKey 对齐），修饰键顺序固定为 Ctrl/Alt/Shift，
 * 具名键（ArrowUp/Escape/Tab/F9 等）原样比对，空格键统一表示为字面量 ' '。
 */
export function normalizeKey(key: string): string {
  const parts = key.split('+')
  const main = parts[parts.length - 1]
  const mods = parts.slice(0, -1).map((m) => m.toLowerCase())
  const normMain = main.length === 1 ? main.toLowerCase() : main
  const ordered = ['ctrl', 'alt', 'shift'].filter((m) => mods.includes(m))
  return [...ordered, normMain].join('+')
}

/** 由真实 KeyboardEvent（或等价的最小字段子集）构造与 normalizeKey 输出一致的组合键字符串，供派发方比对 */
export function comboFromEvent(e: { key: string; ctrlKey?: boolean; altKey?: boolean; shiftKey?: boolean }): string {
  const mods: string[] = []
  if (e.ctrlKey) mods.push('Ctrl')
  if (e.altKey) mods.push('Alt')
  if (e.shiftKey) mods.push('Shift')
  return normalizeKey([...mods, e.key].join('+'))
}

/**
 * HotkeyRegistry：不可变数据结构式注册表（register/unregister 返回新实例，不做内部可变状态），
 * 与仓内既有 risk-gate.ts 的"纯函数状态机"风格保持一致，方便在 React state 里直接持有。
 */
export class HotkeyRegistry {
  private readonly bindings: ReadonlyMap<string, HotkeyBinding>

  private constructor(bindings: ReadonlyMap<string, HotkeyBinding>) {
    this.bindings = bindings
  }

  static empty(): HotkeyRegistry {
    return new HotkeyRegistry(new Map())
  }

  static from(bindings: HotkeyBinding[]): HotkeyRegistry {
    let reg = HotkeyRegistry.empty()
    for (const b of bindings) reg = reg.register(b)
    return reg
  }

  /** 注册一个新绑定（同 id 重复注册 = 覆盖更新，不算冲突——冲突特指"不同 id 抢同一键位"） */
  register(binding: HotkeyBinding): HotkeyRegistry {
    const next = new Map(this.bindings)
    next.set(binding.id, binding)
    return new HotkeyRegistry(next)
  }

  unregister(id: string): HotkeyRegistry {
    if (!this.bindings.has(id)) return this
    const next = new Map(this.bindings)
    next.delete(id)
    return new HotkeyRegistry(next)
  }

  get(id: string): HotkeyBinding | undefined {
    return this.bindings.get(id)
  }

  all(): HotkeyBinding[] {
    return Array.from(this.bindings.values())
  }

  byCategory(category: HotkeyCategory): HotkeyBinding[] {
    return this.all().filter((b) => b.category === category)
  }

  /**
   * 冲突检测：同一键位（归一化后）被 >=2 个不同动作占用即为冲突。
   * 未绑定（key:null）不参与冲突检测。scope 不同也算冲突——global 热键与某 panel 热键
   * 抢同一个键位时，用户在该面板聚焦时无法区分实际会触发哪个，必须暴露为冲突。
   */
  findConflicts(): HotkeyConflict[] {
    const byKey = new Map<string, string[]>()
    for (const b of this.all()) {
      if (b.key == null) continue
      const norm = normalizeKey(b.key)
      const ids = byKey.get(norm) ?? []
      ids.push(b.id)
      byKey.set(norm, ids)
    }
    const conflicts: HotkeyConflict[] = []
    for (const [key, ids] of byKey.entries()) {
      if (ids.length > 1) conflicts.push({ key, ids: ids.sort() })
    }
    return conflicts.sort((a, b) => a.key.localeCompare(b.key))
  }

  hasConflict(id: string): boolean {
    const binding = this.bindings.get(id)
    if (!binding?.key) return false
    return this.findConflicts().some((c) => c.ids.includes(id))
  }

  /**
   * 尝试重新绑定某动作到新键位。若新键位已被其他动作占用，返回 { ok:false, conflictWith }
   * 且注册表原样不变（两个动作的绑定都不破坏）——对齐文档验收标准 11。
   */
  rebind(id: string, newKey: string | null): { ok: true; registry: HotkeyRegistry } | { ok: false; conflictWith: string } {
    const binding = this.bindings.get(id)
    if (!binding) return { ok: false, conflictWith: '' }
    if (newKey != null) {
      const norm = normalizeKey(newKey)
      const occupant = this.all().find((b) => b.id !== id && b.key != null && normalizeKey(b.key) === norm)
      if (occupant) return { ok: false, conflictWith: occupant.id }
    }
    return { ok: true, registry: this.register({ ...binding, key: newKey }) }
  }

  /**
   * 按键位 + scope 解析候选绑定：优先级 panel（当前聚焦面板类型匹配）> global。
   * 同一键位在 panel 与 global 各绑了一个动作时，聚焦该面板期间 panel 绑定生效（更具体的 scope 优先）；
   * 未聚焦任何面板（focusedPanelType 为 null）时只考虑 global 绑定。
   * 返回 null 表示该键位未绑定任何已知动作。
   */
  resolve(key: string, focusedPanelType: string | null): HotkeyBinding | null {
    const norm = normalizeKey(key)
    const candidates = this.all().filter((b) => b.key != null && normalizeKey(b.key) === norm)
    if (candidates.length === 0) return null
    if (focusedPanelType != null) {
      const panelMatch = candidates.find((b) => b.scope === 'panel' && b.panelType === focusedPanelType)
      if (panelMatch) return panelMatch
    }
    const globalMatch = candidates.find((b) => b.scope === 'global')
    if (globalMatch) return globalMatch
    // scope==='panel' 但当前聚焦面板类型不匹配 → 该绑定在当前上下文不生效
    return null
  }
}

/* ---------- 派发上下文：锁定态 + replay 态 + 输入框聚焦 守卫 ---------- */

export type DispatchContext = {
  /** 是否处于交易锁定态（来自 lib/risk-gate.ts TradingLockState.locked） */
  tradingLocked: boolean
  /** 是否处于 replay 态——replay 期间 Trading 分类热键完全静默，不同于锁定态"响应但拦截" */
  replay: boolean
  /** 键盘事件是否发生在文本输入元素上（<input>/<textarea>/contenteditable） */
  isTextInputFocused: boolean
}

export type DispatchDecision =
  | { should: false; reason: 'no-binding' | 'typing-blocked' | 'replay-silent' }
  | { should: true; binding: HotkeyBinding; /** 交易类热键在锁定态下仍会派发，但调用方应展示"演示模式：交易已锁定"提示而非真实执行 */ locked: boolean }

/**
 * 判定某按键是否应该派发、以及派发给哪个 binding。这是 HotkeyRegistry 与 RiskGate 语义的唯一交汇点：
 *   - replay 态下 Trading 分类热键直接静默（should:false），连"已拦截"提示都不弹（文档验收标准 12）。
 *   - 锁定态下 Trading 分类热键仍然 should:true（locked:true）——调用方负责展示拦截提示，
 *     这样"键盘事件被正确捕获"这条链路本身可验证（文档交互枚举 1）。
 *   - 非 Trading 分类热键不受 tradingLocked/replay 影响。
 *   - 输入框聚焦时，除 allowWhenTyping:true 外一律不触发（Esc 类例外）。
 */
export function resolveDispatch(
  registry: HotkeyRegistry,
  key: string,
  focusedPanelType: string | null,
  ctx: DispatchContext,
): DispatchDecision {
  const binding = registry.resolve(key, focusedPanelType)
  if (!binding) return { should: false, reason: 'no-binding' }

  if (ctx.isTextInputFocused && !binding.allowWhenTyping) {
    return { should: false, reason: 'typing-blocked' }
  }

  if (binding.category === 'trading' && ctx.replay) {
    return { should: false, reason: 'replay-silent' }
  }

  const locked = binding.category === 'trading' && ctx.tradingLocked
  return { should: true, binding, locked }
}
