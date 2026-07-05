// lib/replay-control.ts 纯函数覆盖（issue #18）：倍速表/格式化/进度换算。
import { describe, expect, it } from 'vitest'
import {
  describeSeek,
  formatReplaySpeed,
  isValidReplaySpeed,
  progressPctToSeq,
  REPLAY_SPEEDS,
  seqToProgressPct,
} from './replay-control'

describe('REPLAY_SPEEDS', () => {
  it('exposes the fixed 0.5x-8x speed ladder in ascending order', () => {
    expect(REPLAY_SPEEDS).toEqual([0.5, 1, 2, 5, 8])
    for (let i = 1; i < REPLAY_SPEEDS.length; i++) {
      expect(REPLAY_SPEEDS[i]).toBeGreaterThan(REPLAY_SPEEDS[i - 1])
    }
  })
})

describe('isValidReplaySpeed', () => {
  it('accepts exactly the defined ladder values', () => {
    for (const s of REPLAY_SPEEDS) expect(isValidReplaySpeed(s)).toBe(true)
  })

  it('rejects values not on the ladder', () => {
    expect(isValidReplaySpeed(3)).toBe(false)
    expect(isValidReplaySpeed(0.1)).toBe(false)
    expect(isValidReplaySpeed(10)).toBe(false)
    expect(isValidReplaySpeed(-1)).toBe(false)
  })
})

describe('formatReplaySpeed', () => {
  it('formats integer speeds without a decimal point', () => {
    expect(formatReplaySpeed(1)).toBe('1x')
    expect(formatReplaySpeed(2)).toBe('2x')
    expect(formatReplaySpeed(5)).toBe('5x')
    expect(formatReplaySpeed(8)).toBe('8x')
  })

  it('formats fractional speeds with one decimal place', () => {
    expect(formatReplaySpeed(0.5)).toBe('0.5x')
  })

  it('rounds to one decimal place for arbitrary input', () => {
    expect(formatReplaySpeed(1.04)).toBe('1x')
    expect(formatReplaySpeed(1.25)).toBe('1.3x')
  })
})

describe('describeSeek', () => {
  it('describes a forward seek with the frame delta and target seq', () => {
    expect(describeSeek(10, 25)).toBe('快进 15 帧 → seq 25')
  })

  it('reports no-op when target is at or before current seq', () => {
    expect(describeSeek(10, 10)).toBe('目标位置早于或等于当前位置，未快进')
    expect(describeSeek(10, 5)).toBe('目标位置早于或等于当前位置，未快进')
  })
})

describe('seqToProgressPct / progressPctToSeq — round trip', () => {
  it('maps start seq to 0% and start+window to 100%', () => {
    expect(seqToProgressPct(100, 100, 500)).toBe(0)
    expect(seqToProgressPct(600, 100, 500)).toBe(100)
    expect(seqToProgressPct(350, 100, 500)).toBe(50)
  })

  it('clamps out-of-range seq to [0,100]', () => {
    expect(seqToProgressPct(50, 100, 500)).toBe(0)
    expect(seqToProgressPct(9999, 100, 500)).toBe(100)
  })

  it('returns 0 when window size is non-positive (avoids divide-by-zero)', () => {
    expect(seqToProgressPct(150, 100, 0)).toBe(0)
    expect(seqToProgressPct(150, 100, -10)).toBe(0)
  })

  it('progressPctToSeq inverts seqToProgressPct at round percentages', () => {
    expect(progressPctToSeq(0, 100, 500)).toBe(100)
    expect(progressPctToSeq(50, 100, 500)).toBe(350)
    expect(progressPctToSeq(100, 100, 500)).toBe(600)
  })

  it('progressPctToSeq clamps pct input to [0,100]', () => {
    expect(progressPctToSeq(-20, 100, 500)).toBe(100)
    expect(progressPctToSeq(150, 100, 500)).toBe(600)
  })
})
