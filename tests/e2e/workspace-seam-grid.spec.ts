import { expect, test, type Page } from '@playwright/test'

/**
 * workspace-baseline/v2 seam grid 契约断言（tasks.md:27；DESIGN.md「Workspace visual baseline
 * is versioned」+ openspec design.md:40-43）。
 *
 * 任何人把 dashboard 的 margin/containerPadding 改回 8px gutter、给停靠面板加回自带边框
 * （相邻处变成 2px 双线）、或把纵向节距从 34px 挪走，用例都会红。
 */

type Rect = { x: number; y: number; w: number; h: number }

async function readGrid(page: Page) {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto('/')
  await expect(page.locator('.dashboard-grid')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('.grid-panel').first()).toBeVisible()

  return page.evaluate(() => {
    const grid = document.querySelector('.dashboard-grid')
    if (!grid) throw new Error('dashboard-grid 缺失')
    const gridRect = grid.getBoundingClientRect()
    const panels = [...grid.querySelectorAll<HTMLElement>('.grid-panel')].map((el) => {
      const r = el.getBoundingClientRect()
      return {
        x: Math.round(r.x - gridRect.x),
        y: Math.round(r.y - gridRect.y),
        w: Math.round(r.width),
        h: Math.round(r.height),
      }
    })
    const inner = grid.querySelector<HTMLElement>('.grid-panel .panel')
    const innerStyle = inner ? getComputedStyle(inner) : null
    return {
      gridWidth: Math.round(gridRect.width),
      panels,
      dockedRadius: innerStyle?.borderTopLeftRadius ?? null,
      dockedBorderWidth: innerStyle?.borderTopWidth ?? null,
    }
  })
}

/** 同一维度上相邻边之间的缝隙集合（只看 <= 8px 的近邻，远处的空位不是缝）。 */
function seamGaps(rects: Rect[], axis: 'x' | 'y'): number[] {
  const [pos, size, crossPos, crossSize] =
    axis === 'x' ? (['x', 'w', 'y', 'h'] as const) : (['y', 'h', 'x', 'w'] as const)
  const gaps: number[] = []
  for (const a of rects) {
    for (const b of rects) {
      if (a === b) continue
      const overlaps =
        a[crossPos] < b[crossPos] + b[crossSize] && b[crossPos] < a[crossPos] + a[crossSize]
      if (!overlaps) continue
      const gap = b[pos] - (a[pos] + a[size])
      if (gap >= 0 && gap <= 8) gaps.push(gap)
    }
  }
  return [...new Set(gaps)]
}

test('工作区无外缘 gutter 且格间只有 1px 共用缝', async ({ page }) => {
  const { gridWidth, panels } = await readGrid(page)
  expect(panels.length, '需要至少两个停靠容器才能验证缝').toBeGreaterThan(1)

  // 无外缘 gutter：最左贴 0，最右贴容器右缘（design.md:41）
  expect.soft(Math.min(...panels.map((p) => p.x)), '左缘不得有 gutter').toBe(0)
  expect.soft(Math.min(...panels.map((p) => p.y)), '顶缘不得有 gutter').toBe(0)
  expect
    .soft(Math.max(...panels.map((p) => p.x + p.w)), '右缘必须吃满工作区宽度')
    .toBeGreaterThanOrEqual(gridWidth - 1)

  // 唯一结构缝 = 1px（design.md:59 / DESIGN.md 版本化基线 v2）
  expect.soft(seamGaps(panels, 'x'), '横向相邻只允许 1px 缝').toEqual([1])
  expect.soft(seamGaps(panels, 'y'), '纵向相邻只允许 1px 缝').toEqual([1])

  // 纵向节距 34px = 33px 行体 + 1px 缝：任意面板高度必须落在 34n-1 上
  for (const p of panels) {
    expect.soft((p.h + 1) % 34, `面板高度 ${p.h} 必须是 34n-1（33px 行体 + 1px 缝）`).toBe(0)
  }
})

test('停靠面板半径 0 且不自带边框', async ({ page }) => {
  const { dockedRadius, dockedBorderWidth } = await readGrid(page)
  expect(dockedRadius, '停靠半径必须为 0px（design.md:45）').toBe('0px')
  expect(dockedBorderWidth, '停靠面板不得自带边框，否则相邻处变 2px 双线').toBe('0px')
})
