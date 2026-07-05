// 集成测试（issue #18）：kd-feed 的 replay 态 × HotkeyRegistry 的全部 14 个交易类热键 +
// replay.toggle 非交易热键，验证 terminal.tsx 实际接线的语义（isReplay 镜像 getFeedStatus().replay，
// 喂给 useHotkeys 的 dispatchCtx.replay）真的能让全部交易热键静默，而非交易类的回放控制热键
// 不受影响——这是 lib/hotkey-registry.test.ts 用单个样例 binding 验证的规则在“真实注册表 + 真实
// kd-feed 状态”组合下的收口断言，覆盖 docs/ux/atas-capture/hotkeys-riskgate.md 验收标准 12。
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { resolveDispatch, type DispatchContext } from './hotkey-registry'
import { HotkeyRegistry } from './hotkey-registry'
import { DEFAULT_HOTKEY_BINDINGS, TRADING_HOTKEY_BINDINGS } from './hotkey-defaults'
import { DEFAULT_TRADING_HOTKEYS } from './risk-gate'
import { enterReplay, exitReplay, getFeedStatus, resetFixtureState, toggleReplayPlaying } from './kd-feed'

const registry = HotkeyRegistry.from(DEFAULT_HOTKEY_BINDINGS)

function ctxFromFeed(overrides: Partial<DispatchContext> = {}): DispatchContext {
  return {
    tradingLocked: true,
    replay: getFeedStatus().replay,
    isTextInputFocused: false,
    ...overrides,
  }
}

beforeEach(() => {
  resetFixtureState()
})

afterEach(() => {
  if (getFeedStatus().replay) exitReplay()
})

describe('kd-feed replay 态 → 全部 14 个交易热键静默（真实注册表 + 真实 feed 状态）', () => {
  const boundTradingActions = (
    Object.entries(DEFAULT_TRADING_HOTKEYS) as [string, string | null][]
  ).filter(([, key]) => key !== null)

  it('sanity: 14 项交易热键中有默认键位的子集非空（其余为 <Not set>）', () => {
    expect(TRADING_HOTKEY_BINDINGS.length).toBe(14)
    expect(boundTradingActions.length).toBeGreaterThan(0)
    expect(boundTradingActions.length).toBeLessThan(14)
  })

  it('非 replay 态：全部已绑定交易热键 should=true（受锁定态支配，不静默）', () => {
    expect(getFeedStatus().replay).toBe(false)
    for (const [, key] of boundTradingActions) {
      const decision = resolveDispatch(registry, key as string, null, ctxFromFeed())
      expect(decision.should, `key=${key}`).toBe(true)
    }
  })

  it('进入 replay 态后：同一份注册表下全部已绑定交易热键 should=false，reason=replay-silent', () => {
    enterReplay()
    expect(getFeedStatus().replay).toBe(true)
    for (const [action, key] of boundTradingActions) {
      const decision = resolveDispatch(registry, key as string, null, ctxFromFeed())
      expect(decision.should, `action=${action} key=${key}`).toBe(false)
      if (!decision.should) expect(decision.reason, `action=${action}`).toBe('replay-silent')
    }
  })

  it('退出 replay 态后：交易热键恢复 should=true（响应但拦截语义），无残留静默', () => {
    enterReplay()
    exitReplay()
    expect(getFeedStatus().replay).toBe(false)
    for (const [, key] of boundTradingActions) {
      const decision = resolveDispatch(registry, key as string, null, ctxFromFeed())
      expect(decision.should, `key=${key}`).toBe(true)
    }
  })

  it('replay.toggle（非交易类）在 replay 态下不受静默规则影响，且真的能驱动 kd-feed 播放/暂停', () => {
    enterReplay()
    const decision = resolveDispatch(registry, ' ', null, ctxFromFeed())
    expect(decision.should).toBe(true)
    if (decision.should) expect(decision.binding.id).toBe('replay.toggle')

    expect(getFeedStatus().playing).toBe(false) // enterReplay 默认暂停
    toggleReplayPlaying()
    expect(getFeedStatus().playing).toBe(true)
    toggleReplayPlaying()
    expect(getFeedStatus().playing).toBe(false)
  })

  it('replay.toggle 在非 replay 态下仍能被派发（键盘链路不因未进入回放而失效），但 toggleReplayPlaying 本身是 no-op', () => {
    expect(getFeedStatus().replay).toBe(false)
    const decision = resolveDispatch(registry, ' ', null, ctxFromFeed())
    expect(decision.should).toBe(true)
    const before = getFeedStatus()
    toggleReplayPlaying()
    expect(getFeedStatus()).toEqual(before)
  })
})
