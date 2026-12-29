// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { headFitsOneRow } from '../../workspace/pane/pane-tabs'
import {
  heightWithoutToolRow,
  isCompactToolbar,
  isSmallChart,
  SMALL_CHART_HEIGHT,
  SMALL_CHART_WIDTH,
} from './use-small-chart'

describe('isSmallChart：图表那一格小了才收起边栏', () => {
  it('矮于门槛或窄于门槛都算小，刚好等于门槛不算', () => {
    expect(isSmallChart(900, SMALL_CHART_HEIGHT - 1)).toBe(true)
    expect(isSmallChart(SMALL_CHART_WIDTH - 1, 900)).toBe(true)
    expect(isSmallChart(SMALL_CHART_WIDTH, SMALL_CHART_HEIGHT)).toBe(false)
    expect(isSmallChart(1200, 800)).toBe(false)
  })
  it('还没量到尺寸时不算小', () => {
    expect(isSmallChart(0, 0)).toBe(false)
    expect(isSmallChart(0, 100)).toBe(false)
  })
})

describe('标题栏工具什么时候全收', () => {
  it('比收边栏更严：默认布局里的图（约 670×275）收边栏但工具照常显示', () => {
    expect(isSmallChart(672, 243)).toBe(true)
    expect(isCompactToolbar(672, 243)).toBe(false)
  })
  it('窄到 480 以下或矮到 200 以下才全收；还没量到尺寸不算', () => {
    expect(isCompactToolbar(479, 600)).toBe(true)
    expect(isCompactToolbar(900, 199)).toBe(true)
    expect(isCompactToolbar(480, 200)).toBe(false)
    expect(isCompactToolbar(0, 0)).toBe(false)
  })
})

// #2357 决定 2：格子高度卡在门槛上时，工具落到第二行占掉 32px，不能反过来让工具收起、又回到一行、再展开。
describe('临界高度下换行与收工具不来回跳', () => {
  it('单行时图高 220，第二行出现后剩 188：连续几轮判定不变', () => {
    let stacked = false
    const element = {
      closest: () => ({ querySelector: () => (stacked ? { offsetHeight: 32 } : null) }),
    } as unknown as Element
    const rounds = Array.from({ length: 6 }, () => {
      const height = stacked ? 188 : 220
      const compact = isCompactToolbar(700, heightWithoutToolRow(element, height))
      stacked = !headFitsOneRow(220, compact ? 240 : 600, 650)
      return stacked
    })
    expect(rounds).toEqual([true, true, true, true, true, true])
  })
})
