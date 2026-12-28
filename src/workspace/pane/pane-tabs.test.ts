// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  fitPaneTabs,
  headFitsOneRow,
  paneTabGap,
  tabDropIndex,
  tabIndexAfterMove,
  tabInsertGap,
  tabKeyAction,
} from './pane-tabs'

describe('格子 Tab 条的键盘操作（WAI-ARIA APG Tabs）', () => {
  it('左右箭头循环切换，Home / End 到头尾', () => {
    expect(tabKeyAction('ArrowRight', 0, 3)).toEqual({ type: 'select', index: 1 })
    expect(tabKeyAction('ArrowRight', 2, 3)).toEqual({ type: 'select', index: 0 })
    expect(tabKeyAction('ArrowLeft', 0, 3)).toEqual({ type: 'select', index: 2 })
    expect(tabKeyAction('Home', 2, 3)).toEqual({ type: 'select', index: 0 })
    expect(tabKeyAction('End', 0, 3)).toEqual({ type: 'select', index: 2 })
  })

  it('Delete 关掉当前标签；别的键不管', () => {
    expect(tabKeyAction('Delete', 1, 3)).toEqual({ type: 'close', index: 1 })
    expect(tabKeyAction('Enter', 1, 3)).toBeNull()
    expect(tabKeyAction('a', 1, 3)).toBeNull()
  })
})

describe('拖标签的落点（#1928）', () => {
  it('越过标签中线才算过了它：缝按指针在各中线的哪一边定', () => {
    const mids = [50, 150, 250]
    expect(tabInsertGap(mids, 10)).toBe(0)
    expect(tabInsertGap(mids, 50)).toBe(0)
    expect(tabInsertGap(mids, 51)).toBe(1)
    expect(tabInsertGap(mids, 200)).toBe(2)
    expect(tabInsertGap(mids, 999)).toBe(3)
  })
  it('同一条里自己先被拿走：缝在它后面的，放进去以后少数一个', () => {
    expect(tabIndexAfterMove(0, 3)).toBe(2)
    expect(tabIndexAfterMove(2, 0)).toBe(0)
    expect(tabIndexAfterMove(1, 1)).toBe(1)
    expect(tabIndexAfterMove(1, 2)).toBe(1)
  })
})

describe('fitPaneTabs：页签一行放不下时留哪些（#2357）', () => {
  // 四个页签各 60 宽，「…」32 宽。
  const widths = [60, 60, 60, 60]
  it('放得下就全留', () => {
    expect(fitPaneTabs(widths, 0, 240, 32)).toEqual([0, 1, 2, 3])
  })
  it('放不下：留前面的，给「…」让出位置', () => {
    expect(fitPaneTabs(widths, 0, 230, 32)).toEqual([0, 1, 2])
    expect(fitPaneTabs(widths, 0, 200, 32)).toEqual([0, 1])
    expect(fitPaneTabs(widths, 1, 130, 32)).toEqual([1])
  })
  it('当前页签在被收起的一段里：它换掉最后一个可见的，始终可见', () => {
    expect(fitPaneTabs(widths, 3, 230, 32)).toEqual([0, 1, 3])
    expect(fitPaneTabs(widths, 3, 200, 32)).toEqual([0, 3])
    expect(fitPaneTabs(widths, 3, 130, 32)).toEqual([3])
  })
  it('再窄也至少留当前这一个', () => {
    expect(fitPaneTabs(widths, 2, 40, 32)).toEqual([2])
    expect(fitPaneTabs(widths, 0, 10, 32)).toEqual([0])
  })
})

describe('paneTabGap：条上的缝换算成格子里的缝', () => {
  it('缝在某个可见页签前，就是它前面；末尾缝接在最后一个可见页签后面', () => {
    expect(paneTabGap([0, 1, 3], 0)).toBe(0)
    expect(paneTabGap([0, 1, 3], 2)).toBe(3)
    expect(paneTabGap([0, 1, 3], 3)).toBe(4)
    expect(paneTabGap([], 0)).toBe(0)
  })
})

describe('headFitsOneRow：页签加工具放不放得下一行（#2357）', () => {
  it('放得下同一行，放不下才两行；差一个缝（12）都算放不下', () => {
    expect(headFitsOneRow(200, 300, 600)).toBe(true)
    expect(headFitsOneRow(200, 300, 512)).toBe(true)
    expect(headFitsOneRow(200, 300, 511)).toBe(false)
  })
  it('没有工具永远一行', () => {
    expect(headFitsOneRow(900, 0, 100)).toBe(true)
  })
})

// #2365 审查：条上只画了一部分页签时，原位松手不能改次序（紧邻源页签的两条缝都是原位）。
describe('tabDropIndex：拖页签落在条上，松手后排第几', () => {
  it.each`
    shown           | from | samePane | gap  | index
    ${[0, 1, 2, 3]} | ${0} | ${true}  | ${0} | ${0}
    ${[0, 1, 2, 3]} | ${0} | ${true}  | ${1} | ${0}
    ${[0, 1, 2, 3]} | ${0} | ${true}  | ${2} | ${1}
    ${[0, 3]}       | ${0} | ${true}  | ${0} | ${0}
    ${[0, 3]}       | ${0} | ${true}  | ${1} | ${0}
    ${[0, 3]}       | ${0} | ${true}  | ${2} | ${3}
    ${[0, 3]}       | ${3} | ${true}  | ${0} | ${0}
    ${[0, 3]}       | ${3} | ${true}  | ${1} | ${3}
    ${[0, 3]}       | ${3} | ${true}  | ${2} | ${3}
    ${[0, 1, 3]}    | ${1} | ${true}  | ${1} | ${1}
    ${[0, 1, 3]}    | ${1} | ${true}  | ${2} | ${1}
    ${[0, 1, 3]}    | ${1} | ${true}  | ${3} | ${3}
    ${[0, 3]}       | ${0} | ${false} | ${1} | ${3}
    ${[0, 3]}       | ${0} | ${false} | ${2} | ${4}
  `('条上 $shown，拖第 $from 个（同格 $samePane）到缝 $gap → $index', ({ shown, from, samePane, gap, index }) => {
    expect(tabDropIndex(shown, gap, from, samePane)).toBe(index)
  })
})
