// SPDX-License-Identifier: AGPL-3.0-only
import type { Page } from '@playwright/test'
import { FIXED_TIME } from '../support'
import { chart, expect, openAndConnect, setTime, test, showChart } from './app'

// J05 告警（docs/product/journeys.md）：参考 TradingView 告警。连上模拟行情，在图上右键某个价位设价格告警，
// 在下方格子里开告警中心；把时间往前拨到价格穿过那个价位，响铃、弹出提示、告警中心里记一条；再改告警的价位、删掉它。
// 断言的都是用户看到的：右键菜单与建告警窗、图上的线（画布像素）、告警中心的行与触发记录、弹出的提示、响了几个音。

/** 图表所有画布的指纹：告警线是画在图上的，画面变了它就变。 */
const picture = (page: Page) =>
  chart(page).evaluate((panel) => {
    let hash = 0
    for (const el of panel.querySelectorAll<HTMLCanvasElement>('.kc-live-chart canvas')) {
      const data = el.getContext('2d')?.getImageData(0, 0, el.width, el.height).data
      if (!data) continue
      for (let at = 0; at < data.length; at += 16)
        hash = (hash * 31 + data[at] + data[at + 1] * 7 + data[at + 2] * 13) | 0
    }
    return hash
  })

test('J05 告警', async ({ page, lane }) => {
  test.setTimeout(180_000)
  // 提示音只验证响了（不听）：换掉 AudioContext，数一数起了几个音。
  await page.addInitScript(() => {
    const counter = window as unknown as { tones: number; AudioContext: unknown }
    counter.tones = 0
    const node = { connect: (next: unknown) => next }
    counter.AudioContext = class {
      state = 'running'
      currentTime = 0
      destination = {}
      resume() {
        return Promise.resolve()
      }
      createOscillator() {
        return {
          ...node,
          frequency: { value: 0 },
          start: () => {
            counter.tones += 1
          },
          stop() {},
        }
      }
      createGain() {
        return {
          ...node,
          gain: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime() {} },
        }
      }
    }
  })
  const tones = () => page.evaluate(() => (window as unknown as { tones: number }).tones)
  const plot = chart(page).locator('.kc-chart-plot')
  const center = page.getByRole('region', { name: /^告警/ })
  const rows = center.getByRole('table', { name: '价格告警' }).getByRole('row')
  const watchlistBell = page.getByRole('region', { name: /^自选/ }).getByText('1 条告警')

  /** 在图上右键、点「添加告警…」，改不动价（价就是点的那一格），点「创建告警」。返回建窗里的价。 */
  async function createOnChart(height: number) {
    const box = (await plot.boundingBox())!
    const item = page.getByRole('menuitem', { name: /^在 .* 添加告警…/ })
    // 图刚连上时价轴还没排好，右键拿到的价不对（0.1，#977）：价轴排好、菜单里的价在现价附近才算数，不行就关掉菜单再右键。#977 修好后去掉重试。
    await expect(async () => {
      await page.mouse.click(box.x + box.width / 2, box.y + box.height * height, { button: 'right' })
      try {
        await expect(item).toHaveText(/^在 [1-9]\d,\d{3}(\.\d)? 添加告警…/, { timeout: 1000 })
      } catch (error) {
        await page.keyboard.press('Escape')
        throw error
      }
    }).toPass({ timeout: 15_000 })
    await item.click()
    const dialog = page.getByRole('dialog', { name: '新建告警' })
    // 等现价到了再读价、再创建：现价还没到时窗里的价还不是点的那一格。
    await expect(dialog).toContainText(/现价 \d/)
    const price = await dialog.getByRole('spinbutton', { name: '价格' }).inputValue()
    await dialog.getByRole('button', { name: '创建告警' }).click()
    await expect(dialog).toHaveCount(0)
    return Number(price).toLocaleString('en-US', { maximumFractionDigits: 10 })
  }

  await test.step('1. 连上模拟行情。', async () => {
    await openAndConnect(page)
    await expect(chart(page).getByRole('group', { name: 'SIM1USDT.P 图表' })).toContainText(/现价 \d/)
  })

  let level = ''
  await test.step('2. 在图上某个价位设价格告警。', async () => {
    const before = await picture(page)
    level = await createOnChart(0.85)
    // 图上多了一条告警线，自选里这个品种挂了一个铃。
    await expect.poll(() => picture(page)).not.toBe(before)
    await page.getByRole('tab', { name: /^自选/ }).click()
    await expect(watchlistBell).toBeVisible()
    await showChart(page)
    // 在左边的运行中心那一格里开告警中心：菜单 › 告警，开在刚点过的那一格里。
    await page.getByRole('region', { name: /^运行中心/ }).click({ position: { x: 300, y: 60 } })
    await page.getByRole('button', { name: '打开菜单' }).click()
    await page.getByRole('menuitem', { name: '告警' }).click()
    await expect(rows.filter({ hasText: 'SIM1USDT.P' })).toContainText(['生效'])
    await expect(rows.filter({ hasText: 'SIM1USDT.P' })).toContainText(`上穿 ${level}`)
  })

  await test.step('3. 价格穿过时响铃，告警进告警中心。', async () => {
    expect(await tones()).toBe(0)
    // 每次往前拨一刻钟，行情在服务那头按时间走；穿过之后弹出提示。
    for (let step = 1; step <= 48; step++) {
      await setTime(page, lane, FIXED_TIME + step * 15 * 60_000)
      if ((await page.locator('.kc-toasts').innerText()).includes('SIM1USDT.P')) break
      await page.waitForTimeout(300)
    }
    await expect(page.locator('.kc-toasts')).toContainText(`SIM1USDT.P 上穿 ${level}`)
    await expect.poll(tones).toBeGreaterThan(0)
    await expect(rows.filter({ hasText: 'SIM1USDT.P' })).toContainText(['已触发'])
    await center.getByRole('button', { name: /^触发记录/ }).click()
    await expect(
      center.getByRole('table', { name: '触发记录' }).getByRole('row', { name: /SIM1USDT\.P/ }),
    ).toBeVisible()
    await center.getByRole('button', { name: /^告警 / }).click()
  })

  await test.step('4. 告警可以改，也可以删。', async () => {
    // 再设一个告警（触发过的一次性告警已经停了、图上不画线），改它的价位、再删掉，图上与告警中心一起变。
    const placed = await picture(page)
    const second = await createOnChart(0.6)
    await expect.poll(() => picture(page)).not.toBe(placed)
    const mine = rows.filter({ hasText: second })
    await expect(mine).toBeVisible()
    const drawn = await picture(page)
    await mine.getByRole('button', { name: /^编辑/ }).click()
    const dialog = page.getByRole('dialog', { name: '编辑告警' })
    const price = dialog.getByRole('spinbutton', { name: '价格' })
    await price.fill('99500')
    await price.press('Tab')
    await dialog.getByRole('button', { name: '保存' }).click()
    await expect(dialog).toHaveCount(0)
    await expect(rows.filter({ hasText: '99,500' })).toBeVisible()
    await expect(rows.filter({ hasText: second })).toHaveCount(0)
    await expect.poll(() => picture(page)).not.toBe(drawn)
    const moved = await picture(page)
    await rows
      .filter({ hasText: '99,500' })
      .getByRole('button', { name: /^删除/ })
      .click()
    await expect(rows.filter({ hasText: '99,500' })).toHaveCount(0)
    await expect.poll(() => picture(page)).not.toBe(moved)
  })
})
