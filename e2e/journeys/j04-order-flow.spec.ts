// SPDX-License-Identifier: AGPL-3.0-only
import type { Page } from '@playwright/test'
import { openSettingsTab } from '../support'
import { addPanelBelowDepth, chart, chartBar, expect, openAndConnect, test } from './app'

// J04 订单流盯盘（docs/product/journeys.md）：参考 ATAS X、OpenMarket。从全新浏览器起，连上模拟行情，
// 默认工作区只有图表（联动组 A）；经「新建 › 新面板」加市场深度、智能磁带、热力图并拖成独立的格子，
// 把图表切成足迹（成交量轨迹），四块看同一个品种；再读足迹格子里的数字与失衡，换品种四块一起换。
// 断言的都是用户看到的：各块标题里的品种、工具条上的联动组与图型、换品种以后的标题。

/** 图表主画布的指纹：画面变了它就变。 */
const plot = (page: Page) =>
  chart(page).evaluate((panel) => {
    const el = panel.querySelector('.kc-live-chart canvas') as HTMLCanvasElement
    const data = el.getContext('2d')!.getImageData(0, 0, el.width, el.height).data
    let hash = 0
    for (let at = 0; at < data.length; at += 16)
      hash = (hash * 31 + data[at] + data[at + 1] * 7 + data[at + 2] * 13) | 0
    return hash
  })

// 视口要够高：市场深度那一格要放得下上下对半分（每半 ≥ 分隔线最小高 160px，motion.tokens.json），900 高时那一格只有 300，拖到下边缘放不下、分不出成交带。
test.use({ viewport: { width: 1600, height: 1200 } })

test('J04 订单流盯盘', async ({ page, lane: _lane }) => {
  test.setTimeout(120_000)
  const depth = (code: string) => page.getByRole('region', { name: new RegExp(`^市场深度 ${code}`) })
  const tape = (code: string) => page.getByRole('region', { name: new RegExp(`^Smart Tape ${code}`) })
  const heatmap = (code: string) => page.getByRole('region', { name: new RegExp(`^热力图 ${code}`) })

  await test.step('1. 连上模拟行情。', async () => {
    await openAndConnect(page)
    await expect(chartBar(page).getByRole('button', { name: '品种：SIM1USDT-PERP.SIM' })).toBeVisible()
  })

  await test.step('2. 同一个品种开出市场深度、成交带、热力图、足迹图，四块在同一个联动组。', async () => {
    // 默认工作区右下已经是市场深度；成交带从「新建 › 新面板」加在它那一格、拖到下边缘分成独立的一格；
    // 热力图从「新建 › 新面板」开，开出来叠在图表那一格里，拖它的标签到下边缘（图表要留够宽，工具条才不收起），分成独立的一格。
    // 新开的面板跟着当前页签进联动组 A、取组里的品种，不用再手动接。
    await addPanelBelowDepth(page, 'Smart Tape')
    await chart(page).locator('.kc-chart-plot').click()
    await page.getByRole('button', { name: '新建' }).click()
    await page.getByRole('menuitem', { name: '新面板' }).click()
    await page.getByRole('menuitem', { name: '热力图', exact: true }).click()
    const tab = page.getByRole('tab', { name: /^热力图/ })
    await expect(tab).toBeVisible()
    const from = (await tab.boundingBox())!
    const cell = (await page.getByRole('region', { name: /^热力图/ }).boundingBox())!
    await page.mouse.move(from.x + 20, from.y + from.height / 2)
    await page.mouse.down()
    await page.mouse.move(from.x + 40, from.y - 30, { steps: 5 })
    await page.mouse.move(cell.x + cell.width / 2, cell.y + cell.height - 30, { steps: 10 })
    await page.mouse.up()
    await expect(heatmap('SIM1USDT.P')).toBeVisible()

    // 图表切成足迹（图型菜单里叫「成交量轨迹」）。
    await chartBar(page).getByRole('button', { name: '图表类型：蜡烛' }).click()
    await page.getByRole('menu').getByText('足迹图', { exact: false }).first().click()
    await expect(chartBar(page).getByRole('button', { name: /^图表类型：足迹图/ })).toBeVisible()

    // 四块看的是同一个品种，工具条上的联动组都是 A。
    await expect(chartBar(page).getByRole('button', { name: '品种：SIM1USDT-PERP.SIM' })).toBeVisible()
    await expect(depth('SIM1USDT.P')).toBeVisible()
    await expect(tape('SIM1USDT.P')).toBeVisible()
    for (const panel of [chartBar(page), depth('SIM1USDT.P'), tape('SIM1USDT.P'), heatmap('SIM1USDT.P')])
      await expect(panel.getByRole('button', { name: '联动组 A' })).toBeVisible()
  })

  await test.step('3. 足迹图上读得出数字和失衡。', async () => {
    // 逐笔建出的足迹：图上不再写「这个周期没有数据」，格子里的数字和失衡的标记都画在画布上，读得出来靠像素：
    // 把「内容」切到「无」，格子里的数字没了；关「失衡高亮」，失衡的标记没了，画布各自变了。
    await expect(chart(page)).not.toContainText('这个周期没有数据')
    const withNumbers = await plot(page)
    await page.keyboard.press('Escape')
    await chartBar(page).getByRole('button', { name: '设置', exact: true }).click()
    await openSettingsTab(page, '足迹图')
    const imbalance = page.getByRole('switch', { name: '失衡高亮' })
    await expect(imbalance).toBeChecked()
    await imbalance.click()
    await expect(imbalance).not.toBeChecked()
    await expect.poll(() => plot(page)).not.toBe(withNumbers)
    const withoutImbalance = await plot(page)
    await page.getByRole('combobox', { name: '内容' }).first().click()
    await page.getByRole('option', { name: '无', exact: true }).click()
    await expect.poll(() => plot(page)).not.toBe(withoutImbalance)
  })

  await test.step('4. 换品种，四块一起换。', async () => {
    await page.getByRole('region', { name: /^自选/ }).getByRole('row').filter({ hasText: 'SIM2USDT' }).click()
    await expect(chartBar(page).getByRole('button', { name: '品种：SIM2USDT-PERP.SIM' })).toBeVisible()
    await expect(depth('SIM2USDT.P')).toBeVisible()
    await expect(tape('SIM2USDT.P')).toBeVisible()
    await expect(heatmap('SIM2USDT.P')).toBeVisible()
    await expect(chartBar(page).getByRole('button', { name: /^图表类型：足迹图/ })).toBeVisible()
  })

  await test.step('5. Smart Tape 顶上的速率与买方强弱写明统计口径，窗口跟着设置变（#1664）。', async () => {
    const top = tape('SIM2USDT.P').locator('.kc-tape-status')
    await expect(top).toContainText('笔/秒 · 10 秒滚动')
    await expect(top).toContainText('主动买')
    await expect(top).toContainText('按量 · 半衰期 10 秒')
    await expect(top.locator('.kc-tape-speed')).toHaveAttribute('title', /最近 10 秒的成交笔数/)
    await expect(top.locator('.kc-strength')).toHaveAttribute('title', /按成交量算，不是笔数.*半衰期 10 秒/)
    // 设置里把两个窗口改了，文字跟着变。
    await tape('SIM2USDT.P').locator('.kc-canvas-table').click({ button: 'right' })
    await page.getByRole('menuitem', { name: '设置…' }).click()
    await openSettingsTab(page, '速率与强弱')
    await page.getByRole('spinbutton', { name: '速率的统计窗口' }).fill('5')
    await page.getByRole('spinbutton', { name: '强弱的半衰期' }).fill('30')
    await page.keyboard.press('Tab')
    await expect(top).toContainText('笔/秒 · 5 秒滚动')
    await expect(top).toContainText('按量 · 半衰期 30 秒')
    await page.keyboard.press('Escape')
  })

  await test.step('6. 联动组有可见的组标记；换品种时同组的面板闪一次，不在这一组的不闪（#1647）。', async () => {
    // 把成交带挪到联动组 B：工具条上的组标记是组字母加组颜色，成交带写 B，其余三块写 A。
    await tape('SIM2USDT.P').getByRole('button', { name: '联动组 A' }).click()
    await page.getByRole('menuitemcheckbox', { name: '联动组 B' }).click()
    await expect(tape('SIM2USDT.P').getByRole('button', { name: '联动组 B' })).toBeVisible()
    await expect(tape('SIM2USDT.P').locator('.kc-group-letter')).toHaveText('B')
    await expect(depth('SIM2USDT.P').locator('.kc-group-letter')).toHaveText('A')
    await expect(chartBar(page).locator('.kc-group-letter')).toHaveText('A')

    // 记下每一次联动闪烁（CSS 动画开始）落在哪个面板上；点之前先等上一轮的闪烁退完，免得把旧的算进来。
    await page.evaluate(() => {
      const flashed: string[] = []
      Object.assign(window, { flashed })
      document.addEventListener(
        'animationstart',
        (event) => {
          if (event.animationName !== 'kc-symbol-flash') return
          const panel = (event.target as HTMLElement).closest('.kc-panel')
          // 图的品种框在顶栏里，不在格子里
          flashed.push(panel?.getAttribute('aria-label') ?? '顶栏')
        },
        true,
      )
    })
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            document
              .getAnimations()
              .filter(
                (a) => a instanceof CSSAnimation && a.animationName === 'kc-symbol-flash' && a.playState === 'running',
              ).length,
        ),
      )
      .toBe(0)

    await page.getByRole('region', { name: /^自选/ }).getByRole('row').filter({ hasText: 'SIM1USDT' }).click()
    await expect(depth('SIM1USDT.P')).toBeVisible()
    await expect(chartBar(page).getByRole('button', { name: '品种：SIM1USDT-PERP.SIM' })).toBeVisible()
    await expect(heatmap('SIM1USDT.P')).toBeVisible()
    // 成交带不在这一组：品种没动，也没闪。
    await expect(tape('SIM2USDT.P')).toBeVisible()
    const flashed = () => page.evaluate(() => (window as unknown as { flashed: string[] }).flashed)
    const names = await Promise.all(
      [depth('SIM1USDT.P'), heatmap('SIM1USDT.P')].map((panel) => panel.getAttribute('aria-label')),
    )
    await expect.poll(async () => [...(await flashed())].sort()).toEqual(['顶栏', ...names.map(String)].sort())
    expect((await flashed()).some((name) => name.startsWith('Smart Tape'))).toBe(false)
  })
})
