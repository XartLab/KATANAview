// SPDX-License-Identifier: AGPL-3.0-only

// 价近的几条线，标签（药丸、标签条）会叠在一起。线仍画在准确的价上，只把同一列（靠左或靠右）里叠着的标签沿竖直方向摊开：
// 叠着的几个按价的先后排成一列、以它们原来位置的中点为中心，相邻两个隔一个标签那么高；摊开后又碰上邻近的一簇就并成一簇。

/** 一个标签占的竖直间距（CSS 像素）：药丸高 20，再留 2。 */
export const LABEL_STEP = 22

export type LabelSlot = { id: string; y: number; column: 'left' | 'right'; above?: number; below?: number }

/** 标签靠哪一列：药丸一律贴右（tagAlign 只管标签条），所以挂单、括号单的药丸和靠右的持仓条在同一列里叠。 */
export function columnOf(tone: string, align: 'left' | 'right'): 'left' | 'right' {
  return tone === 'position' ? align : 'right'
}

/** 每条线的标签要往下挪多少像素（负数往上，整数）；不用挪的不在结果里。 */
export function spreadLabels(slots: readonly LabelSlot[], step = LABEL_STEP, height = Infinity): Map<string, number> {
  const shifts = new Map<string, number>()
  for (const column of ['left', 'right'] as const) {
    const ordered = slots.filter((slot) => slot.column === column).sort((a, b) => a.y - b.y)
    // 先扣掉把手需要的高度，在剩余空间里按等高标签摊开。屏幕很矮时先保证主体不重叠。
    const extras = ordered.reduce((sum, slot) => sum + (slot.above ?? 0) + (slot.below ?? 0), 0)
    const room = Math.max(0, height - ordered.length * step)
    const scale = extras > room ? room / extras : 1
    let reserved = 0
    const mine = ordered.map((slot) => {
      reserved += (slot.above ?? 0) * scale
      const y = slot.y - reserved
      reserved += (slot.below ?? 0) * scale
      return { ...slot, y }
    })
    type Group = { members: LabelSlot[]; start: number }
    const startOf = (members: readonly LabelSlot[]) =>
      members.reduce((total, member) => total + member.y, 0) / members.length - ((members.length - 1) * step) / 2
    const groups: Group[] = mine.map((slot) => ({ members: [slot], start: slot.y }))
    for (let index = 1; index < groups.length;) {
      const before = groups[index - 1]
      if (groups[index].start < before.start + before.members.length * step) {
        const members = [...before.members, ...groups[index].members]
        groups.splice(index - 1, 2, { members, start: startOf(members) })
        index = Math.max(1, index - 1)
      } else index += 1
    }
    // 整簇撞到主图上下边界时往里挪。为同列其余标签预留空间，避免挪完又盖住它们。
    let index = 0
    for (const group of groups) {
      const first = (index + 0.5) * step
      const last = height - reserved - (mine.length - index - 0.5) * step
      const start =
        Number.isFinite(height) && last >= first ? Math.max(first, Math.min(last, group.start)) : group.start
      group.members.forEach((member, at) => {
        const shift = Math.round(start + at * step - member.y)
        if (shift !== 0) shifts.set(member.id, shift)
      })
      index += group.members.length
    }
  }
  return shifts
}
