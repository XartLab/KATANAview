// HotkeyRegistry 单元测试（issue #20 验收标准：冲突检测在 vitest 里被抓 / 锁定态静默 / 聚焦守卫）。
// 纯逻辑测试，不渲染组件——仓内 vitest environment: 'node'，无 jsdom/testing-library。
import { describe, expect, it } from 'vitest'
import {
  HotkeyRegistry,
  comboFromEvent,
  normalizeKey,
  resolveDispatch,
  type HotkeyBinding,
} from './hotkey-registry'
import { DEFAULT_HOTKEY_BINDINGS, TRADING_HOTKEY_BINDINGS, NON_TRADING_HOTKEY_BINDINGS } from './hotkey-defaults'
import { DEFAULT_TRADING_HOTKEYS } from './risk-gate'

describe('HotkeyRegistry — 注册 / 注销 / 查询', () => {
  it('register 添加绑定，get/all 可查到', () => {
    const reg = HotkeyRegistry.empty().register({
      id: 'a', label: 'A', category: 'global', scope: 'global', key: 'a',
    })
    expect(reg.get('a')?.key).toBe('a')
    expect(reg.all().length).toBe(1)
  })

  it('同 id 重复注册 = 覆盖更新，不产生第二条记录', () => {
    const reg = HotkeyRegistry.empty()
      .register({ id: 'a', label: 'A', category: 'global', scope: 'global', key: 'a' })
      .register({ id: 'a', label: 'A2', category: 'global', scope: 'global', key: 'b' })
    expect(reg.all().length).toBe(1)
    expect(reg.get('a')?.key).toBe('b')
    expect(reg.get('a')?.label).toBe('A2')
  })

  it('unregister 移除绑定；对不存在的 id 是 no-op', () => {
    const reg = HotkeyRegistry.empty().register({ id: 'a', label: 'A', category: 'global', scope: 'global', key: 'a' })
    const removed = reg.unregister('a')
    expect(removed.all().length).toBe(0)
    const noop = removed.unregister('missing')
    expect(noop.all().length).toBe(0)
  })

  it('register/unregister 返回新实例，不改变原实例（不可变数据结构）', () => {
    const empty = HotkeyRegistry.empty()
    const withA = empty.register({ id: 'a', label: 'A', category: 'global', scope: 'global', key: 'a' })
    expect(empty.all().length).toBe(0)
    expect(withA.all().length).toBe(1)
  })

  it('byCategory 按分类过滤', () => {
    const reg = HotkeyRegistry.from([
      { id: 'a', label: 'A', category: 'trading', scope: 'global', key: 'a' },
      { id: 'b', label: 'B', category: 'global', scope: 'global', key: 'b' },
    ])
    expect(reg.byCategory('trading').map((b) => b.id)).toEqual(['a'])
  })
})

describe('HotkeyRegistry — 冲突检测（验收标准：冲突在 vitest 里被抓）', () => {
  it('两个不同动作绑定同一键位 → findConflicts 抓到', () => {
    const reg = HotkeyRegistry.from([
      { id: 'buy', label: '买', category: 'trading', scope: 'global', key: 'a' },
      { id: 'sell', label: '卖', category: 'trading', scope: 'global', key: 'a' },
    ])
    const conflicts = reg.findConflicts()
    expect(conflicts.length).toBe(1)
    expect(conflicts[0].key).toBe('a')
    expect(conflicts[0].ids.sort()).toEqual(['buy', 'sell'])
  })

  it('键位大小写不敏感也算冲突（单字符键）', () => {
    const reg = HotkeyRegistry.from([
      { id: 'x', label: 'X', category: 'global', scope: 'global', key: 'a' },
      { id: 'y', label: 'Y', category: 'global', scope: 'global', key: 'A' },
    ])
    expect(reg.findConflicts().length).toBe(1)
  })

  it('未绑定（key:null）不参与冲突检测', () => {
    const reg = HotkeyRegistry.from([
      { id: 'x', label: 'X', category: 'global', scope: 'global', key: null },
      { id: 'y', label: 'Y', category: 'global', scope: 'global', key: null },
    ])
    expect(reg.findConflicts().length).toBe(0)
  })

  it('不同 scope（global vs panel）抢同一键位依然算冲突', () => {
    const reg = HotkeyRegistry.from([
      { id: 'g', label: 'G', category: 'global', scope: 'global', key: 'k' },
      { id: 'p', label: 'P', category: 'global', scope: 'panel', panelType: 'chart', key: 'k' },
    ])
    expect(reg.findConflicts().length).toBe(1)
  })

  it('hasConflict 对涉及冲突的 id 返回 true，未涉及的返回 false', () => {
    const reg = HotkeyRegistry.from([
      { id: 'a', label: 'A', category: 'global', scope: 'global', key: 'k' },
      { id: 'b', label: 'B', category: 'global', scope: 'global', key: 'k' },
      { id: 'c', label: 'C', category: 'global', scope: 'global', key: 'm' },
    ])
    expect(reg.hasConflict('a')).toBe(true)
    expect(reg.hasConflict('b')).toBe(true)
    expect(reg.hasConflict('c')).toBe(false)
  })

  it('DEFAULT_HOTKEY_BINDINGS（交易 14 项 + 非交易默认）种子本身无冲突', () => {
    const reg = HotkeyRegistry.from(DEFAULT_HOTKEY_BINDINGS)
    expect(reg.findConflicts()).toEqual([])
  })
})

describe('HotkeyRegistry.rebind — 键位冲突检测拦截保存（验收标准 11）', () => {
  it('尝试把某动作重新绑定为已被占用的键位 → 保存被拦截，双方绑定均未破坏', () => {
    const reg = HotkeyRegistry.from([
      { id: 'buyMarket', label: '市价买入', category: 'trading', scope: 'global', key: 'ArrowUp' },
      { id: 'sellMarket', label: '市价卖出', category: 'trading', scope: 'global', key: 'ArrowDown' },
    ])
    const result = reg.rebind('buyMarket', 'ArrowDown')
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.conflictWith).toBe('sellMarket')
    // 重新读取原 registry（rebind 失败不返回新实例，调用方应继续用原 reg），两个动作绑定原样不变
    expect(reg.get('buyMarket')?.key).toBe('ArrowUp')
    expect(reg.get('sellMarket')?.key).toBe('ArrowDown')
  })

  it('绑定到空闲键位成功，返回新 registry', () => {
    const reg = HotkeyRegistry.from([{ id: 'a', label: 'A', category: 'global', scope: 'global', key: 'x' }])
    const result = reg.rebind('a', 'y')
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.registry.get('a')?.key).toBe('y')
  })

  it('绑定为 null（解绑）总是成功', () => {
    const reg = HotkeyRegistry.from([{ id: 'a', label: 'A', category: 'global', scope: 'global', key: 'x' }])
    const result = reg.rebind('a', null)
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.registry.get('a')?.key).toBeNull()
  })

  it('对不存在的 id 调用 rebind 返回失败', () => {
    const result = HotkeyRegistry.empty().rebind('missing', 'a')
    expect(result.ok).toBe(false)
  })
})

describe('HotkeyRegistry.resolve — scope 分层解析（panel 优先于 global）', () => {
  const reg = HotkeyRegistry.from([
    { id: 'global.k', label: 'Global K', category: 'global', scope: 'global', key: 'k' },
    { id: 'panel.k', label: 'Panel K (chart)', category: 'charting', scope: 'panel', panelType: 'chart', key: 'k' },
  ])

  it('聚焦匹配面板时，panel scope 绑定优先于 global 绑定', () => {
    const resolved = reg.resolve('k', 'chart')
    expect(resolved?.id).toBe('panel.k')
  })

  it('未聚焦任何面板（null）时，只解析出 global 绑定', () => {
    const resolved = reg.resolve('k', null)
    expect(resolved?.id).toBe('global.k')
  })

  it('聚焦了不匹配的面板类型时，该键位在当前上下文只解析出 global 绑定', () => {
    const resolved = reg.resolve('k', 'orderbook')
    expect(resolved?.id).toBe('global.k')
  })

  it('未知键位返回 null', () => {
    expect(reg.resolve('z', null)).toBeNull()
  })
})

describe('normalizeKey / comboFromEvent — 组合键归一化（截图热键 Ctrl+Shift+I 等）', () => {
  it('单字符键大小写不敏感', () => {
    expect(normalizeKey('a')).toBe(normalizeKey('A'))
  })

  it('具名键（ArrowUp/Escape）原样比对，不做大小写折叠', () => {
    expect(normalizeKey('ArrowUp')).toBe('ArrowUp')
    expect(normalizeKey('Escape')).toBe('Escape')
  })

  it('修饰键顺序无关：Shift+Ctrl+I 与 Ctrl+Shift+I 归一化后相同', () => {
    expect(normalizeKey('Shift+Ctrl+I')).toBe(normalizeKey('Ctrl+Shift+I'))
  })

  it('comboFromEvent 从 KeyboardEvent 字段构造出与绑定键位一致的组合键字符串', () => {
    const combo = comboFromEvent({ key: 'i', ctrlKey: true, shiftKey: true })
    expect(combo).toBe(normalizeKey('Ctrl+Shift+I'))
  })

  it('三个截图热键的组合键可以互相区分（不会互相归一化成同一个值）', () => {
    const copyImage = comboFromEvent({ key: 'I', ctrlKey: true, shiftKey: true })
    const copyLink = comboFromEvent({ key: 'k', ctrlKey: true })
    const downloadImage = comboFromEvent({ key: 'c', ctrlKey: true, altKey: true })
    expect(new Set([copyImage, copyLink, downloadImage]).size).toBe(3)
  })
})

describe('resolveDispatch — 锁定态静默 / replay 静默 / 输入框聚焦守卫', () => {
  const tradingBinding: HotkeyBinding = {
    id: 'buyMarket', label: '市价买入', category: 'trading', scope: 'global', key: 'ArrowUp',
  }
  const globalBinding: HotkeyBinding = {
    id: 'goto.chart', label: '打开图表', category: 'global', scope: 'global', key: '2',
  }
  const escBinding: HotkeyBinding = {
    id: 'ui.dismiss', label: '关闭弹层', category: 'global', scope: 'global', key: 'Escape', allowWhenTyping: true,
  }
  const reg = HotkeyRegistry.from([tradingBinding, globalBinding, escBinding])

  it('交易类热键在锁定态下 should=true 但 locked=true（响应但拦截，键盘链路本身可验证）', () => {
    const decision = resolveDispatch(reg, 'ArrowUp', null, {
      tradingLocked: true, replay: false, isTextInputFocused: false,
    })
    expect(decision.should).toBe(true)
    if (decision.should) {
      expect(decision.binding.id).toBe('buyMarket')
      expect(decision.locked).toBe(true)
    }
  })

  it('交易类热键在解锁态下 should=true 且 locked=false', () => {
    const decision = resolveDispatch(reg, 'ArrowUp', null, {
      tradingLocked: false, replay: false, isTextInputFocused: false,
    })
    expect(decision.should).toBe(true)
    if (decision.should) expect(decision.locked).toBe(false)
  })

  it('replay 态下交易类热键完全静默（should=false），区别于锁定态的"响应但拦截"', () => {
    const decision = resolveDispatch(reg, 'ArrowUp', null, {
      tradingLocked: true, replay: true, isTextInputFocused: false,
    })
    expect(decision.should).toBe(false)
    if (!decision.should) expect(decision.reason).toBe('replay-silent')
  })

  it('replay 态下非交易类热键不受影响，正常派发', () => {
    const decision = resolveDispatch(reg, '2', null, {
      tradingLocked: true, replay: true, isTextInputFocused: false,
    })
    expect(decision.should).toBe(true)
  })

  it('非交易类热键不受 tradingLocked 影响', () => {
    const decision = resolveDispatch(reg, '2', null, {
      tradingLocked: true, replay: false, isTextInputFocused: false,
    })
    expect(decision.should).toBe(true)
    if (decision.should) expect(decision.locked).toBe(false)
  })

  it('输入框聚焦时，普通热键不触发（typing-blocked）', () => {
    const decision = resolveDispatch(reg, '2', null, {
      tradingLocked: false, replay: false, isTextInputFocused: true,
    })
    expect(decision.should).toBe(false)
    if (!decision.should) expect(decision.reason).toBe('typing-blocked')
  })

  it('输入框聚焦时，交易类热键也不触发（不应该在打字时误触发下单）', () => {
    const decision = resolveDispatch(reg, 'ArrowUp', null, {
      tradingLocked: true, replay: false, isTextInputFocused: true,
    })
    expect(decision.should).toBe(false)
  })

  it('Escape 类（allowWhenTyping:true）在输入框聚焦时依然触发', () => {
    const decision = resolveDispatch(reg, 'Escape', null, {
      tradingLocked: false, replay: false, isTextInputFocused: true,
    })
    expect(decision.should).toBe(true)
    if (decision.should) expect(decision.binding.id).toBe('ui.dismiss')
  })

  it('未绑定键位 → should=false, reason=no-binding', () => {
    const decision = resolveDispatch(reg, 'q', null, {
      tradingLocked: false, replay: false, isTextInputFocused: false,
    })
    expect(decision.should).toBe(false)
    if (!decision.should) expect(decision.reason).toBe('no-binding')
  })
})

describe('hotkey-defaults — 交易 14 项键位与 lib/risk-gate.ts 唯一事实源精确对齐', () => {
  it('TRADING_HOTKEY_BINDINGS 恰好 14 项，且键位与 DEFAULT_TRADING_HOTKEYS 逐一一致', () => {
    expect(TRADING_HOTKEY_BINDINGS.length).toBe(14)
    for (const binding of TRADING_HOTKEY_BINDINGS) {
      expect(binding.key).toBe(DEFAULT_TRADING_HOTKEYS[binding.id as keyof typeof DEFAULT_TRADING_HOTKEYS])
      expect(binding.category).toBe('trading')
    }
  })

  it('tempReduceOnly 标记为 hold:true（按住语义），其余交易热键 hold 为假值', () => {
    const temp = TRADING_HOTKEY_BINDINGS.find((b) => b.id === 'tempReduceOnly')
    expect(temp?.hold).toBe(true)
    const others = TRADING_HOTKEY_BINDINGS.filter((b) => b.id !== 'tempReduceOnly')
    for (const b of others) expect(b.hold).toBeFalsy()
  })

  it('非交易类默认绑定 >= 6 项真机可用键位（验收标准）', () => {
    const bound = NON_TRADING_HOTKEY_BINDINGS.filter((b) => b.key != null)
    expect(bound.length).toBeGreaterThanOrEqual(6)
  })

  it('非交易类默认绑定与交易类默认绑定之间无键位冲突', () => {
    const reg = HotkeyRegistry.from(DEFAULT_HOTKEY_BINDINGS)
    expect(reg.findConflicts()).toEqual([])
  })
})
