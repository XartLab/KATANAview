import { expect, test, type Page } from '@playwright/test'

/**
 * Shell 几何契约断言（tasks.md:30；权威视口 1440x1000，次要视口 1280x900）。
 *
 * 判据来自 `openspec/changes/tradingview-design-alignment/design.md:26-33` 的
 * 协调带表，以及 `design.md:17` 的「workspace 至少占 1440x1000 画面 86%」。
 * 这里断言的是几何契约本身，不是某次截图的像素：带高漂移、chrome 长胖、
 * 或某个带内控件把带撑高（静默裁切，design.md:157 明令禁止）都会让用例红。
 */

type BandBox = { y: number; h: number }

type BandMetrics = {
  y: number
  h: number
  /** 相对带顶的最深子元素底边；超过带高即为静默竖向裁切。 */
  deepestChildBottom: number
  overflowX: string
}

const BAND_SELECTORS = {
  commandBar: '.command-bar',
  ticker: '.ticker-tape',
  truthRibbon: '.truth-ribbon',
  workspaceTabs: '.workspace-tabs',
  workspace: '.terminal-main',
  statusFooter: '.status-bar',
} as const

type BandName = keyof typeof BAND_SELECTORS

/** design.md:26-33 的带高，两个视口都适用（只有 workspace 高度随视口变化）。 */
const EXPECTED_BANDS: Record<Exclude<BandName, 'workspace'>, BandBox> = {
  commandBar: { y: 0, h: 40 },
  ticker: { y: 40, h: 24 },
  truthRibbon: { y: 64, h: 24 },
  workspaceTabs: { y: 88, h: 28 },
  statusFooter: { y: -1, h: 22 }, // y 由视口高度推出，见下
}

const CHROME_TOP = 116 // 40 + 24 + 24 + 28
const FOOTER_H = 22

async function readBands(page: Page) {
  return page.evaluate((selectors) => {
    const read = (selector: string): BandMetrics => {
      const el = document.querySelector(selector)
      if (!el) throw new Error(`shell band 缺失: ${selector}`)
      const rect = el.getBoundingClientRect()
      // deepestChildBottom 相对带顶；> 带高即为静默竖向裁切
      const deepest = Math.max(
        0,
        ...[...el.querySelectorAll('*')].map((child) => {
          const b = child.getBoundingClientRect()
          return Math.round(b.y + b.height - rect.y)
        }),
      )
      return {
        y: Math.round(rect.y),
        h: Math.round(rect.height),
        deepestChildBottom: deepest,
        overflowX: getComputedStyle(el).overflowX,
      }
    }
    const out: Record<string, BandMetrics> = {}
    for (const [name, selector] of Object.entries(selectors)) out[name] = read(selector)
    return { bands: out, viewportHeight: window.innerHeight }
  }, BAND_SELECTORS)
}

async function openTerminal(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height })
  await page.goto('/')
  await expect(page.locator('.dashboard-grid')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('.truth-ribbon')).toBeVisible()
}

for (const [label, width, height, minCoverage] of [
  ['authority 1440x1000', 1440, 1000, 86],
  ['secondary 1280x900', 1280, 900, 84],
] as const) {
  test(`shell 协调带几何 — ${label}`, async ({ page }) => {
    await openTerminal(page, width, height)
    const { bands, viewportHeight } = await readBands(page)

    for (const name of ['commandBar', 'ticker', 'truthRibbon', 'workspaceTabs'] as const) {
      expect
        .soft(bands[name], `${name} 带高/带位必须符合 design.md:26-33`)
        .toMatchObject(EXPECTED_BANDS[name])
    }

    expect.soft(bands.statusFooter.h, 'footer 必须是 22px').toBe(FOOTER_H)
    expect.soft(bands.statusFooter.y, 'footer 必须贴视口底').toBe(viewportHeight - FOOTER_H)

    expect.soft(bands.workspace.y, 'workspace 顶部 = 40+24+24+28').toBe(CHROME_TOP)
    expect
      .soft(bands.workspace.h, 'workspace 必须吃满 chrome 与 footer 之间')
      .toBe(viewportHeight - CHROME_TOP - FOOTER_H)

    const coverage = ((viewportHeight - CHROME_TOP - FOOTER_H) / viewportHeight) * 100
    expect(coverage, `workspace 覆盖率必须 >= ${minCoverage}% (design.md:17)`).toBeGreaterThanOrEqual(
      minCoverage,
    )
  })

  test(`shell 带内无静默竖向裁切 — ${label}`, async ({ page }) => {
    await openTerminal(page, width, height)
    const { bands } = await readBands(page)

    // design.md:157：文本 chrome 要重排，不许 page overlap 或静默裁切。
    // 带内控件超出带高就是静默裁切——横向溢出必须走显式滚动而不是 hidden。
    for (const name of [
      'commandBar',
      'ticker',
      'truthRibbon',
      'workspaceTabs',
      'statusFooter',
    ] as const) {
      const band = bands[name]
      expect
        .soft(band.deepestChildBottom, `${name} 带内控件超出带高 ${band.h}px，属静默竖向裁切`)
        .toBeLessThanOrEqual(band.h)
      expect
        .soft(band.overflowX, `${name} 横向溢出必须是显式滚动，不能 hidden`)
        .not.toBe('hidden')
    }
  })
}

test('truth ribbon 合并三个行为归属且不丢安全/溯源字段', async ({ page }) => {
  await openTerminal(page, 1440, 1000)

  // design.md:37 — ReplayControlBar / HistoricalReplayBar / MarketCaseRibbon
  // 渲染为一条 ribbon，但不得删除任何字段。
  const ribbon = page.locator('.truth-ribbon')
  await expect(ribbon.locator('.kd-replay-enter')).toHaveCount(1)
  await expect(ribbon.locator('.hr-bar')).toHaveCount(1)
  await expect(ribbon.locator('.kd-case-ribbon')).toHaveCount(1)

  const text = (await ribbon.innerText()).replace(/\s+/g, ' ')
  for (const field of ['CASE', 'SYMBOL', 'VENUE', 'RANGE', 'SOURCE', 'EVIDENCE']) {
    expect(text, `truth ribbon 丢了字段 ${field}`).toContain(field)
  }
})
