// CommandRegistry 单元测试（issue #20：GO bar 命令与热键共用同一命令表，别名冲突可检测）。
// 纯逻辑测试，不渲染组件——仓内 vitest environment: 'node'。
import { describe, expect, it } from 'vitest'
import {
  CommandRegistry,
  VERB_COMMAND_DEFS,
  panelCommandsFrom,
  tradingActionCommandsFrom,
  type CommandDefinition,
} from './command-registry'
import { PANEL_SPECS } from '@/components/terminal/panel-registry'
import { DEFAULT_TRADING_HOTKEYS } from './risk-gate'

describe('CommandRegistry — 注册 / 查询 / 别名解析', () => {
  const def: CommandDefinition = {
    id: 'ticket', label: '下单票', aliases: ['TICKET', 'QTRADE'],
    source: { kind: 'panel', panelType: 'ticket' }, params: [], trading: false,
  }

  it('register 后可用 get(id) 与 resolveAlias(任一别名) 查到同一条命令', () => {
    const reg = CommandRegistry.empty().register(def)
    expect(reg.get('ticket')).toEqual(def)
    expect(reg.resolveAlias('TICKET')).toEqual(def)
    expect(reg.resolveAlias('QTRADE')).toEqual(def)
  })

  it('resolveAlias 大小写不敏感', () => {
    const reg = CommandRegistry.from([def])
    expect(reg.resolveAlias('ticket')).toEqual(def)
    expect(reg.resolveAlias('Ticket')).toEqual(def)
  })

  it('resolveAlias 对未知别名返回 null', () => {
    const reg = CommandRegistry.from([def])
    expect(reg.resolveAlias('NOPE')).toBeNull()
  })

  it('unregister 移除命令；对不存在的 id 是 no-op', () => {
    const reg = CommandRegistry.from([def])
    const removed = reg.unregister('ticket')
    expect(removed.all().length).toBe(0)
    expect(removed.unregister('missing').all().length).toBe(0)
  })

  it('register 返回新实例，不改变原实例（不可变数据结构）', () => {
    const empty = CommandRegistry.empty()
    const withDef = empty.register(def)
    expect(empty.all().length).toBe(0)
    expect(withDef.all().length).toBe(1)
  })

  it('bySource 按来源过滤', () => {
    const reg = CommandRegistry.from([
      def,
      { id: 'bt', label: '回测', aliases: ['BT'], source: { kind: 'verb' }, params: [], trading: false },
    ])
    expect(reg.bySource('panel').map((c) => c.id)).toEqual(['ticket'])
    expect(reg.bySource('verb').map((c) => c.id)).toEqual(['bt'])
  })

  it('search 按标签或别名子串匹配，大小写不敏感', () => {
    const reg = CommandRegistry.from([def])
    expect(reg.search('ticket').map((c) => c.id)).toEqual(['ticket'])
    expect(reg.search('下单').map((c) => c.id)).toEqual(['ticket'])
    expect(reg.search('nope')).toEqual([])
  })

  it('search 空字符串返回全部命令', () => {
    const reg = CommandRegistry.from([def])
    expect(reg.search('').length).toBe(1)
  })
})

describe('CommandRegistry.findConflicts — 别名冲突检测', () => {
  it('两个不同命令共用同一别名 → 被抓到', () => {
    const reg = CommandRegistry.from([
      { id: 'a', label: 'A', aliases: ['X'], source: { kind: 'verb' }, params: [], trading: false },
      { id: 'b', label: 'B', aliases: ['X'], source: { kind: 'verb' }, params: [], trading: false },
    ])
    const conflicts = reg.findConflicts()
    expect(conflicts.length).toBe(1)
    expect(conflicts[0].alias).toBe('X')
    expect(conflicts[0].ids.sort()).toEqual(['a', 'b'])
  })

  it('别名大小写不敏感也算冲突', () => {
    const reg = CommandRegistry.from([
      { id: 'a', label: 'A', aliases: ['x'], source: { kind: 'verb' }, params: [], trading: false },
      { id: 'b', label: 'B', aliases: ['X'], source: { kind: 'verb' }, params: [], trading: false },
    ])
    expect(reg.findConflicts().length).toBe(1)
  })

  it('同一命令自身多个别名不算冲突', () => {
    const reg = CommandRegistry.from([
      { id: 'a', label: 'A', aliases: ['X', 'Y'], source: { kind: 'verb' }, params: [], trading: false },
    ])
    expect(reg.findConflicts()).toEqual([])
  })

  // 已知且有意的重叠（2 处）：
  //   - 'BT'：backtest 面板别名（无参数时打开面板）vs GO bar 动词命令 'bt <策略> <代码>'。
  //   - 'NEWS'：news 面板别名（无参数时打开面板）vs GO bar 动词命令 'news <代码>'（选中标的+开面板）。
  // 两者都不是真冲突的原因是 terminal.tsx#handleCommand 的既有解析顺序：parseGoCommand 先尝试
  // （要求特定数量的空格分隔 token 才匹配动词语法），不匹配再退回 COMMAND_PANELS 按裸 token 查——
  // 即"参数个数"而非"别名唯一性"是消歧依据。CommandRegistry.findConflicts 是通用别名唯一性检测，
  // 如实检测出这两条重叠，测试在此显式记录为已知例外，不代表登记逻辑有 bug。
  const KNOWN_CROSS_SOURCE_OVERLAPS = new Set(['BT', 'NEWS'])

  it('面板别名（panelCommandsFrom(PANEL_SPECS)）+ 内置动词命令（VERB_COMMAND_DEFS）合并注册后，除已知的 BT 重叠外无其他冲突', () => {
    const panelCommands = panelCommandsFrom(PANEL_SPECS)
    const reg = CommandRegistry.from([...panelCommands, ...VERB_COMMAND_DEFS])
    const conflicts = reg.findConflicts()
    expect(conflicts.map((c) => c.alias)).toEqual([...KNOWN_CROSS_SOURCE_OVERLAPS])
    expect(reg.all().length).toBe(panelCommands.length + VERB_COMMAND_DEFS.length)
  })

  it('交易类动作命令（tradingActionCommandsFrom）与面板/动词命令合并后，交易命令本身不引入新冲突', () => {
    const panelCommands = panelCommandsFrom(PANEL_SPECS)
    const tradingCommands = tradingActionCommandsFrom(Object.keys(DEFAULT_TRADING_HOTKEYS))
    const beforeTrading = CommandRegistry.from([...panelCommands, ...VERB_COMMAND_DEFS]).findConflicts()
    const afterTrading = CommandRegistry.from([...panelCommands, ...VERB_COMMAND_DEFS, ...tradingCommands]).findConflicts()
    expect(afterTrading.map((c) => c.alias)).toEqual(beforeTrading.map((c) => c.alias))
  })
})

describe('panelCommandsFrom — 面板 spec 批量登记（GO bar 与热键共用同一命令表的基础）', () => {
  it('每个面板 spec 产出一条 CommandDefinition，别名与 commands 字段一致', () => {
    const defs = panelCommandsFrom(PANEL_SPECS)
    expect(defs.length).toBe(PANEL_SPECS.length)
    const ticket = defs.find((d) => d.id === 'ticket')
    expect(ticket?.aliases).toEqual(['TICKET', 'QTRADE'])
    expect(ticket?.source).toEqual({ kind: 'panel', panelType: 'ticket' })
  })

  it('全部面板命令 trading 标记为 false（面板命令本身不是交易动作,交易语义在面板内部）', () => {
    const defs = panelCommandsFrom(PANEL_SPECS)
    expect(defs.every((d) => d.trading === false)).toBe(true)
  })
})

describe('tradingActionCommandsFrom — 14 项交易热键动作命令登记', () => {
  it('从 DEFAULT_TRADING_HOTKEYS 的 key 集合生成恰好 14 条命令，全部标记 trading:true', () => {
    const defs = tradingActionCommandsFrom(Object.keys(DEFAULT_TRADING_HOTKEYS))
    expect(defs.length).toBe(14)
    expect(defs.every((d) => d.trading === true)).toBe(true)
    expect(defs.every((d) => d.source.kind === 'action')).toBe(true)
  })
})

describe('VERB_COMMAND_DEFS — GO bar 动词命令登记（bt/review/news/risk/theme/help）', () => {
  it('包含全部既有动词命令，id 加 verb. 前缀避免与面板 type 字符串（如 news/risk）撞命名空间', () => {
    const ids = VERB_COMMAND_DEFS.map((d) => d.id)
    expect(ids.sort()).toEqual(['verb.bt', 'verb.help', 'verb.news', 'verb.review', 'verb.risk', 'verb.theme'])
  })

  it('别名文本与 dashboard.tsx parseGoCommand 的动词一致（大写）', () => {
    const aliases = VERB_COMMAND_DEFS.flatMap((d) => d.aliases)
    expect(aliases).toEqual(expect.arrayContaining(['BT', 'REVIEW', 'NEWS', 'RISK', 'THEME', 'HELP', '?']))
  })

  it('bt 命令声明了 strategy + symbol 两个必填参数', () => {
    const bt = VERB_COMMAND_DEFS.find((d) => d.id === 'verb.bt')!
    expect(bt.params.map((p) => p.name)).toEqual(['strategy', 'symbol'])
    expect(bt.params.every((p) => p.required)).toBe(true)
  })
})
