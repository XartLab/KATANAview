// SPDX-License-Identifier: AGPL-3.0-only
import type { Page } from '@playwright/test'
import { FIXED_TIME } from '../support'
import { chart, expect, openAndConnect, setTime, test } from './app'

// J05 告警（docs/product/journeys.md）：参考 TradingView 告警。连上模拟行情，在图上右键某个价位设价格告警，
// 在下方格子里开告警中心；把时间往前拨到价格穿过那个价位，响铃、弹出提示、告警中心里记一条；再改告警的价位、删掉它。
// 最后建「上穿 / 下穿分时均价」的提醒，等它触发，在触发记录里看命中时的均价、按条件类型筛。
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

test('J05 提醒', async ({ page, lane }) => {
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
  const center = page.getByRole('region', { name: /^提醒/ })
  const rows = center.getByRole('table', { name: '价格提醒' }).getByRole('row')
  const watchlistBell = page.getByRole('region', { name: /^自选/ }).getByText('1 条提醒')

  /** 在图上右键、点「添加告警…」，改不动价（价就是点的那一格），点「创建告警」。返回建窗里的价。 */
  async function createOnChart(height: number) {
    const box = (await plot.boundingBox())!
    const item = page.getByRole('menuitem', { name: /^在 .* 添加提醒…/ })
    // 图刚连上时价格轴可能还没排好（#977）：菜单先不写价，排好后补上；断言自带等待。
    await page.mouse.click(box.x + box.width / 2, box.y + box.height * height, { button: 'right' })
    await expect(item).toHaveText(/^在 [1-9]\d,\d{3}(\.\d)? 添加提醒…/)
    await item.click()
    const dialog = page.getByRole('dialog', { name: '新建提醒' })
    // 等现价到了再读价、再创建：现价还没到时窗里的价还不是点的那一格。
    await expect(dialog).toContainText(/现价 \d/)
    const price = await dialog.getByRole('spinbutton', { name: '价格' }).inputValue()
    await dialog.getByRole('button', { name: '创建提醒' }).click()
    await expect(dialog).toHaveCount(0)
    return Number(price).toLocaleString('en-US', { maximumFractionDigits: 10 })
  }

  await test.step('1. 连上模拟行情。', async () => {
    await openAndConnect(page)
    await expect(chart(page).getByRole('group', { name: 'SIM1USDT.P 图表' })).toContainText(/现价 \d/)
  })

  let level = ''
  await test.step('2. 在图上某个价位设价格提醒。', async () => {
    const before = await picture(page)
    level = await createOnChart(0.85)
    // 图上多了一条告警线，自选里这个品种挂了一个铃。
    await expect.poll(() => picture(page)).not.toBe(before)
    await expect(watchlistBell).toBeVisible()
    // 在右下的市场深度那一格里开告警中心：菜单 › 告警，开在刚点过的那一格里。
    await page.getByRole('tab', { name: /^市场深度/ }).click()
    await page.getByRole('button', { name: '打开菜单' }).click()
    await page.getByRole('menuitem', { name: '提醒' }).click()
    await expect(rows.filter({ hasText: 'SIM1USDT.P' })).toContainText(['生效'])
    await expect(rows.filter({ hasText: 'SIM1USDT.P' })).toContainText(`上穿 ${level}`)
  })

  let clock = FIXED_TIME
  await test.step('3. 价格穿过时响铃，提醒进提醒中心。', async () => {
    expect(await tones()).toBe(0)
    // 每次往前拨一刻钟，行情在服务那头按时间走；穿过之后弹出提示。
    for (let step = 1; step <= 48; step++) {
      clock = FIXED_TIME + step * 15 * 60_000
      await setTime(page, lane, clock)
      const toast = page.locator('.kc-toasts').filter({ hasText: 'SIM1USDT.P' })
      // 提示一出现就停；没出现就再往前拨一刻钟
      if (
        await toast.waitFor({ timeout: 300 }).then(
          () => true,
          () => false,
        )
      )
        break
    }
    await expect(page.locator('.kc-toasts')).toContainText(`SIM1USDT.P 上穿 ${level}`)
    await expect.poll(tones).toBeGreaterThan(0)
    await expect(rows.filter({ hasText: 'SIM1USDT.P' })).toContainText(['已触发'])
    await center.getByRole('button', { name: /^触发记录/ }).click()
    await expect(
      center.getByRole('table', { name: '触发记录' }).getByRole('row', { name: /SIM1USDT\.P/ }),
    ).toBeVisible()
    await center.getByRole('button', { name: /^提醒 / }).click()
  })

  await test.step('4. 提醒可以改，也可以删。', async () => {
    // 再设一个告警（触发过的一次性告警已经停了、图上不画线），改它的价位、再删掉，图上与告警中心一起变。
    const placed = await picture(page)
    const second = await createOnChart(0.6)
    await expect.poll(() => picture(page)).not.toBe(placed)
    const mine = rows.filter({ hasText: second })
    await expect(mine).toBeVisible()
    const drawn = await picture(page)
    await mine.getByRole('button', { name: /^编辑/ }).click()
    const dialog = page.getByRole('dialog', { name: '编辑提醒' })
    const price = dialog.getByRole('spinbutton', { name: '价格' })
    await price.fill('99500')
    await price.press('Tab')
    await dialog.getByRole('button', { name: '保存' }).click()
    await expect(dialog).toHaveCount(0)
    await expect(rows.filter({ hasText: '99,500' })).toBeVisible()
    await expect(rows.filter({ hasText: second })).toHaveCount(0)
    await expect.poll(() => picture(page)).not.toBe(drawn)
    const moved = await picture(page)
    await rows.filter({ hasText: '99,500' }).getByRole('button', { name: /^删除/ }).click()
    await expect(rows.filter({ hasText: '99,500' })).toHaveCount(0)
    await expect.poll(() => picture(page)).not.toBe(moved)
  })

  await test.step('5. 品种详情的关键价位：现价两侧各 3 条，点一条用它的价建提醒。', async () => {
    const levels = page.getByRole('region', { name: /^品种详情/ }).getByTestId('sd-levels')
    await expect(levels).toHaveAttribute('data-state', 'ready')
    const buttons = levels.getByRole('button')
    await expect(buttons).toHaveCount(6)
    await expect(levels.locator('[data-side="above"]')).toHaveCount(3)
    await expect(levels.locator('[data-side="below"]')).toHaveCount(3)
    // 每条都写了价、离现价的百分比、名字与来源组：现价之上的百分比是正的、之下的是负的。
    await expect(levels.locator('[data-side="above"] .kc-sd-level-distance').first()).toHaveText(/^\+/)
    await expect(levels.locator('[data-side="below"] .kc-sd-level-distance').first()).toHaveText(/^[-−]/)
    // 离现价最近的一条在现价那条分隔线的上面一行（上侧远的在最上，近的贴着现价）。
    const nearest = levels.locator('[data-side="above"]').last()
    const text = (await nearest.locator('.kc-sd-level-price').innerText()).replaceAll(',', '')
    await nearest.click()
    const dialog = page.getByRole('dialog', { name: '新建提醒' })
    await expect(dialog).toContainText(/现价 \d/)
    await expect(dialog.getByRole('spinbutton', { name: '价格' })).toHaveValue(String(Number(text)))
    await dialog.getByRole('button', { name: '创建提醒' }).click()
    await expect(dialog).toHaveCount(0)
    // 告警中心多了这一条（读回的第二个地方）；条件列按品种精度写，原价在行尾按钮的名字里。
    const saved = Number(text).toLocaleString('en-US', { maximumFractionDigits: 10 })
    await expect(center.getByRole('button', { name: `编辑：SIM1USDT.P 上穿 ${saved}` })).toBeVisible()
  })

  await test.step('6. 上穿 / 下穿分时均价的提醒触发后，触发记录写出均价，能按条件类型筛。', async () => {
    const dialog = page.getByRole('dialog', { name: '新建提醒' })
    const pick = async (condition: string) => {
      await center.getByRole('button', { name: '新建提醒' }).click()
      await expect(dialog).toContainText(/现价 \d/)
      await dialog.getByRole('combobox', { name: '条件' }).click()
      await page.getByRole('option', { name: condition }).click()
    }
    // 模拟加密货币的行情没有昨收：日涨跌幅说明原因，不让建。
    await pick('日涨跌幅上穿')
    await expect(dialog).toContainText('没有昨收')
    await expect(dialog.getByRole('button', { name: '创建提醒' })).toBeDisabled()
    await dialog.getByRole('button', { name: '取消' }).click()
    await expect(dialog).toHaveCount(0)
    for (const condition of ['上穿分时均价', '下穿分时均价']) {
      await pick(condition)
      await expect(dialog.getByRole('spinbutton', { name: '价格' })).toHaveCount(0)
      await expect(dialog.locator('.kc-alert-reading')).toContainText(/\d/)
      await dialog.getByRole('button', { name: '创建提醒' }).click()
      await expect(dialog).toHaveCount(0)
      await expect(rows.filter({ hasText: condition })).toContainText(['生效'])
    }
    const average = rows.filter({ hasText: /[上下]穿分时均价/ })
    await expect(average.filter({ hasText: '没法判断' })).toHaveCount(0)
    for (let step = 1; step <= 96; step++) {
      clock += 15 * 60_000
      await setTime(page, lane, clock)
      const fired = average.filter({ hasText: '已触发' }).first()
      if (
        await fired.waitFor({ timeout: 1_500 }).then(
          () => true,
          () => false,
        )
      )
        break
    }
    const fired = await average.filter({ hasText: '已触发' }).count()
    expect(fired).toBeGreaterThan(0)
    await center.getByRole('button', { name: /^触发记录/ }).click()
    const log = center.getByRole('table', { name: '触发记录' }).getByRole('row', { name: /SIM1USDT\.P/ })
    const total = await log.count()
    expect(total).toBeGreaterThan(fired)
    await center.getByRole('combobox', { name: '条件类型' }).click()
    await page.getByRole('option', { name: '分时均价', exact: true }).click()
    await expect(log).toHaveCount(fired)
    await expect(log.first()).toContainText(/[上下]穿分时均价.*均价 [\d,.]+/)
    await expect(center.getByRole('button', { name: `触发记录 ${fired} / ${total}` })).toBeVisible()
    await center.getByRole('combobox', { name: '条件类型' }).click()
    await page.getByRole('option', { name: '日涨跌幅', exact: true }).click()
    await expect(center).toContainText('没有符合的触发记录')
    await center.getByRole('group', { name: '筛选触发记录' }).getByRole('button', { name: '清除筛选' }).click()
    await expect(log).toHaveCount(total)
  })
})
