// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { a11yProblems } from './a11y'
import { FIXED_TIME, SIM1, openPanel, setTime } from './support'

// 指标的 HUD 读数卡（#589）：指标按根给卡，图例层用 DOM 画在主图的角上，读的是图例那一根（最新一根，指针在图上时指针那根）。
// 产品里没有带 HUD 的内置指标（#594 才做），测试经引擎的 setStudies 放一个宿主自己给的测试指标（StudySpec.def），
// 每根一张右上角的卡写收盘价、序号，再放一张左上角的卡看它排在图例下面。断言用户看到的：卡看得见、有大小、在右上角、
// 不压图例，字是那一根的收盘价（按引擎里的 K 线独立算），行情走一根字跟着变，指针移到旧 K 线上字换成那一根的。

type Extra = Pick<Parameters<typeof openPanel>[1], 'settings' | 'layers'>

/** width 是面板宽，视口比它宽 40。 */
async function openChart(page: Page, extra: Extra = {}, width = 860) {
  await page.setViewportSize({ width: width + 40, height: 500 })
  await openPanel(page, { kind: 'chart', symbol: SIM1, width, height: 440, ...extra })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
}

/** 放上测试 HUD 指标（右上角一张「测试」卡、左上角一张「左卡」），再让图例重读一遍（指针进出一次图）。 */
async function addHudStudy(page: Page) {
  await page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    const precision = chart.options().precision ?? 2
    chart.setStudies([
      {
        id: 'hud-test',
        type: 'hud-test',
        def: {
          id: 'hud-test',
          title: 'HUD 测试',
          short: 'HUD',
          overlay: true,
          precision: null,
          inputs: [],
          compute: (bars) => ({
            plots: [],
            bands: [],
            levels: [],
            levelBands: [],
            hud: bars.map((bar, index) => ({
              anchor: 'top-right' as const,
              title: '测试',
              tiles: [
                { label: '收', text: bar.close.toFixed(precision) },
                {
                  label: '涨跌',
                  text: index === 0 ? '' : (bar.close - bars[index - 1].close).toFixed(precision),
                  color: index > 0 && bar.close < bars[index - 1].close ? ('down' as const) : ('up' as const),
                },
                { label: '序号', text: String(index) },
              ],
            })),
          }),
        },
      },
      {
        id: 'hud-left',
        type: 'hud-left',
        def: {
          id: 'hud-left',
          title: 'HUD 左',
          short: 'HUD',
          overlay: true,
          precision: null,
          inputs: [],
          compute: (bars) => ({
            plots: [],
            bands: [],
            levels: [],
            levelBands: [],
            hud: bars.map(() => ({
              anchor: 'top-left' as const,
              title: '左卡',
              tiles: [{ label: '态', text: '上行' }],
            })),
          }),
        },
      },
    ])
  })
}

const card = (page: Page) => page.locator('.kc-hud-stack.is-top-right .kc-hud')
const tile = (page: Page, label: string) =>
  card(page)
    .locator('.k-lcd')
    .filter({ has: page.locator('.t', { hasText: new RegExp(`^${label}$`) }) })

/** 从右数第 back 根：收盘价（按图的精度写成字）、序号，和鼠标要去的位置（十字线层画布左上角 + 柱的 x、收盘价的 y）。 */
const barAt = (page: Page, back: number) =>
  page.evaluate((back) => {
    const chart = window.panelHarness.chart()!
    const bars = chart.mainSeries().bars()
    const index = bars.length - back
    const bar = bars[index]
    const overlay = chart.element.querySelectorAll('canvas')[1].getBoundingClientRect()
    return {
      index,
      close: bar.close.toFixed(chart.options().precision ?? 2),
      x: overlay.left + chart.timeToCoordinate(bar.time)!,
      y: overlay.top + chart.priceToCoordinate(bar.close)!,
    }
  }, back)

/**
 * 图例在指针动、行情动时重读：指针进出一次图，直到右上角的卡出来（指针事件在页面的下一帧才处理，机器忙时一次进出可能没被看到）。
 */
async function refreshLegend(page: Page) {
  await expect(async () => {
    const bar = await barAt(page, 3)
    await page.mouse.move(bar.x, bar.y)
    await page.mouse.move(880, 480)
    await expect(card(page)).toBeVisible({ timeout: 1_000 })
  }).toPass({ timeout: 15_000 })
}

test('chart-hud: 右上角出卡，读最新一根，随行情变；指针在旧 K 线上读那一根', async ({ page }) => {
  // 面板宽 1100：图例一行加右上角的卡在 860 宽时只差 9px（本机字体量的），换一台机器的字体就压上了（#1721，CI 上压了）。
  // 这里测的是「卡在右上角、不压图例」，不是「窄面板里图例和卡怎么让」，所以给够宽。
  await openChart(page, {}, 1100)
  await expect(page.locator('.kc-hud')).toHaveCount(0)
  await addHudStudy(page)
  await refreshLegend(page)

  // 看得见、有大小、贴在主图右上角（价格轴左边，离顶边不远），不压主图例。
  await expect(card(page)).toBeVisible()
  const layout = await page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    const frame = chart.element.getBoundingClientRect()
    const hud = document.querySelector('.kc-hud-stack.is-top-right .kc-hud')!.getBoundingClientRect()
    const legend = document.querySelector('.kc-legend:not(.is-pane) .kc-legend-row')!.getBoundingClientRect()
    const style = getComputedStyle(document.querySelector('.kc-hud-stack.is-top-right .kc-hud .k-lcd .v')!)
    return {
      frame: { left: frame.left, top: frame.top, right: frame.right },
      axis: chart.panes()[0].right,
      hud: { left: hud.left, top: hud.top, right: hud.right, bottom: hud.bottom, width: hud.width, height: hud.height },
      legend: { left: legend.left, top: legend.top, right: legend.right, bottom: legend.bottom },
      opacity: style.opacity,
      visibility: style.visibility,
    }
  })
  expect(layout.hud.width).toBeGreaterThan(40)
  expect(layout.hud.height).toBeGreaterThan(20)
  expect(layout.opacity).toBe('1')
  expect(layout.visibility).toBe('visible')
  expect(layout.hud.right).toBeLessThanOrEqual(layout.frame.right - layout.axis)
  expect(layout.hud.right).toBeGreaterThan(layout.frame.right - layout.axis - 24)
  expect(layout.hud.top - layout.frame.top).toBeLessThan(24)
  const { hud, legend } = layout
  expect(hud.left < legend.right && legend.left < hud.right && hud.top < legend.bottom && legend.top < hud.bottom).toBe(
    false,
  )

  // 字是最新一根的收盘价与序号；卡头、标签读屏读得到（组的名字是卡头）。
  const latest = await barAt(page, 1)
  await expect(tile(page, '收').locator('.v')).toHaveText(latest.close)
  await expect(tile(page, '序号').locator('.v')).toHaveText(String(latest.index))
  await expect(page.getByRole('group', { name: '测试' })).toBeVisible()
  // 涨跌一格按方向着色：颜色是涨跌色 token 的值。
  const change = await tile(page, '涨跌').evaluate((element) => {
    const value = element.querySelector('.v')!
    const root = getComputedStyle(document.documentElement)
    const probe = document.createElement('span')
    document.body.append(probe)
    const resolve = (name: string) => {
      probe.style.color = root.getPropertyValue(name).trim()
      return getComputedStyle(probe).color
    }
    const colors = { up: resolve('--pnl-up'), down: resolve('--pnl-down') }
    probe.remove()
    return { color: getComputedStyle(value).color, ...colors, tone: element.className }
  })
  expect(change.color).toBe(change.tone.includes('tone-down') ? change.down : change.up)

  // 左上角的卡排在图例下面（图例的品种行之下），不跟图例重叠。
  const left = page.locator('.kc-legend:not(.is-pane) > .kc-hud-stack.is-top-left .kc-hud')
  await expect(left).toBeVisible()
  const leftBox = (await left.boundingBox())!
  expect(leftBox.y).toBeGreaterThanOrEqual(legend.bottom)

  // 行情走一根（车道时钟拨 5 分钟，M5 多一根）：卡跟着读新的最新一根。
  await setTime(page, FIXED_TIME + 5 * 60_000)
  await expect.poll(async () => (await barAt(page, 1)).index, { timeout: 15_000 }).toBeGreaterThan(latest.index)
  const next = await barAt(page, 1)
  await expect(tile(page, '序号').locator('.v')).toHaveText(String(next.index), { timeout: 10_000 })
  await expect(tile(page, '收').locator('.v')).toHaveText(next.close)

  // 指针移到旧 K 线上：卡换成那一根的；离开图回到最新一根。
  const old = await barAt(page, 12)
  await page.mouse.move(old.x, old.y)
  await expect(tile(page, '序号').locator('.v')).toHaveText(String(old.index))
  await expect(tile(page, '收').locator('.v')).toHaveText(old.close)
  await page.mouse.move(880, 480)
  await expect(tile(page, '序号').locator('.v')).toHaveText(String(next.index))

  // 拿掉指标，卡也跟着没了。
  await page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    chart.setStudies([])
  })
  await page.mouse.move(old.x, old.y)
  await expect(page.locator('.kc-hud')).toHaveCount(0)
})

test('chart-hud: axe 没有新的违规', async ({ page }) => {
  await openChart(page)
  await addHudStudy(page)
  await refreshLegend(page)
  await expect(card(page)).toBeVisible()
  expect(await a11yProblems(page, 'chart-hud')).toEqual([])
})

/** 页面里一个元素的矩形；不在是 null。 */
const boxOf = (page: Page, selector: string) =>
  page.evaluate((selector) => {
    const box = document.querySelector(selector)?.getBoundingClientRect()
    return box ? { left: box.left, top: box.top, right: box.right, bottom: box.bottom } : null
  }, selector)

type Box = { left: number; top: number; right: number; bottom: number }
const overlaps = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom

test('chart-hud: 右上角有状态牌、绘图提示时，卡排到它们下面，不重叠', async ({ page }) => {
  // 周线上的集群统计从逐笔建不了，角落的状态牌一直写着「先按 K 线算」（chart-cluster-statistics.spec.ts 里同一个场景）。
  await openChart(page, {
    settings: { timeframe: 'W' },
    layers: [{ id: 'cs', ref: 'cluster-statistics', hidden: false }],
  })
  await expect(page.locator('.kc-chart-badges')).toContainText('先按 K 线算')
  await addHudStudy(page)
  await refreshLegend(page)
  await expect(card(page)).toBeVisible()
  const stack = '.kc-hud-stack.is-top-right'
  await expect
    .poll(async () => {
      const [hud, badges] = [await boxOf(page, stack), await boxOf(page, '.kc-chart-badges')]
      return hud !== null && badges !== null && !overlaps(hud, badges) && hud.top >= badges.bottom
    })
    .toBe(true)

  // 拿起水平线（Alt+H）：右上角多一块绘图提示，卡也让开它；提示没了卡回到状态牌下面。
  await page.locator('.kc-chart-plot').focus()
  await page.keyboard.press('Alt+H')
  await expect(page.locator('.kc-chart-armed')).toContainText('水平线')
  await expect
    .poll(async () => {
      const [hud, armed, badges] = [
        await boxOf(page, stack),
        await boxOf(page, '.kc-chart-armed'),
        await boxOf(page, '.kc-chart-badges'),
      ]
      return hud !== null && armed !== null && badges !== null && !overlaps(hud, armed) && !overlaps(hud, badges)
    })
    .toBe(true)
  await page.keyboard.press('Escape')
  await expect(page.locator('.kc-chart-armed')).toHaveCount(0)
  await expect
    .poll(async () => {
      const [hud, badges] = [await boxOf(page, stack), await boxOf(page, '.kc-chart-badges')]
      return hud !== null && badges !== null && !overlaps(hud, badges)
    })
    .toBe(true)
})

test('chart-hud: 状态牌常驻时，主图例那一行让开它，绘图提示排在它下面（#1110）', async ({ page }) => {
  // 面板宽 640：周线上的集群统计让状态牌一直写着「先按 K 线算」（约 300px 宽，离右边 72px），主图例那一行（品种、开高低收、量）
  // 不让的话会伸到它下面；拿起绘图工具的提示原来也贴顶，正好压在状态牌上。
  await openChart(
    page,
    {
      settings: { timeframe: 'W', showVolume: true },
      layers: [{ id: 'cs', ref: 'cluster-statistics', hidden: false }],
    },
    640,
  )
  await expect(page.locator('.kc-chart-badges')).toContainText('先按 K 线算')
  const legendRows = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('.kc-legend:not(.is-pane) .kc-legend-row')].map((row) => {
        const box = row.getBoundingClientRect()
        return { left: box.left, top: box.top, right: box.right, bottom: box.bottom }
      }),
    )
  await expect
    .poll(async () => {
      const [rows, badges] = [await legendRows(), await boxOf(page, '.kc-chart-badges')]
      return badges !== null && rows.length > 0 && rows.every((row) => !overlaps(row, badges))
    })
    .toBe(true)

  // Alt+H 拿起水平线：提示在状态牌下面，不相交，整句看得见（没被截、没被盖）。
  await page.locator('.kc-chart-plot').focus()
  await page.keyboard.press('Alt+H')
  const armed = page.locator('.kc-chart-armed')
  await expect(armed).toContainText('水平线')
  await expect
    .poll(async () => {
      const [hint, badges] = [await boxOf(page, '.kc-chart-armed'), await boxOf(page, '.kc-chart-badges')]
      return hint !== null && badges !== null && !overlaps(hint, badges) && hint.top >= badges.bottom
    })
    .toBe(true)
  // 提示的字在页面最上层：取提示中间那一点，最上面的元素就是提示本身（没有别的牌子盖在上面）。
  await expect
    .poll(() =>
      armed.evaluate((element) => {
        const box = element.getBoundingClientRect()
        return element.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2))
      }),
    )
    .toBe(true)
  await page.keyboard.press('Escape')
  await expect(armed).toHaveCount(0)
})
