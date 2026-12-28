// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { indexAtOrBefore, readoutStart, readoutStep } from './readout-mode'

// 读数模式（#474）的步进：落在哪一根、到可见范围边缘时图怎么挪。可见范围 [10.4, 29.6] = 第 11 到第 29 根可见。
const visible = { from: 10.4, to: 29.6 }

describe('readoutStart', () => {
  it('最新一根可见时落在最新一根', () => {
    expect(readoutStart(30, { from: 10, to: 32 })).toBe(29)
  })
  it('图滚到了历史上，落在可见的最后一根', () => {
    expect(readoutStart(100, { from: 10, to: 40.5 })).toBe(40)
  })
  it('不知道范围时落在最新一根', () => {
    expect(readoutStart(30, null)).toBe(29)
  })
})

describe('readoutStep', () => {
  it('左右各一根，在可见范围里图不动', () => {
    expect(readoutStep(100, 20, visible, 'prev')).toEqual({ index: 19, scroll: null, blocked: false })
    expect(readoutStep(100, 20, visible, 'next')).toEqual({ index: 21, scroll: null, blocked: false })
  })
  it('走出左边缘时图往左挪刚好够露出来', () => {
    const step = readoutStep(100, 11, visible, 'prev')
    expect(step.index).toBe(10)
    expect(step.scroll?.from).toBeCloseTo(9.4)
    expect(step.scroll?.to).toBeCloseTo(28.6)
  })
  it('走出右边缘时图往右挪', () => {
    const step = readoutStep(100, 29, visible, 'next')
    expect(step.index).toBe(30)
    expect(step.scroll?.from).toBeCloseTo(11.4)
  })
  it('Home 是第一根可见，End 是最新一根（要把图挪过去）', () => {
    expect(readoutStep(100, 20, visible, 'first')).toMatchObject({ index: 11, scroll: null })
    const end = readoutStep(100, 20, visible, 'last')
    expect(end.index).toBe(99)
    expect(end.scroll?.to).toBeCloseTo(29.6 + 70)
  })
  it('PageUp / PageDown 一次 10 根', () => {
    expect(readoutStep(100, 25, visible, 'back10').index).toBe(15)
    expect(readoutStep(100, 25, visible, 'forward10').index).toBe(35)
  })
  it('头、尾挪不动：停在原地并标 blocked', () => {
    expect(readoutStep(100, 0, null, 'prev')).toEqual({ index: 0, scroll: null, blocked: true })
    expect(readoutStep(100, 99, null, 'next')).toEqual({ index: 99, scroll: null, blocked: true })
    expect(readoutStep(100, 4, null, 'back10').index).toBe(0)
  })
})

describe('indexAtOrBefore', () => {
  const times = [100, 200, 300, 400]
  it('取开盘时间不晚于它的最后一根', () => {
    expect(indexAtOrBefore(times, 300)).toBe(2)
    expect(indexAtOrBefore(times, 350)).toBe(2)
    expect(indexAtOrBefore(times, 999)).toBe(3)
  })
  it('比第一根还早时是第一根', () => {
    expect(indexAtOrBefore(times, 1)).toBe(0)
  })
})
