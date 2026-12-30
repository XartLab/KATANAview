// SPDX-License-Identifier: AGPL-3.0-only
import type { Locator, Page } from '@playwright/test'
import { chartBar, expect, setTime, test } from './journeys/app'
import { openApp } from './enter-app'

// 多股对比（复盘吧 Z97，#3005）：从自选多选 4 只一键排出一页，每只一对日 K + 分时（8 张图）；悬停一只的日 K，别的股票的日 K 十字线落在同一天；
// 点一只日 K 的一根，4 张分时都换到那天；顶上的条一处切「周」，4 张日 K 都换成周线、分时不动。
// 断言的都是用户看到的：图的读屏名与摘要、画布上十字线竖线的位置、多股对比条与分时底栏上写的日子。

/** 2026-10-22（周四）收盘后，北京时间 15:30：模拟 A 股这天的分时走完了。 */
const AFTER_CLOSE = Date.parse('2026-10-22T15:30:00+08:00')
/** 默认自选里的模拟 A 股：沪主板、深主板、创业板、深主板风险警示（ST）。 */
const STOCKS = ['605990', '004998', '309790', '004997']

/**
 * 十字线的竖线在图上哪儿（相对绘图宽，0–1）：读图表上层画布（十字线画在那一层），找不透明像素最多的那一列，占不到一成高说明没画十字线，是 null。
 */
const crosshairX = (panel: Locator) =>
  panel.evaluate((element) => {
    const canvas = element.querySelectorAll<HTMLCanvasElement>('.kv-chart > canvas')[1]
    if (!canvas || canvas.width === 0) return null
    const { width, height } = canvas
    const data = canvas.getContext('2d')!.getImageData(0, 0, width, height).data
    let best = -1
    let most = 0
    for (let x = 0; x < width; x++) {
      let count = 0
      for (let y = 0; y < height; y++) if (data[(y * width + x) * 4 + 3] > 0) count++
      if (count > most) {
        most = count
        best = x
      }
    }
    return most > height * 0.1 ? best / width : null
  })
const charts = (page: Page) => page.locator('.kc-panel', { has: page.locator('.kc-chart-plot') })
/** 一只股票的日 K / 分时：多股对比按阅读顺序排，每只先日 K 后分时。 */
const pair = (page: Page, index: number): [Locator, Locator] => [
  charts(page).nth(index * 2),
  charts(page).nth(index * 2 + 1),
]

test('多股对比：自选多选 4 只一键排出 8 张图，十字线跨品种同一天，点日 K 换所有分时的日子', async ({
  page,
  lane,
}, testInfo) => {
  // 每步做完截一张（只留在本次的输出目录里，不比基线）：贴 PR 的「操作后截图」从这里拿。
  const shot = (name: string) => page.screenshot({ path: testInfo.outputPath(`${name}.png`) })
  test.setTimeout(180_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  const watchlist = page.getByRole('region', { name: /^自选/ })
  const rows = watchlist.getByRole('row')
  let shown: string[] = []

  await test.step('1. 连上模拟行情，自选里多选 4 只 A 股，右键「多股对比 4 只」', async () => {
    await setTime(page, lane, AFTER_CLOSE)
    await openApp(page)
    await page.getByRole('button', { name: '连接模拟行情' }).click()
    await expect(chartBar(page).getByRole('button', { name: /^品种：/ })).toBeVisible({ timeout: 20_000 })
    for (const code of STOCKS) await expect(rows.filter({ hasText: code })).toBeVisible()
    // 排的先后是自选里显示的先后（多选的几行按表里的次序），不是点的先后。
    shown = (await rows.allTextContents()).flatMap((text) => STOCKS.filter((code) => text.includes(code)))
    expect([...shown].sort()).toEqual([...STOCKS].sort())
    await rows.filter({ hasText: STOCKS[0] }).click()
    for (const code of STOCKS.slice(1)) await rows.filter({ hasText: code }).click({ modifiers: ['ControlOrMeta'] })
    await rows.filter({ hasText: STOCKS[3] }).click({ button: 'right' })
    await shot('01-menu')
    await page.getByRole('menuitem', { name: '多股对比 4 只' }).click()
  })

  await test.step('2. 新开一页：8 张图，每只一对日 K + 分时，顶上一条多股对比条', async () => {
    const tab = page.getByRole('navigation', { name: '工作区' }).getByRole('link', { name: /^多股对比 · 4 只/ })
    await expect(tab).toHaveAttribute('aria-current', 'page')
    await expect(charts(page)).toHaveCount(8)
    const bar = page.getByRole('region', { name: '多股对比' })
    await expect(bar).toContainText('多股对比 · 4 只')
    for (const [index, code] of shown.entries()) {
      const [daily, intraday] = pair(page, index)
      await expect(daily.getByRole('group', { name: `${code} 图表` })).toBeVisible({ timeout: 30_000 })
      await expect(intraday.getByRole('group', { name: `${code} 图表` })).toBeVisible()
      // 分时那张底下是分时自己的一条（几日、哪一天），日 K 没有；格子有真实的尺寸。
      await expect(intraday.getByRole('group', { name: '分时', exact: true })).toBeVisible()
      await expect(daily.getByRole('group', { name: '分时', exact: true })).toHaveCount(0)
      const box = (await daily.boundingBox())!
      expect(box.width).toBeGreaterThan(200)
      expect(box.height).toBeGreaterThan(120)
    }
    // 多股对比页的图不画新闻标记，没有「没有新闻数据源…」这种每格一条的状态牌。
    await expect(page.getByText('没有新闻数据源，不显示新闻标记')).toHaveCount(0)
    await shot('02-page')
  })

  await test.step('3. 不拖不缩，悬停第一只日 K 靠左的一根：别的股票的日 K 上也画出十字线，竖线在同一个横向位置（开页就是同一段日子）', async () => {
    const [first] = pair(page, 0)
    const plot = (await first.locator('.kc-chart-plot').boundingBox())!
    // 靠左悬停：各只看的根数或右端不一样时，越往左差得越多。
    await page.mouse.move(plot.x + plot.width * 0.15, plot.y + plot.height * 0.4)
    await expect.poll(() => crosshairX(first)).not.toBeNull()
    const mine = (await crosshairX(first))!
    for (const index of [1, 2, 3]) {
      const [daily] = pair(page, index)
      // 各只的日 K 一样宽、看的是同一段日子：别人摆给它的竖线在同一个相对位置（差不到一根 K 线）。
      await expect.poll(() => crosshairX(daily)).not.toBeNull()
      expect(Math.abs((await crosshairX(daily))! - mine)).toBeLessThan(0.02)
    }
    await shot('03-crosshair')
  })

  await test.step('4. 点第一只日 K 的一根：4 张分时都换到那天，多股对比条上写着那天', async () => {
    const [first] = pair(page, 0)
    const plot = (await first.locator('.kc-chart-plot').boundingBox())!
    await page.mouse.click(plot.x + plot.width * 0.5, plot.y + plot.height * 0.5)
    const status = page.getByRole('region', { name: '多股对比' }).getByRole('status')
    await expect(status).toContainText(/分时：\d{2}-\d{2}/)
    const day = /(\d{2}-\d{2})/.exec((await status.textContent()) ?? '')![1]
    for (const index of [0, 1, 2, 3]) await expect(pair(page, index)[1].locator('.kc-intraday-bar')).toContainText(day)
    // 往日的分钟线要补历史：等 4 张分时都补完（图头不再写「正在补」）再截图。
    await expect(page.getByText(/正在补/)).toHaveCount(0, { timeout: 60_000 })
    await shot('04-picked')
  })

  await test.step('4b. 悬停第一只分时的一分钟：另外 3 张分时在同一分钟、4 张日 K 在那一天；关掉同步后别的图不再跟', async () => {
    // 分时图上本来就有一条竖线（午休分隔）：没悬停时量到的是它，关掉同步后别的图要回到这个样子。
    await page.mouse.move(5, 5)
    const idle = (await crosshairX(pair(page, 1)[1]))!
    const hover = async (x: number) => {
      const plot = (await pair(page, 0)[1].locator('.kc-chart-plot').boundingBox())!
      await page.mouse.move(plot.x + plot.width * x, plot.y + plot.height * 0.5)
    }
    // 两个不同的分钟各对一遍：源图的竖线要在指针处（不是分时本来就有的午休分隔线），另外三张跟到同一处。
    for (const at of [0.45, 0.3]) {
      await hover(at)
      await expect.poll(async () => Math.abs(((await crosshairX(pair(page, 0)[1])) ?? 9) - at)).toBeLessThan(0.02)
      const minute = (await crosshairX(pair(page, 0)[1]))!
      for (const index of [1, 2, 3])
        await expect
          .poll(async () => Math.abs(((await crosshairX(pair(page, index)[1])) ?? 9) - minute))
          .toBeLessThan(0.02)
    }
    const days: number[] = []
    for (const index of [0, 1, 2, 3]) {
      await expect.poll(() => crosshairX(pair(page, index)[0])).not.toBeNull()
      days.push((await crosshairX(pair(page, index)[0]))!)
    }
    expect(Math.max(...days) - Math.min(...days)).toBeLessThan(0.02)
    await shot('04b-minute')

    const toggle = page.getByRole('region', { name: '多股对比' }).getByRole('switch', { name: '十字线与时间同步' })
    await toggle.click()
    await expect(toggle).not.toBeChecked()
    await hover(0.6)
    await expect.poll(() => crosshairX(pair(page, 0)[1])).not.toBeNull()
    await expect.poll(async () => Math.abs((await crosshairX(pair(page, 0)[1]))! - 0.6)).toBeLessThan(0.02)
    for (const index of [1, 2, 3])
      await expect.poll(async () => Math.abs(((await crosshairX(pair(page, index)[1])) ?? 9) - idle)).toBeLessThan(0.02)
    await toggle.click()
  })

  await test.step('5. 多股对比条上切「周」：4 张日 K 都换成周线，分时还是 1 分钟', async () => {
    await page.getByRole('region', { name: '多股对比' }).getByRole('button', { name: '周', exact: true }).click()
    for (const [index, code] of shown.entries()) {
      const [daily, intraday] = pair(page, index)
      await expect(daily.getByRole('group', { name: `${code} 图表` })).toContainText(`${code} W，`)
      await expect(intraday.getByRole('group', { name: `${code} 图表` })).toContainText(`${code} 1m，`)
    }
    await shot('05-weekly')
  })

  expect(errors).toEqual([])
})

test('多股对比：命令搜索「多股对比…」手输两只代码，开出新的一页', async ({ page, lane }) => {
  await setTime(page, lane, AFTER_CLOSE)
  await openApp(page)
  await page.getByRole('button', { name: '连接模拟行情' }).click()
  await expect(chartBar(page).getByRole('button', { name: /^品种：/ })).toBeVisible({ timeout: 20_000 })
  await page.keyboard.press('ControlOrMeta+k')
  await page.keyboard.type('多股对比')
  await page.getByRole('option', { name: /多股对比…/ }).click()
  const dialog = page.getByRole('dialog', { name: '多股对比' })
  await dialog.getByRole('textbox', { name: '代码' }).fill(`${STOCKS[0]} ${STOCKS[1]}`)
  await dialog.getByRole('button', { name: '排出 2 只' }).click()
  await expect(dialog).toHaveCount(0)
  const tab = page.getByRole('navigation', { name: '工作区' }).getByRole('link', { name: /^多股对比 · 2 只/ })
  await expect(tab).toHaveAttribute('aria-current', 'page')
  await expect(charts(page)).toHaveCount(4)
})
