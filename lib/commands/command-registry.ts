// CommandRegistry —— 彭博式 GO Bar 命令系统。
//
// 语法：
//   <SYMBOL>              裸标的：切换当前标的
//   <SYMBOL> <FUNC>       标的 + 功能：打开对应面板并联动标的（如 AAPL OB）
//   <FUNC>                功能：对当前标的打开面板（如 OB、TAPE、GP）
//   <SYMBOL> GO / GO      装载「个股研究」Desk
//   HELP                  帮助

export interface CommandContext {
  setActiveSymbol: (raw: string) => boolean
  activeSymbol: string
  openPanel: (type: string, params?: Record<string, unknown>) => void
  loadDesk: (presetId: string) => void
  setSpeed: (mult: number) => void
  setQuality: (q: 'realtime' | 'delayed' | 'degraded') => void
  resolveSymbol: (raw: string) => string | null
  emit: (line: string, kind?: 'info' | 'error' | 'ok') => void
}

export interface CommandDef {
  /** 功能关键字（大写），可多个别名 */
  keywords: string[]
  title: string
  /** Material Symbols 图标名（用于 GO Bar 补全项） */
  icon?: string
  /** 触发时执行；symbol 为已解析的标的（若命令携带） */
  run: (ctx: CommandContext, symbol: string | null, args: string[]) => void
}

/** GO Bar 补全项 */
export interface Suggestion {
  code: string // 主关键字（展示用）
  title: string
  icon: string
  kind: 'symbol' | 'command'
}

class CommandRegistryImpl {
  private defs: CommandDef[] = []
  private byKeyword = new Map<string, CommandDef>()

  register(def: CommandDef) {
    this.defs.push(def)
    for (const k of def.keywords) this.byKeyword.set(k.toUpperCase(), def)
  }

  registerAll(defs: CommandDef[]) {
    defs.forEach((d) => this.register(d))
  }

  list(): CommandDef[] {
    return this.defs
  }

  lookup(keyword: string): CommandDef | undefined {
    return this.byKeyword.get(keyword.toUpperCase())
  }

  /**
   * 为 GO Bar 提供补全项：先匹配标的（含别名/前缀），再匹配功能命令关键字/标题。
   * resolveSymbol 由调用方注入（来自 kd-feed），避免此模块直接依赖行情数据。
   */
  suggest(
    raw: string,
    symbols: { code: string; name: string }[],
    limit = 7,
  ): Suggestion[] {
    const q = raw.trim().toUpperCase()
    if (!q) return []
    const tokens = q.split(/\s+/)
    const last = tokens[tokens.length - 1]

    const out: Suggestion[] = []

    // 标的匹配（仅在首 token 阶段建议）
    if (tokens.length === 1) {
      for (const s of symbols) {
        if (s.code.toUpperCase().startsWith(last) || s.name.includes(raw.trim())) {
          out.push({ code: s.code, title: s.name, icon: 'trending_up', kind: 'symbol' })
        }
      }
    }

    // 功能命令匹配
    for (const def of this.defs) {
      const hitKw = def.keywords.find((k) => k.startsWith(last))
      if (hitKw || def.title.includes(raw.trim())) {
        out.push({
          code: hitKw ?? def.keywords[0],
          title: def.title,
          icon: def.icon ?? 'bolt',
          kind: 'command',
        })
      }
    }

    return out.slice(0, limit)
  }

  /** 解析并执行一行命令 */
  execute(raw: string, ctx: CommandContext) {
    const line = raw.trim()
    if (!line) return
    const tokens = line.split(/\s+/)
    const upper = tokens.map((t) => t.toUpperCase())

    // 1) 纯功能命令（首 token 是已知功能）
    const firstCmd = this.lookup(upper[0])
    if (firstCmd) {
      firstCmd.run(ctx, null, tokens.slice(1))
      return
    }

    // 2) 尝试把首 token 当标的
    const sym = ctx.resolveSymbol(tokens[0])
    if (sym) {
      const rest = upper.slice(1)
      if (rest.length === 0) {
        // 裸标的
        ctx.setActiveSymbol(sym)
        ctx.emit(`已切换标的 → ${sym}`, 'ok')
        return
      }
      // 标的 + 功能
      const cmd = this.lookup(rest[0])
      if (cmd) {
        ctx.setActiveSymbol(sym)
        cmd.run(ctx, sym, tokens.slice(2))
        return
      }
      ctx.emit(`未知功能：${rest[0]}（输入 HELP 查看）`, 'error')
      return
    }

    ctx.emit(`无法识别：${line}（输入 HELP 查看命令）`, 'error')
  }
}

export const CommandRegistry = new CommandRegistryImpl()
