// ReplayControlBar 挂钟测试（issue #18）：播放/暂停/步进/倍速/快进 + StatusBar REPLAY 语义 +
// 确定性快进复现（同 seed+同 seq 序列必产生完全相同的帧）。
//
// 全部断言只经由 lib/kd-feed.ts 冻结的订阅面 API（subscribeFeedStatus/subscribeLane/
// subscribeOrderflowSummary）与本片新增的 replay 挂钟函数，不碰内部实现细节。
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  configureDeterministicFixture,
  enterReplay,
  exitReplay,
  formatFeedSourceLabel,
  pauseReplay,
  getFeedStatus,
  playReplay,
  resetFixtureState,
  seekReplayToSeq,
  setClockSpeed,
  stepReplay,
  subscribeLane,
  subscribeOrderflowSummary,
  toggleReplayPlaying,
} from './kd-feed'

const SYMBOL = 'AAPL'

beforeEach(() => {
  resetFixtureState()
  configureDeterministicFixture({ seed: 42, startMs: 0 })
})

afterEach(() => {
  // 每个用例结束都退出回放，避免状态泄漏进下一个用例（resetFixtureState 不清 replay/playing/mode）
  if (getFeedStatus().replay) exitReplay()
  configureDeterministicFixture(null)
  setClockSpeed(1)
})

describe('feed source provenance', () => {
  it('labels quote-only LIVE mode as PARTIAL while fixture lanes stay explicit', () => {
    expect(formatFeedSourceLabel({ mode: 'LIVE', quality: 'LIVE' })).toBe(
      'PARTIAL · QUOTE LIVE / FIXTURE LANES',
    )
    expect(formatFeedSourceLabel({ mode: 'LIVE', quality: 'STALE' })).toBe(
      'PARTIAL · QUOTE STALE / FIXTURE LANES',
    )
  })

  it('labels the default and replay paths as synthetic fixture', () => {
    expect(formatFeedSourceLabel({ mode: 'FIXTURE PLAYBACK', quality: 'FIXTURE' })).toBe('SYNTHETIC FIXTURE')
    expect(formatFeedSourceLabel({ mode: 'REPLAY', quality: 'FIXTURE' })).toBe('REPLAY · SYNTHETIC FIXTURE')
  })
})

describe('enterReplay / exitReplay — StatusBar 语义，无残留', () => {
  it('进入回放前 mode 是 FIXTURE PLAYBACK，replay:false', () => {
    const s = getFeedStatus()
    expect(s.mode).toBe('FIXTURE PLAYBACK')
    expect(s.replay).toBe(false)
  })

  it('enterReplay 后 mode 变 REPLAY，replay:true，默认进入即暂停', () => {
    enterReplay()
    const s = getFeedStatus()
    expect(s.mode).toBe('REPLAY')
    expect(s.replay).toBe(true)
    expect(s.playing).toBe(false)
  })

  it('exitReplay 后完全还原：mode 恢复 FIXTURE PLAYBACK，replay:false，playing:true，无 REPLAY 残留', () => {
    enterReplay()
    stepReplay(3)
    exitReplay()
    const s = getFeedStatus()
    expect(s.mode).toBe('FIXTURE PLAYBACK')
    expect(s.replay).toBe(false)
    expect(s.playing).toBe(true)
  })

  it('enterReplay 是幂等的：重复调用不改变已记录的 modeBeforeReplay', () => {
    enterReplay()
    enterReplay()
    exitReplay()
    expect(getFeedStatus().mode).toBe('FIXTURE PLAYBACK')
  })

  it('非 replay 态调用 exitReplay 是 no-op', () => {
    const before = getFeedStatus()
    exitReplay()
    expect(getFeedStatus()).toEqual(before)
  })
})

describe('playReplay / pauseReplay / toggleReplayPlaying', () => {
  it('非 replay 态下 play/pause/toggle 均为 no-op', () => {
    const before = getFeedStatus()
    playReplay()
    pauseReplay()
    toggleReplayPlaying()
    expect(getFeedStatus()).toEqual(before)
  })

  it('playReplay 把 playing 置 true，pauseReplay 置 false', () => {
    enterReplay()
    expect(getFeedStatus().playing).toBe(false)
    playReplay()
    expect(getFeedStatus().playing).toBe(true)
    pauseReplay()
    expect(getFeedStatus().playing).toBe(false)
  })

  it('toggleReplayPlaying 在 replay 态下正确翻转 playing', () => {
    enterReplay()
    expect(getFeedStatus().playing).toBe(false)
    toggleReplayPlaying()
    expect(getFeedStatus().playing).toBe(true)
    toggleReplayPlaying()
    expect(getFeedStatus().playing).toBe(false)
  })
})

describe('stepReplay — 单步前进', () => {
  it('非 replay 态下是 no-op，不推进 seq', () => {
    const seqBefore = getFeedStatus().seq
    stepReplay(1)
    expect(getFeedStatus().seq).toBe(seqBefore)
  })

  it('replay 态下每次调用推进 1 个 seq（默认参数）', () => {
    enterReplay()
    const seqBefore = getFeedStatus().seq
    stepReplay()
    expect(getFeedStatus().seq).toBe(seqBefore + 1)
    stepReplay()
    expect(getFeedStatus().seq).toBe(seqBefore + 2)
  })

  it('steps<=0 是 no-op', () => {
    enterReplay()
    const seqBefore = getFeedStatus().seq
    stepReplay(0)
    stepReplay(-5)
    expect(getFeedStatus().seq).toBe(seqBefore)
  })

  it('暂停期间仍可单步推进（逐帧检视语义）', () => {
    enterReplay()
    pauseReplay()
    const seqBefore = getFeedStatus().seq
    stepReplay(1)
    expect(getFeedStatus().seq).toBe(seqBefore + 1)
    expect(getFeedStatus().playing).toBe(false) // 单步不隐式恢复播放
  })
})

describe('seekReplayToSeq — 快进到目标 seq', () => {
  it('非 replay 态下是 no-op', () => {
    const seqBefore = getFeedStatus().seq
    seekReplayToSeq(100)
    expect(getFeedStatus().seq).toBe(seqBefore)
  })

  it('快进到未来 seq：seq 精确落在目标值', () => {
    enterReplay()
    seekReplayToSeq(50)
    expect(getFeedStatus().seq).toBe(50)
  })

  it('目标 seq <= 当前 seq 是 no-op（kd-protocol v0 seq 单调递增）', () => {
    enterReplay()
    seekReplayToSeq(20)
    expect(getFeedStatus().seq).toBe(20)
    seekReplayToSeq(20)
    seekReplayToSeq(5)
    expect(getFeedStatus().seq).toBe(20)
  })

  it('非法/非有限 target 是 no-op', () => {
    enterReplay()
    const seqBefore = getFeedStatus().seq
    seekReplayToSeq(Number.NaN)
    seekReplayToSeq(Number.POSITIVE_INFINITY)
    expect(getFeedStatus().seq).toBe(seqBefore)
  })

  it('快进过程中 lane 订阅方逐帧收到 seq 递增的帧（复用同一条 lane 管线，不跳帧）', () => {
    enterReplay()
    const seenSeqs: number[] = []
    const unsub = subscribeLane(SYMBOL, 'tape', (_frame, seq) => {
      seenSeqs.push(seq)
    })
    seekReplayToSeq(10)
    unsub()
    expect(seenSeqs).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
  })
})

describe('确定性复现——同 seed + 同 seq 序列产生完全相同的帧', () => {
  it('两次独立回放（各自 reset + 同 seed）在同一批 seq 上产出逐帧相同的 tape 数据', () => {
    // 第一次播放：种子 42，快进到 seq 30，记录每帧
    resetFixtureState()
    configureDeterministicFixture({ seed: 42, startMs: 0 })
    enterReplay()
    const runA: unknown[] = []
    const unsubA = subscribeLane(SYMBOL, 'tape', (frame) => runA.push(frame))
    seekReplayToSeq(30)
    unsubA()
    exitReplay()

    // 第二次播放：完全重置状态，相同 seed，重放到相同 seq
    resetFixtureState()
    configureDeterministicFixture({ seed: 42, startMs: 0 })
    enterReplay()
    const runB: unknown[] = []
    const unsubB = subscribeLane(SYMBOL, 'tape', (frame) => runB.push(frame))
    seekReplayToSeq(30)
    unsubB()
    exitReplay()

    expect(runA.length).toBe(30)
    expect(runB).toEqual(runA)
  })

  it('OrderflowSummary 聚合在同 seed 重放下同样逐帧一致', () => {
    resetFixtureState()
    configureDeterministicFixture({ seed: 7, startMs: 0 })
    enterReplay()
    const summaryA: unknown[] = []
    const unsubA = subscribeOrderflowSummary(SYMBOL, (s) => summaryA.push(s))
    // OrderflowSummary 需要先有帧数据才会产出非空结果，配合 tape 订阅一起推进
    const unsubTapeA = subscribeLane(SYMBOL, 'tape', () => {})
    seekReplayToSeq(15)
    unsubA()
    unsubTapeA()
    exitReplay()

    resetFixtureState()
    configureDeterministicFixture({ seed: 7, startMs: 0 })
    enterReplay()
    const summaryB: unknown[] = []
    const unsubB = subscribeOrderflowSummary(SYMBOL, (s) => summaryB.push(s))
    const unsubTapeB = subscribeLane(SYMBOL, 'tape', () => {})
    seekReplayToSeq(15)
    unsubB()
    unsubTapeB()
    exitReplay()

    expect(summaryA.length).toBeGreaterThan(0)
    expect(summaryB).toEqual(summaryA)
  })

  it('不同 seed 在相同 seq 窗口上产出不同的帧序列（反证：确定性不是巧合的常量输出）', () => {
    resetFixtureState()
    configureDeterministicFixture({ seed: 1, startMs: 0 })
    enterReplay()
    const runSeed1: unknown[] = []
    const unsub1 = subscribeLane(SYMBOL, 'tape', (frame) => runSeed1.push(frame))
    seekReplayToSeq(20)
    unsub1()
    exitReplay()

    resetFixtureState()
    configureDeterministicFixture({ seed: 999, startMs: 0 })
    enterReplay()
    const runSeed999: unknown[] = []
    const unsub2 = subscribeLane(SYMBOL, 'tape', (frame) => runSeed999.push(frame))
    seekReplayToSeq(20)
    unsub2()
    exitReplay()

    expect(runSeed999).not.toEqual(runSeed1)
  })
})

describe('倍速切换（setClockSpeed）在回放态下同样生效，CLOCK 徽章读同一份 status.clock', () => {
  it('回放态下 setClockSpeed 更新 status.clock，供 SourceStatusBar 展示', () => {
    enterReplay()
    setClockSpeed(5)
    expect(getFeedStatus().clock).toBe(5)
    setClockSpeed(0.5)
    expect(getFeedStatus().clock).toBe(0.5)
  })

  it('setClockSpeed 钳制在 [0.1, 10] 区间', () => {
    setClockSpeed(100)
    expect(getFeedStatus().clock).toBe(10)
    setClockSpeed(0)
    expect(getFeedStatus().clock).toBe(0.1)
  })
})

describe('回归：暂停期间新增/重挂订阅不得偷偷复活底层定时器', () => {
  // 真机实锤（issue #18 手工验证发现）：Terminal 挂载后多个面板（tape/order-book/footprint/
  // liquidity-heatmap/evidence-compact 等）各自 subscribeLane/subscribeFeedStatus，这些订阅函数
  // 签名冻结、无条件调用 ensureLoop()。pauseReplay() 只是清掉当前 timer；若 ensureLoop() 只判断
  // `timer !== null` 就放行重新 setInterval，那么任何一次面板重渲染触发的新订阅（哪怕订阅的是
  // 别的 symbol/lane）都会把已暂停的回放悄悄重新跑起来——外部表现为"点了暂停，SEQ 还在涨"。
  // 这组测试需要真的走 setInterval 路径，因此显式 stub `window`（仓内 vitest environment:'node'
  // 默认没有 window，ensureLoop 的 `typeof window === 'undefined'` 分支会直接短路，测不出这个回归）
  // 并用 vi.useFakeTimers() 控制虚拟时钟前进，不依赖真实 wall-clock 等待。
  let originalWindow: typeof globalThis.window | undefined

  beforeEach(async () => {
    const vitest = await import('vitest')
    vitest.vi.useFakeTimers()
    originalWindow = globalThis.window
    // @ts-expect-error 测试专用最小 stub：ensureLoop 只检查 `typeof window === 'undefined'`
    globalThis.window = {}
  })

  afterEach(async () => {
    const vitest = await import('vitest')
    if (originalWindow === undefined) {
      // @ts-expect-error 还原成"无 window"（真实仓内 vitest node 环境的默认状态）
      delete globalThis.window
    } else {
      globalThis.window = originalWindow
    }
    vitest.vi.useRealTimers()
  })

  it('enterReplay 后暂停：新增一个不相关的 lane 订阅不会重新拉起底层定时器', async () => {
    const { vi } = await import('vitest')
    enterReplay() // 默认进入即暂停
    expect(getFeedStatus().playing).toBe(false)
    const seqAfterEnter = getFeedStatus().seq

    // 模拟面板重渲染产生的一次新订阅——订阅本身不该复活已暂停的定时器
    const unsub = subscribeLane(SYMBOL, 'dom', () => {})
    vi.advanceTimersByTime(5000) // 虚拟推进 5s（若 bug 复现，500ms/tick 下会看到 seq +10）
    unsub()

    expect(getFeedStatus().seq).toBe(seqAfterEnter) // 修复后：暂停期间 seq 纹丝不动
  })

  it('播放中暂停：暂停后新增订阅同样不得复活定时器', async () => {
    const { vi } = await import('vitest')
    enterReplay()
    playReplay()
    vi.advanceTimersByTime(1000) // 播放中先真的跑一会儿，确认定时器确实在工作
    expect(getFeedStatus().seq).toBeGreaterThan(0)

    pauseReplay()
    const seqAtPause = getFeedStatus().seq
    const unsub = subscribeLane(SYMBOL, 'tape', () => {})
    vi.advanceTimersByTime(5000)
    unsub()

    expect(getFeedStatus().seq).toBe(seqAtPause)
  })

  it('非 replay 态（日常 fixture 直播）不受本次修复影响：新增订阅仍正常驱动定时器', async () => {
    const { vi } = await import('vitest')
    expect(getFeedStatus().replay).toBe(false)
    const seqBefore = getFeedStatus().seq
    const unsub = subscribeLane(SYMBOL, 'dom', () => {})
    vi.advanceTimersByTime(2000)
    unsub()
    expect(getFeedStatus().seq).toBeGreaterThan(seqBefore) // 日常直播态：订阅照常驱动 tick
  })
})

describe('回放事件复用同一条 lane 管线——面板零改动', () => {
  it('replay 态下 subscribeLane 收到的帧结构与非 replay 态完全一致（同一批 lane 生成器）', () => {
    resetFixtureState()
    configureDeterministicFixture({ seed: 3, startMs: 0 })
    const frames: unknown[] = []
    const unsub = subscribeLane(SYMBOL, 'dom', (frame) => frames.push(frame))
    enterReplay()
    stepReplay(2)
    unsub()
    exitReplay()
    expect(frames.length).toBe(2)
    for (const f of frames) {
      expect(f).toHaveProperty('askLevels')
      expect(f).toHaveProperty('bidLevels')
      expect(f).toHaveProperty('spread')
      expect(f).toHaveProperty('mid')
    }
  })
})
