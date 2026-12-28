// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { LABEL_STEP, columnOf, spreadLabels } from './label-spread'

describe('标签摊开（价近的线，标签叠在一起时）', () => {
  it('隔得够开的不动', () => {
    expect(
      spreadLabels([
        { id: 'a', y: 100, column: 'right' },
        { id: 'b', y: 100 + LABEL_STEP, column: 'right' },
      ]).size,
    ).toBe(0)
  })

  it('两条叠着：绕中点往两边摊开，两个标签刚好隔一个间距，上面的往上、下面的往下', () => {
    const shifts = spreadLabels([
      { id: 'tp', y: 100, column: 'right' },
      { id: 'position', y: 104, column: 'right' },
    ])
    const tp = 100 + (shifts.get('tp') ?? 0)
    const position = 104 + (shifts.get('position') ?? 0)
    expect(position - tp).toBe(LABEL_STEP)
    expect(shifts.get('tp')!).toBeLessThan(0)
    expect(shifts.get('position')!).toBeGreaterThan(0)
    // 摊开的中点没变
    expect((tp + position) / 2).toBeCloseTo(102, 0)
  })

  it('一列里连环叠：摊开后碰上邻近的一簇就并成一簇，最后任何两个都不叠', () => {
    const slots = [100, 110, 118, 140, 150].map((y, at) => ({ id: `l${at}`, y, column: 'right' as const }))
    const shifts = spreadLabels(slots)
    const placed = slots.map((slot) => slot.y + (shifts.get(slot.id) ?? 0))
    for (let at = 1; at < placed.length; at += 1) expect(placed[at] - placed[at - 1]).toBeGreaterThanOrEqual(LABEL_STEP)
  })

  it('靠左的与靠右的各管各的：不同一列不算叠', () => {
    expect(
      spreadLabels([
        { id: 'a', y: 100, column: 'left' },
        { id: 'b', y: 101, column: 'right' },
      ]).size,
    ).toBe(0)
  })

  it('药丸一律贴右：括号单的止盈药丸和靠右的持仓条同一列，靠左的持仓条另一列', () => {
    expect(columnOf('buy', 'left')).toBe('right')
    expect(columnOf('sell', 'right')).toBe('right')
    expect(columnOf('position', 'right')).toBe('right')
    expect(columnOf('position', 'left')).toBe('left')
  })
})
