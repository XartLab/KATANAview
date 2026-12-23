// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../i18n/i18n'
import {
  emptyWorkspaceState,
  MAX_PANES,
  movePanel,
  serializeWorkspaceState,
  WORKSPACE_STORAGE_KEY,
  type StoragePort,
} from './model'
import { dropZoneAt, DROP_ZONES, zoneFits, type DropZone } from './pane/pane-drop'
import { createMarketHomeTree, splitCells, splitLeaves, splitRects } from './pane/split-tree'
import { createConsoleController } from './store'

// 拖面板重排布局（#1840）：movePanel 五个区 × （同格 / 别格 / 原格只剩它）的树变换，和放不下时拒绝；落点几何。

beforeAll(() => activateLocale('zh-CN'))

const memory = (): StoragePort => {
  const data = new Map<string, string>([[WORKSPACE_STORAGE_KEY, serializeWorkspaceState(emptyWorkspaceState())]])
  return { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) }
}

/** 两格起步：p1 放图表 chart，p2 放自选 watch 和日志 log 两个标签。 */
function setup() {
  const controller = createConsoleController(memory())
  const workspaceId = controller.store.state.workspace.activeWorkspaceId
  const chart = controller.addWidget(workspaceId, 'p1', 'chart')!
  const watch = controller.addWidget(workspaceId, 'p2', 'watchlist')!
  const log = controller.addWidget(workspaceId, 'p2', 'journal')!
  const layout = () => controller.activeWorkspace().layout
  /** 每格占的矩形（单位正方形），键是格子里的面板 id 用加号连起来。 */
  const cells = () => {
    const l = layout()
    const rects = splitCells(l.tree)
    return Object.fromEntries(
      splitLeaves(l.tree).map((id, index) => [
        l.panes
          .find((pane) => pane.id === id)!
          .widgets.map((widget) => widget.id)
          .join('+'),
        rects[index],
      ]),
    )
  }
  const widgetsOf = (paneId: string) =>
    layout()
      .panes.find((pane) => pane.id === paneId)
      ?.widgets.map((w) => w.id)
  return { controller, workspaceId, chart, watch, log, layout, cells, widgetsOf }
}

describe('movePanel：别的格子', () => {
  const half = { left: [0, 0, 0.5, 1], right: [0.5, 0, 0.5, 1], top: [0, 0, 1, 0.5], bottom: [0, 0.5, 1, 0.5] } as const
  const rest = { left: [0.5, 0, 0.5, 1], right: [0, 0, 0.5, 1], top: [0, 0.5, 1, 0.5], bottom: [0, 0, 1, 0.5] } as const
  const box = (r: { x: number; y: number; width: number; height: number }) => [r.x, r.y, r.width, r.height]

  for (const zone of ['left', 'right', 'top', 'bottom'] as const) {
    it(`${zone}：图表单独占着 p1，拖到 p2 的${zone}边，p2 一分为二各 50%，p1 收掉`, () => {
      const { controller, chart, watch, log, layout, cells } = setup()
      expect(controller.movePanel(chart, 'p2', zone)).toEqual({ ok: true })
      expect(layout().panes).toHaveLength(2)
      expect(layout().panes.some((pane) => pane.id === 'p1')).toBe(false)
      const rects = cells()
      expect(box(rects[chart])).toEqual(half[zone])
      expect(box(rects[`${watch}+${log}`])).toEqual(rest[zone])
      // 焦点跟着移动的面板走
      expect(layout().panes.find((pane) => pane.id === layout().focusedPaneId)?.widgets[0].id).toBe(chart)
    })
  }

  it('center：并进 p2 的标签末尾并选中，p1 空了从树里删掉、p2 占满', () => {
    const { controller, chart, watch, log, layout, widgetsOf } = setup()
    expect(controller.movePanel(chart, 'p2', 'center')).toEqual({ ok: true })
    expect(widgetsOf('p2')).toEqual([watch, log, chart])
    expect(layout().panes.find((pane) => pane.id === 'p2')?.activeWidgetIndex).toBe(2)
    expect(layout().panes).toHaveLength(1)
    expect(layout().tree).toMatchObject({ kind: 'pane', instanceId: 'p2' })
  })

  it('原格子还剩别的标签：拖走一个，原格子留着；原格子只剩一个再拖走就收掉', () => {
    const { controller, watch, log, chart, layout, widgetsOf } = setup()
    expect(controller.movePanel(log, 'p1', 'center')).toEqual({ ok: true })
    expect(widgetsOf('p1')).toEqual([chart, log])
    expect(widgetsOf('p2')).toEqual([watch])
    expect(layout().panes).toHaveLength(2)
    expect(controller.movePanel(watch, 'p1', 'right')).toEqual({ ok: true })
    expect(layout().panes).toHaveLength(2)
    expect(layout().panes.some((pane) => pane.id === 'p2')).toBe(false)
  })
})

describe('movePanel：同一个格子', () => {
  it('格子里有几个标签：拖一个到自己格子的边上，把它切成新格子，原格子留着', () => {
    const { controller, watch, log, layout, cells } = setup()
    expect(controller.movePanel(log, 'p2', 'bottom')).toEqual({ ok: true })
    expect(layout().panes).toHaveLength(3)
    const rects = cells()
    expect(rects[log]).toMatchObject({ x: 0.5, y: 0.5, width: 0.5, height: 0.5 })
    expect(rects[watch]).toMatchObject({ x: 0.5, y: 0, width: 0.5, height: 0.5 })
  })

  it('拖到自己格子的中间 = 拖回原地，不动', () => {
    const { controller, log } = setup()
    const before = controller.store.state.workspace
    expect(controller.movePanel(log, 'p2', 'center')).toMatchObject({ ok: false })
    expect(controller.store.state.workspace).toBe(before)
  })

  it('格子里只有它自己：拖到自己的任何一边或中间都不动', () => {
    const { controller, chart } = setup()
    const before = controller.store.state.workspace
    for (const zone of DROP_ZONES) expect(controller.movePanel(chart, 'p1', zone)).toMatchObject({ ok: false })
    expect(controller.store.state.workspace).toBe(before)
  })

  it('并成标签时给了位置：同格里调标签次序', () => {
    const { controller, watch, log, widgetsOf } = setup()
    expect(controller.movePanel(log, 'p2', 'center', { index: 0 })).toEqual({ ok: true })
    expect(widgetsOf('p2')).toEqual([log, watch])
  })
})

describe('movePanel：放不下与不认识的', () => {
  const sizeOf = (width: number, height: number) => ({ size: { width, height } })

  it('目标格子切开后某一半小于最小宽 / 高就拒绝；中间不受限', () => {
    const { controller, chart } = setup()
    const before = controller.store.state.workspace
    expect(controller.movePanel(chart, 'p2', 'left', sizeOf(480, 900))).toMatchObject({ ok: false })
    expect(controller.movePanel(chart, 'p2', 'top', sizeOf(900, 320))).toMatchObject({ ok: false })
    expect(controller.store.state.workspace).toBe(before)
    expect(controller.movePanel(chart, 'p2', 'center', sizeOf(10, 10))).toEqual({ ok: true })
  })

  it('刚好放得下就放：宽 481（两半各 240，中间 1 的线）、高 321（两半各 160）', () => {
    expect(zoneFits('right', { width: 481, height: 0 })).toBe(true)
    expect(zoneFits('right', { width: 480, height: 9999 })).toBe(false)
    expect(zoneFits('bottom', { width: 0, height: 321 })).toBe(true)
    expect(zoneFits('bottom', { width: 9999, height: 320 })).toBe(false)
  })

  it('面板不存在、格子不存在、区不认识都原样返回', () => {
    const { controller, chart } = setup()
    const state = controller.store.state.workspace
    expect(movePanel(state, 'nope', 'p2', 'left', 'p-new')).toBe(state)
    expect(movePanel(state, chart, 'nope', 'left', 'p-new')).toBe(state)
    expect(movePanel(state, chart, 'p2', 'middle' as DropZone, 'p-new')).toBe(state)
    expect(controller.movePanel('nope', 'p2', 'left')).toMatchObject({ ok: false })
  })

  it('窗格满了不再切新格子，但并成标签照样行', () => {
    const { controller, workspaceId, chart, layout } = setup()
    // 把 p2 一路切到满格（MAX_PANES）
    for (let index = 0; layout().panes.length < MAX_PANES; index += 1) {
      const id = controller.addWidget(workspaceId, 'p2', 'journal')!
      expect(controller.movePanel(id, 'p2', index % 2 ? 'top' : 'right')).toEqual({ ok: true })
    }
    expect(layout().panes).toHaveLength(MAX_PANES)
    const target = layout().panes[1].id
    const extra = controller.addWidget(workspaceId, target, 'journal')!
    expect(controller.movePanel(extra, target, 'left')).toMatchObject({ ok: false })
    expect(controller.movePanel(chart, target, 'center')).toEqual({ ok: true })
    // 单独占一格的面板挪到别格的边上：原格收掉、总数不变，不算多一格
    const lone = layout().panes.find((pane) => pane.widgets.length === 1 && pane.id !== target)!
    expect(controller.movePanel(lone.widgets[0].id, target, 'right')).toEqual({ ok: true })
  })
})

describe('落点区几何', () => {
  it('离边 ≤25% 的是那一边，其余是中间；恰好 25% 算边区', () => {
    expect(dropZoneAt(10, 200, 400, 400)).toBe('left')
    expect(dropZoneAt(100, 200, 400, 400)).toBe('left')
    expect(dropZoneAt(101, 200, 400, 400)).toBe('center')
    expect(dropZoneAt(390, 200, 400, 400)).toBe('right')
    expect(dropZoneAt(200, 20, 400, 400)).toBe('top')
    expect(dropZoneAt(200, 390, 400, 400)).toBe('bottom')
    expect(dropZoneAt(200, 200, 400, 400)).toBe('center')
  })

  it('四角取离得更近的那条边', () => {
    expect(dropZoneAt(10, 50, 400, 400)).toBe('left')
    expect(dropZoneAt(50, 10, 400, 400)).toBe('top')
    expect(dropZoneAt(390, 350, 400, 400)).toBe('right')
  })

  it('摊进挤得放不下的矩形时像画布一样夹在最小宽度之间，预览才和落位一致', () => {
    const tree = createMarketHomeTree(['chart', 'watch', 'details', 'tabs'])
    // 行：500 - 8 = 492，0.62 会让右列只剩 187，低于最小宽 240，夹成 252 | 240
    const rects = splitRects(tree, { x: 0, y: 0, width: 500, height: 800 }, 8)
    expect(rects.get('chart')?.width).toBe(252)
    expect(rects.get('watch')).toMatchObject({ x: 260, width: 240 })
  })

  it('分格树摊进像素矩形：孩子之间隔 8px 的缝，余下的按比例分', () => {
    const tree = createMarketHomeTree(['chart', 'watch', 'details', 'tabs'])
    const rects = splitRects(tree, { x: 10, y: 20, width: 1008, height: 508 }, 8)
    // 行：1000 × 0.62 = 620 给图表，缝 8，右列 380；右列：自选 500 × 0.26 = 130 低于最小高 160，夹成 160，缝 8，余 340；
    // 详情与下方页签再分剩下的 332（340 − 缝 8）：0.514 × 332 = 170.648，余 161.352
    expect(rects.get('chart')).toEqual({ x: 10, y: 20, width: 620, height: 508 })
    expect(rects.get('watch')).toEqual({ x: 638, y: 20, width: 380, height: 160 })
    expect(rects.get('details')).toEqual({ x: 638, y: 188, width: 380, height: 170.648 })
    expect(rects.get('tabs')).toEqual({ x: 638, y: 366.648, width: 380, height: 161.352 })
  })
})
