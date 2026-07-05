// RiskGate 单元测试（issue #17 验收标准 1/2/RiskGate 拦截全部意图/锁定态语义）。
// 纯逻辑测试，不渲染组件——仓内 vitest environment: 'node'，无 jsdom/testing-library。
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_TRADING_HOTKEYS,
  activateTempReduceOnly,
  evaluateIntent,
  hotkeyActionForKey,
  initialLockState,
  initialTradeModeFlags,
  releaseTempReduceOnly,
  relock,
  requestConfirmToken,
  requiresConfirmToken,
  toggleReduceOnly,
  togglePostOnly,
  unlock,
  type OrderIntent,
  type OrderIntentKind,
} from './risk-gate'

const BASE_INTENT: OrderIntent = { kind: 'market', symbol: 'AAPL', side: 'buy', qty: 10 }

describe('RiskGate.evaluateIntent — P0 全部拒绝（产品红线）', () => {
  const ALL_KINDS: OrderIntentKind[] = [
    'market', 'limit', 'takeProfit', 'stopLoss', 'flatten', 'reverse',
    'cancelAll', 'cancelLimitOrders', 'cancelStopOrders',
  ]

  it('locked 态下，全部意图种类均被 REJECTED 且带理由', () => {
    const lock = initialLockState()
    for (const kind of ALL_KINDS) {
      const verdict = evaluateIntent({ ...BASE_INTENT, kind }, lock)
      expect(verdict.decision, kind).toBe('REJECTED')
      expect(verdict.reason.length, kind).toBeGreaterThan(0)
    }
  })

  it('unlocked（PAPER）态下，全部意图种类依然 100% REJECTED —— 不存在真实下单路径', () => {
    const lock = unlock(initialLockState())
    expect(lock.locked).toBe(false)
    for (const kind of ALL_KINDS) {
      const verdict = evaluateIntent({ ...BASE_INTENT, kind }, lock)
      expect(verdict.decision, kind).toBe('REJECTED')
    }
  })

  it('flatten/reverse 带有效 confirmToken 时 wasConfirmed=true，但 decision 依旧 REJECTED', () => {
    const lock = unlock(initialLockState())
    const token = requestConfirmToken({ kind: 'flatten', symbol: 'AAPL' })
    const verdict = evaluateIntent({ ...BASE_INTENT, kind: 'flatten', confirmToken: token }, lock)
    expect(verdict.wasConfirmed).toBe(true)
    expect(verdict.decision).toBe('REJECTED')
  })

  it('flatten/reverse 缺失 confirmToken 时 wasConfirmed=false', () => {
    const lock = unlock(initialLockState())
    const verdict = evaluateIntent({ ...BASE_INTENT, kind: 'reverse' }, lock)
    expect(verdict.wasConfirmed).toBe(false)
  })

  it('非 flatten/reverse 意图不要求 confirmToken，wasConfirmed 恒为 true', () => {
    const lock = unlock(initialLockState())
    const verdict = evaluateIntent({ ...BASE_INTENT, kind: 'market' }, lock)
    expect(verdict.wasConfirmed).toBe(true)
  })

  it('requiresConfirmToken 只对 flatten/reverse 返回 true', () => {
    expect(requiresConfirmToken('flatten')).toBe(true)
    expect(requiresConfirmToken('reverse')).toBe(true)
    expect(requiresConfirmToken('market')).toBe(false)
    expect(requiresConfirmToken('limit')).toBe(false)
    expect(requiresConfirmToken('cancelAll')).toBe(false)
  })
})

describe('锁定态状态机 —— tradingLockedByDefault + 仅 PAPER 可解锁', () => {
  it('initialLockState 默认锁定且为 PAPER 模式', () => {
    const s = initialLockState()
    expect(s.locked).toBe(true)
    expect(s.mode).toBe('PAPER')
  })

  it('unlock() 在 PAPER 模式下翻转 locked 为 false', () => {
    const s = unlock(initialLockState())
    expect(s.locked).toBe(false)
  })

  it('unlock() 在非 PAPER（LIVE）模式下是 no-op，保持锁定', () => {
    const liveLocked = { locked: true, mode: 'LIVE' as const }
    const after = unlock(liveLocked)
    expect(after.locked).toBe(true)
    expect(after).toEqual(liveLocked)
  })

  it('relock() 可在任意模式下重新锁定', () => {
    const unlocked = unlock(initialLockState())
    const relocked = relock(unlocked)
    expect(relocked.locked).toBe(true)
  })
})

describe('交易类热键 —— 14 项默认键位与文档精确一致', () => {
  it('7 个已绑定键位与文档一致', () => {
    expect(DEFAULT_TRADING_HOTKEYS.buyMarket).toBe('ArrowUp')
    expect(DEFAULT_TRADING_HOTKEYS.sellMarket).toBe('ArrowDown')
    expect(DEFAULT_TRADING_HOTKEYS.buyBid).toBe('a')
    expect(DEFAULT_TRADING_HOTKEYS.sellAsk).toBe('d')
    expect(DEFAULT_TRADING_HOTKEYS.cancelAll).toBe('e')
    expect(DEFAULT_TRADING_HOTKEYS.cancelLimitOrders).toBe('z')
    expect(DEFAULT_TRADING_HOTKEYS.cancelStopOrders).toBe('x')
    expect(DEFAULT_TRADING_HOTKEYS.tempReduceOnly).toBe('c')
  })

  it('7 个未绑定项为 null（<Not set>）', () => {
    expect(DEFAULT_TRADING_HOTKEYS.buyAsk).toBeNull()
    expect(DEFAULT_TRADING_HOTKEYS.sellBid).toBeNull()
    expect(DEFAULT_TRADING_HOTKEYS.cancelAsks).toBeNull()
    expect(DEFAULT_TRADING_HOTKEYS.cancelBids).toBeNull()
    expect(DEFAULT_TRADING_HOTKEYS.switchReduceOnly).toBeNull()
    expect(DEFAULT_TRADING_HOTKEYS.switchPostOnly).toBeNull()
  })

  it('恰好 14 个交易类热键动作', () => {
    expect(Object.keys(DEFAULT_TRADING_HOTKEYS).length).toBe(14)
  })

  it('hotkeyActionForKey 正确反查已绑定键位（大小写不敏感，单字符键）', () => {
    expect(hotkeyActionForKey('a')).toBe('buyBid')
    expect(hotkeyActionForKey('A')).toBe('buyBid')
    expect(hotkeyActionForKey('ArrowUp')).toBe('buyMarket')
    expect(hotkeyActionForKey('ArrowDown')).toBe('sellMarket')
    expect(hotkeyActionForKey('c')).toBe('tempReduceOnly')
  })

  it('hotkeyActionForKey 对未绑定/未知键返回 null', () => {
    expect(hotkeyActionForKey('q')).toBeNull()
    expect(hotkeyActionForKey('F5')).toBeNull()
  })
})

describe('tempReduceOnly 按住语义 —— keydown 激活 / keyup 精确还原，不超时自动恢复', () => {
  it('keydown 激活后 reduceOnly=true，且记录激活前的值', () => {
    const flags = initialTradeModeFlags()
    const activated = activateTempReduceOnly(flags)
    expect(activated.reduceOnly).toBe(true)
    expect(activated.tempReduceOnlyPrevValue).toBe(false)
  })

  it('keyup 后精确还原为激活前的值（激活前为 false）', () => {
    const flags = initialTradeModeFlags()
    const activated = activateTempReduceOnly(flags)
    const released = releaseTempReduceOnly(activated)
    expect(released.reduceOnly).toBe(false)
    expect(released.tempReduceOnlyPrevValue).toBeNull()
  })

  it('若激活前 reduceOnly 已经是 true（用户手动开了 switchReduceOnly），keyup 后仍应保持 true', () => {
    const flags = toggleReduceOnly(initialTradeModeFlags()) // 手动打开
    const activated = activateTempReduceOnly(flags)
    expect(activated.tempReduceOnlyPrevValue).toBe(true)
    const released = releaseTempReduceOnly(activated)
    expect(released.reduceOnly).toBe(true)
  })

  it('重复 keydown（浏览器按键重复）不覆盖已记录的 prevValue，保持幂等', () => {
    const flags = initialTradeModeFlags()
    const once = activateTempReduceOnly(flags)
    const twice = activateTempReduceOnly(once)
    expect(twice.tempReduceOnlyPrevValue).toBe(false)
    expect(twice.reduceOnly).toBe(true)
  })

  it('未激活时 keyup 是 no-op', () => {
    const flags = initialTradeModeFlags()
    const released = releaseTempReduceOnly(flags)
    expect(released).toEqual(flags)
  })

  it('switchReduceOnly / switchPostOnly 是持续开关，直接取反', () => {
    const flags = initialTradeModeFlags()
    const r1 = toggleReduceOnly(flags)
    expect(r1.reduceOnly).toBe(true)
    const r2 = toggleReduceOnly(r1)
    expect(r2.reduceOnly).toBe(false)

    const p1 = togglePostOnly(flags)
    expect(p1.postOnly).toBe(true)
  })
})

describe('requestConfirmToken —— 一次性确认 token', () => {
  it('生成的 token 以 confirm- 前缀开头，包含 kind 与 symbol', () => {
    const token = requestConfirmToken({ kind: 'flatten', symbol: 'BTC-USDT' })
    expect(token.startsWith('confirm-')).toBe(true)
    expect(token).toContain('flatten')
    expect(token).toContain('BTC-USDT')
  })
})
