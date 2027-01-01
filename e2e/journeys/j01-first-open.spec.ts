// SPDX-License-Identifier: AGPL-3.0-only
import type { Locator, Page } from '@playwright/test'
import { chart, chartBar, expect, openAndConnect, test } from './app'
import { openApp } from '../enter-app'
import { newFromTemplate } from '../new-from-template'

// J01 第一次打开到看见行情（docs/product/journeys.md）：参考 OpenMarket、TradingView 一打开就有数据，ATAS 的连接窗口。
// 默认交易布局走真实首屏，恢复布局、切自选与订单簿、从模板打开监控都经界面操作。
// 其余用例用旧布局存档（e2e/enter-app.ts），同时覆盖存过布局的用户。

test('J01 已开启模拟行情时首次进入和从模板新建直接看到行情', async ({ page, lane, baseURL }) => {
  await page.setViewportSize({ width: 1920, height: 1080 })
  const url = `${lane.endpoint.url}/connection-list/sim`
  const headers = { Authorization: `Bearer ${lane.endpoint.token}`, Origin: baseURL! }
  const added = await page.request.put(url, {
    headers,
    data: { name: '模拟行情', provider: 'sim', env: 'live', autoConnect: true, fields: {} },
  })
  expect(added.ok(), await added.text()).toBe(true)
  const connected = await page.request.post(`${url}/on`, { headers, data: { on: true } })
  expect(connected.ok(), await connected.text()).toBe(true)
  await openApp(page, '/', { firstScreen: true, tour: true })
  const skip = page.getByRole('button', { name: '跳过', exact: true })
  await skip.click()
  const plot = page.getByRole('group', { name: /SIM\d+USDT\.P 图表/ })
  await expect(plot).toContainText(/最新一根.*现价 \d/, { timeout: 20_000 })
  const instrument = await plot.getAttribute('aria-label')
  for (const name of ['策略运行', '专业（盘口在右）']) {
    await newFromTemplate(page, name)
    await expect(page.getByRole('navigation', { name: '工作区' }).getByRole('link', { name })).toBeVisible()
    await expect(plot).toHaveAttribute('aria-label', instrument!)
    await expect(plot).toContainText(/最新一根.*现价 \d/, { timeout: 20_000 })
    await expect(skip).toHaveCount(0)
  }
})

test('J01 第一次打开：交易首屏看行情、切换订单簿、恢复布局并新建监控', async ({ page, lane: _lane }) => {
  test.setTimeout(120_000)
  const main = page.getByRole('main')
  const tabs = main.getByRole('tablist', { name: '格子内的面板' })
  const watchlist = main.getByRole('region', { name: /^自选/ })
  // 选中品种后，主图窗格与页签会改用合约名。
  const plot = main.getByRole('region').filter({ has: page.locator('.kc-chart-plot') })
  const ticket = main.getByRole('region', { name: /^下单(?:面板|（窗格)/ })
  const accounts = main.getByRole('region', { name: /^账户/ })
  const book = main.getByRole('region', { name: /^订单簿/ })
  await test.step('1. 主图下方显示账户，右栏全高，右栏上订单簿与自选，下单在下。', async () => {
    await openApp(page, '/', { firstScreen: true })
    await expect(book).toBeVisible()
    await expect(plot).toBeVisible()
    await expect(accounts).toBeVisible()
    await expect(tabs).toHaveCount(1)
    await expect(tabs.getByRole('tab')).toHaveText([/^订单簿/, /^交易/, /^自选/])
    await expect(ticket).toBeVisible()
    const [center, right, bottom] = await Promise.all([plot.boundingBox(), book.boundingBox(), accounts.boundingBox()])
    expect(center!.x + center!.width).toBeLessThanOrEqual(right!.x)
    expect(center!.y + center!.height).toBeLessThanOrEqual(bottom!.y)
    expect(center!.width).toBeCloseTo(bottom!.width, 0)
    const order = (await ticket.boundingBox())!
    expect(right!.y + right!.height).toBeLessThanOrEqual(order.y)
    expect(order.y + order.height).toBeCloseTo(bottom!.y + bottom!.height, 0)
    await expect(chart(page).getByRole('button', { name: '连接模拟行情' })).toBeVisible()
  })

  await test.step('2. 连接模拟行情后，自选点行切换订单簿的品种，账户保持可见，下单跟随品种。', async () => {
    await chart(page).getByRole('button', { name: '连接模拟行情' }).click()
    await expect(chartBar(page).getByRole('button', { name: /^品种：SIM1USDT-PERP\.SIM/ })).toBeVisible({
      timeout: 20_000,
    })
    await expect(chart(page).getByRole('group', { name: 'SIM1USDT.P 图表' })).toContainText(/最新一根.*现价 \d/)
    await tabs.getByRole('tab', { name: '自选', exact: true }).click()
    const row = watchlist.getByRole('row').filter({ hasText: 'SIM2USDT' })
    await expect(row).toBeVisible({ timeout: 20_000 })
    expect(await watchlist.getByRole('row').count()).toBeGreaterThan(5)
    await row.click()
    await expect(chartBar(page).getByRole('button', { name: /^品种：SIM2USDT-PERP\.SIM/ })).toBeVisible()
    await tabs.getByRole('tab', { name: /^订单簿/ }).click()
    await expect(main.getByRole('region', { name: /^订单簿 SIM2USDT\.P/ })).toBeVisible()
    await expect(plot.getByRole('group', { name: 'SIM2USDT.P 图表' })).toBeVisible()
    await expect(accounts).toBeVisible()
    await expect(ticket.getByRole('button', { name: '联动组 A · SIM2USDT.P' })).toBeVisible()
    await expect(ticket.getByText('SIM2USDT.P', { exact: true })).toBeVisible()
  })

  await test.step('3. 新建 › 从模板新建：今天、监控、交易排在最前（按任务命名）。', async () => {
    await page.getByRole('button', { name: '新建', exact: true }).click()
    await page.getByRole('menuitem', { name: '从模板新建…' }).click()
    const library = page.getByRole('dialog', { name: '模板库' })
    const items = library.getByRole('list', { name: '模板' }).getByRole('listitem')
    for (const [index, name] of ['今天', '监控', '交易'].entries())
      await expect(items.nth(index).getByRole('button', { name, exact: true })).toBeVisible()
    await expect(items.getByRole('button', { name: 'A 股复盘', exact: true })).toHaveCount(1)
    await expect(items.getByRole('button', { name: 'A 股盘面', exact: true })).toHaveCount(0)
    // 模板库是当场打开的，「新建」菜单可能还在收起动画里；等它收完，Esc 才落到模板库上。
    await expect(page.getByRole('menu')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(library).toHaveCount(0)
  })

  await test.step('4. 关掉下单窗格，恢复默认布局后回到交易三格。', async () => {
    await ticket.getByRole('button', { name: '关闭', exact: true }).click()
    await expect(ticket).toHaveCount(0)
    await page.getByRole('navigation', { name: '工作区' }).getByRole('link').first().click({ button: 'right' })
    await page.getByRole('menuitem', { name: '恢复默认布局…' }).click()
    await page
      .getByRole('dialog', { name: '恢复默认布局' })
      .getByRole('button', { name: '恢复默认布局', exact: true })
      .click()
    await expect(book).toBeVisible()
    await expect(ticket).toBeVisible()
    await expect(accounts).toBeVisible()
    await expect(plot).toBeVisible()
    await expect(tabs.getByRole('tab', { name: /^订单簿/ })).toHaveAttribute('aria-selected', 'true')
  })

  await test.step('4b. 四格交易保留左侧自选、中间主图、右侧下单，账户横跨底部。', async () => {
    await newFromTemplate(page, '四格交易')
    await expect(watchlist).toBeVisible()
    await expect(plot).toBeVisible()
    await expect(accounts).toBeVisible()
    await expect(ticket).toBeVisible()
    await expect(tabs).toHaveCount(2)
    await expect(tabs.first().getByRole('tab')).toHaveText([/^自选/, /^订单簿/])
    await expect(tabs.last().getByRole('tab')).toHaveText([/^SIM2USDT\.P/, /^品种详情/, /^深度曲线/, /^Smart Tape/])
    await expect(main.getByRole('region', { name: /^(订单簿|品种详情)/ })).toHaveCount(0)
    const [left, center, right, bottom] = await Promise.all([
      watchlist.boundingBox(),
      plot.boundingBox(),
      ticket.boundingBox(),
      accounts.boundingBox(),
    ])
    expect(left!.x + left!.width).toBeLessThanOrEqual(center!.x)
    expect(center!.x + center!.width).toBeLessThanOrEqual(right!.x)
    // 交易白板的票据栏下限（design/account-board/journey.css）。
    expect(right!.width).toBeGreaterThanOrEqual(300)
    expect(bottom!.x).toBeCloseTo(left!.x, 0)
    expect(bottom!.x + bottom!.width).toBeCloseTo(right!.x + right!.width, 0)
    for (const top of [left, center, right]) expect(top!.y + top!.height).toBeLessThanOrEqual(bottom!.y)

    await tabs.getByRole('tab', { name: /^订单簿/ }).click()
    await page.getByRole('button', { name: '收起自选与盘口' }).click()
    await expect(book).toBeHidden()
    await expect(ticket).toBeVisible()
    await page.getByRole('button', { name: '收起右栏' }).click()
    await expect(ticket).toBeHidden()
    await expect(book).toBeHidden()
    await expect(accounts).toBeVisible()
    await expect.poll(async () => (await plot.boundingBox())?.width).toBeCloseTo(bottom!.width, 0)
    await page.getByRole('button', { name: '展开自选与盘口' }).click()
    await expect(book).toBeVisible()
    await expect(book).toHaveClass(/is-focused/)
    await expect(ticket).toBeHidden()
    await page.getByRole('button', { name: '展开右栏' }).click()
    await expect(ticket).toBeVisible()
    await expect.poll(async () => (await plot.boundingBox())?.width).toBeCloseTo(center!.width, 0)
    await expect.poll(async () => (await ticket.boundingBox())?.width).toBeCloseTo(right!.width, 0)
    await tabs.getByRole('tab', { name: '自选', exact: true }).press('Delete')
    await expect(page.getByRole('button', { name: /^交易复盘/ })).toBeVisible()
    await page.getByRole('button', { name: '自选', exact: true }).filter({ hasText: '自选' }).click()
    await expect(watchlist.getByRole('row').filter({ hasText: 'SIM2USDT' })).toBeVisible()
    await expect(plot).toBeVisible()
  })

  await test.step('5. 从模板新建监控，检查收件箱空态、引擎说明和急停入口。', async () => {
    await newFromTemplate(page, '监控')
    await expect(main.getByRole('region', { name: /^收件箱/ })).toContainText('还没有新消息')
    await expect(accounts).toBeVisible()
    const run = main.getByRole('region', { name: /^运行中心/ })
    // 引擎没起不是故障：一行灰字，带「怎么启动」的按钮（打开应用内帮助），一屏内看得到，没有停止钮。
    await expect(run.getByText(/^引擎没在运行 ·/).first()).toBeInViewport()
    await expect(run.getByRole('button', { name: '怎么启动' })).toBeVisible()
    await expect(run.getByRole('button', { name: '停止引擎' })).toHaveCount(0)
    // 同一件事不在底部再摆一块大卡：没有 ENGINE 卡，也没有 python 命令（命令只在链到的文档里）。
    await expect(run.getByText('katana.py')).toHaveCount(0)
    await expect(run.getByText('引擎没在运行')).toHaveCount(1)
    // 急停常驻（它调全局 risk.estop()，不只停实例），监控读不到时也在；通知渠道的表单不在正文里（在「设置」的对话框里）。
    await expect(run.getByRole('button', { name: '急停' })).toBeVisible()
    await expect(run.getByRole('button', { name: '保存渠道' })).toHaveCount(0)
    await expect(run.getByRole('textbox', { name: '渠道地址' })).toHaveCount(0)
  })

  await test.step('6. 能主动进训练场，页面标着「合成行情」。', async () => {
    await page.getByRole('button', { name: '打开菜单' }).click()
    await page.getByRole('menuitem', { name: '帮助' }).click()
    await page.getByRole('menuitem', { name: /^训练场/ }).click()
    await expect(page).toHaveURL(/\/training\//)
    await expect(page.getByRole('note')).toContainText('合成行情')
  })
})

test('J01 已存交易布局重开后保留图表、自选、市场深度与账户页签', async ({ page, lane: _lane }) => {
  test.setTimeout(90_000)
  const main = page.getByRole('main')
  await openApp(page)
  await chart(page).getByRole('button', { name: '连接模拟行情' }).click()
  await expect(chartBar(page).getByRole('button', { name: /^品种：SIM1USDT-PERP\.SIM/ })).toBeVisible({
    timeout: 20_000,
  })
  const watchlist = main.getByRole('region', { name: /^自选/ })
  await expect(watchlist.getByRole('row').filter({ hasText: 'SIM2USDT' })).toBeVisible()
  await expect(main.getByRole('region', { name: /^市场深度 SIM1USDT\.P/ })).toBeVisible()
  // 运行中心、磁带、市场统计不在这个布局里，用户从目录里加。
  await expect(main.getByRole('region', { name: /^(运行中心|Smart Tape|市场统计)/ })).toHaveCount(0)
})

test('J01 新开的面板跟着联动组看同一个品种', async ({ page, lane: _lane }) => {
  await openAndConnect(page)
  await expect(chartBar(page).getByRole('button', { name: /^品种：SIM1USDT-PERP\.SIM/ })).toBeVisible()
  // 从「新建 › 新面板」开一个磁带：不用再选品种、也不用再手动接联动组，直接是图表在看的那个品种。
  await page.getByRole('button', { name: '新建' }).click()
  await page.getByRole('menuitem', { name: '新面板' }).click()
  await page.getByRole('menuitem', { name: 'Smart Tape', exact: true }).click()
  const tape = page.getByRole('main').getByRole('region', { name: /^Smart Tape SIM1USDT\.P/ })
  await expect(tape).toBeVisible()
  await expect(tape.getByRole('button', { name: '联动组 A' })).toBeVisible()
  await expect(tape).not.toContainText('选择品种')
})

test('J01 第一次进工作区出工作区教程：不抢焦点、跟着布局走、F6 进出；跳过以后刷新不再出，菜单里能再看', async ({
  page,
  lane: _lane,
}) => {
  test.setTimeout(60_000)
  const tour = page.getByRole('dialog', { name: '工作区教程' })
  const next = tour.getByRole('button', { name: '下一步' })
  const head = page.locator('.kc-pane .kc-panel-header').first()
  const splitter = page.getByRole('separator', { name: '调整左右分割线' }).first()
  // 高亮框套着第一个格子的头部：框的盒子就是头部的盒子（橙线画在盒子外面），差不到 1 像素。
  const ringFitsHead = async () => {
    const [ring, box] = await Promise.all([page.locator('.kc-tour-ring').boundingBox(), head.boundingBox()])
    if (!ring || !box) return false
    return [ring.x - box.x, ring.y - box.y, ring.width - box.width, ring.height - box.height].every(
      (delta) => Math.abs(delta) < 1,
    )
  }

  await test.step('1. 全新的浏览器进工作区，教程自己出来停在第 1 步，高亮框套着第一个格子的头部，卡片贴在框下面；焦点不被它拿走。', async () => {
    await openApp(page, '/', { tour: true })
    await expect(tour).toContainText('第 1 步，共 3 步')
    await expect(tour.getByRole('heading', { name: '格子与页签' })).toBeVisible()
    await expect.poll(ringFitsHead).toBe(true)
    await expect.poll(() => cardHugsRing(page)).toBe(true)
    await expect(next).not.toBeFocused()
  })

  await test.step('2. 挪左右分割线（键盘挪，跟拖一样只改布局），格子头部变了宽窄，高亮框跟着走，卡片还贴着框。', async () => {
    const before = (await head.boundingBox())!.width
    await splitter.focus()
    await page.keyboard.press('Shift+ArrowLeft')
    await page.keyboard.press('Shift+ArrowLeft')
    await expect.poll(async () => (await head.boundingBox())!.width).not.toBe(before)
    await expect.poll(ringFitsHead).toBe(true)
    await expect.poll(() => cardHugsRing(page)).toBe(true)
  })

  await test.step('3. F6 进卡片，焦点在「下一步」；再按 F6 回到刚才的分割线，卡片还在。', async () => {
    await page.keyboard.press('F6')
    await expect(next).toBeFocused()
    await page.keyboard.press('F6')
    await expect(splitter).toBeFocused()
    await expect(tour).toBeVisible()
  })

  await test.step('4. 「下一步」到第 2 步联动组，第几步与标题在读屏的通告区里。', async () => {
    await next.click()
    await expect(tour).toContainText('第 2 步，共 3 步')
    await expect(tour.locator('[aria-live="polite"]')).toContainText('联动组')
  })

  await test.step('5. 「跳过」关掉，高亮框一起没了，焦点回到进卡片之前的分割线；刷新以后不再出来。', async () => {
    await tour.getByRole('button', { name: '跳过' }).click()
    await expect(tour).toHaveCount(0)
    await expect(page.locator('.kc-tour-ring')).toHaveCount(0)
    await expect(splitter).toBeFocused()
    await page.reload()
    // 教程跟工作区同一次渲染出来：等到格子里的东西画出来再看它不在。
    await expect(chart(page).getByRole('button', { name: '连接模拟行情' })).toBeVisible()
    await expect(tour).toHaveCount(0)
  })

  await test.step('6. 菜单 › 帮助 › 工作区教程 再看：从第 1 步开始，焦点在「下一步」；Esc 关掉，焦点回到菜单按钮。', async () => {
    const menuButton = page.getByRole('button', { name: '打开菜单' })
    await menuButton.click()
    await page.getByRole('menuitem', { name: '帮助' }).click()
    await page.getByRole('menuitem', { name: '工作区教程' }).click()
    await expect(tour).toContainText('第 1 步，共 3 步')
    await expect(next).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(tour).toHaveCount(0)
    await expect(menuButton).toBeFocused()
  })

  await test.step('7. 教程关着时 F6 不归它：按键照旧交给浏览器（没被 preventDefault）。', async () => {
    await recordKey(page)
    await page.keyboard.press('F6')
    await expect.poll(() => keyPrevented(page)).toBe(false)
  })
})

test('J01 工作区教程不挡工作区：卡片外的 Esc 归工作区，模态窗口开着时 F6 不归它，Tab 不困在卡片里；目标挪了卡片跟着挪，没了停在窗口中间', async ({
  page,
  lane: _lane,
}) => {
  test.setTimeout(60_000)
  const tour = page.getByRole('dialog', { name: '工作区教程' })
  const next = tour.getByRole('button', { name: '下一步' })
  const card = page.locator('.kc-tour-pop')

  await test.step('1. 教程开着、焦点在面板的设置栏里时按 Esc：设置栏关上（它看 defaultPrevented），教程还在第 1 步。', async () => {
    await openApp(page, '/', { tour: true })
    await expect(tour).toContainText('第 1 步，共 3 步')
    await chartBar(page).getByRole('button', { name: '设置', exact: true }).click()
    const dock = page.getByRole('complementary', { name: '设置' })
    await expect(dock).toBeVisible()
    await dock.getByRole('button').first().focus()
    await page.keyboard.press('Escape')
    await expect(dock).toHaveCount(0)
    await expect(tour).toContainText('第 1 步，共 3 步')
  })

  await test.step('2. 设置窗口（模态）开着时按 F6：不归教程，没被 preventDefault，焦点还在窗口里；Esc 关的是窗口，教程还在。', async () => {
    await page.getByRole('button', { name: '打开菜单' }).click()
    await page.getByRole('menuitem', { name: '设置…' }).click()
    const settings = page.getByRole('dialog', { name: '设置' })
    await expect(settings).toBeVisible()
    await expect(page.getByRole('menuitem', { name: '设置…', includeHidden: true })).toHaveCount(0)
    await recordKey(page)
    await page.keyboard.press('F6')
    await expect.poll(() => keyPrevented(page)).toBe(false)
    // 弹窗持有焦点时，教程仍挂在工作区。
    await expect(page.locator('.kc-tour-next')).not.toBeFocused()
    await expect(settings.locator(':focus')).toHaveCount(1)
    await page.keyboard.press('Escape')
    await expect(settings).toHaveCount(0)
    await expect(tour).toContainText('第 1 步，共 3 步')
  })

  await test.step('3. F6 进卡片，焦点在「下一步」（最后一个按钮）；Tab 照文档顺序出卡片，不绕回「跳过」（非模态对话框不困住焦点）。', async () => {
    await page.keyboard.press('F6')
    await expect(next).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(tour.locator(':focus')).toHaveCount(0)
    await expect(tour).toBeVisible()
  })

  await test.step('4. 第 2 步贴第一个格子的联动组色点；往那一格加一个面板，色点往右挪（一行放得下）或连同工具条落到第二行（放不下，#2357），高亮框和卡片一起挪过去。', async () => {
    await next.click()
    await expect(tour).toContainText('第 2 步，共 3 步')
    await expect.poll(() => cardHugsRing(page)).toBe(true)
    const before = (await card.boundingBox())!
    await page.getByRole('button', { name: '新建' }).click()
    await page.getByRole('menuitem', { name: '新面板' }).click()
    await page.getByRole('menuitem', { name: 'Smart Tape', exact: true }).click()
    await expect(page.getByRole('tab', { name: /^Smart Tape/ })).toBeVisible()
    // 页签加工具一行放得下就同一行（色点往右挪），放不下页签独占第一行、色点落到第二行（往下挪一行，32，#2357）：哪种看窗口宽度，卡片挪了就行。
    await expect
      .poll(async () => {
        const now = (await card.boundingBox())!
        return now.x - before.x > 50 || now.y - before.y > 20
      })
      .toBe(true)
    await expect.poll(() => cardHugsRing(page)).toBe(true)
  })

  await test.step('5. 这一步要贴的元素都不在了：不画高亮框，卡片停在窗口水平居中、上三分之一处；窗口变了大小，卡片跟着挪到新窗口的那个位置。', async () => {
    await page.addStyleTag({ content: '.kc-tool-group, .kc-pane .kc-panel-header { display: none !important; }' })
    await expect(page.locator('.kc-tour-ring')).toHaveCount(0)
    // 落点是一个没有大小的点，卡片左上角在它下面隔 6 像素（WorkspaceTour 的 RING_OUTSET + CARD_GAP）。
    const atMiddle = (width: number, height: number) => async () => {
      const box = await card.boundingBox()
      return box !== null && Math.abs(box.x - width / 2) < 1 && Math.abs(box.y - (height / 3 + 6)) < 1
    }
    await expect.poll(atMiddle(1600, 900)).toBe(true)
    await page.setViewportSize({ width: 1200, height: 800 })
    await expect.poll(atMiddle(1200, 800)).toBe(true)
  })
})

test('J01 切换交易复盘后，交易台的图表工具条仍属于图表窗格', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 })
  await openApp(page, '/', { firstScreen: true })
  await expect(page.locator('.kc-topbar .kc-toolbar')).toHaveCount(0)
  const tools = page.locator('.kc-pane-slot[data-panel-kind="chart"] .kc-panel-header .kc-toolbar')
  await expect(tools).toBeVisible()
  await page.getByRole('button', { name: /^交易复盘/ }).click()
  await expect(page.locator('.kc-topbar .kc-toolbar')).toHaveCount(0)
  await page.getByRole('button', { name: '交易台', exact: true }).click()
  await expect(tools).toBeVisible()
})

test('J01 工作区教程在交易首屏上：三步的高亮框各套着它讲的那个元素，卡片贴在框下面', async ({ page, lane: _lane }) => {
  test.setTimeout(60_000)
  const tour = page.getByRole('dialog', { name: '工作区教程' })
  const next = tour.getByRole('button', { name: '下一步' })
  // 框的盒子就是目标的盒子（橙线画在盒子外面），差不到 1 像素。
  const ringFits = async (target: string) => {
    const [ring, box] = await Promise.all([
      page.locator('.kc-tour-ring').boundingBox(),
      page.locator(target).first().boundingBox(),
    ])
    if (!ring || !box) return false
    return [ring.x - box.x, ring.y - box.y, ring.width - box.width, ring.height - box.height].every(
      (delta) => Math.abs(delta) < 1,
    )
  }

  await test.step('1. 无存档打开交易首屏，教程第 1 步框住主图格的头部。', async () => {
    await openApp(page, '/', { tour: true, firstScreen: true })
    await expect(page.getByRole('main').getByRole('region', { name: /^图表/ })).toBeVisible()
    await expect(tour).toContainText('第 1 步，共 3 步')
    await expect(tour.getByRole('heading', { name: '格子与页签' })).toBeVisible()
    await expect.poll(() => ringFits('.kc-pane:has(.kc-chart-plot) .kc-panel-header')).toBe(true)
    await expect.poll(() => cardHugsRing(page)).toBe(true)
    await expect(page.locator('.kc-pane').first().locator('.kc-chart-plot')).toBeVisible()
  })

  await test.step('2. 第 2 步：框套着第一个看得见的联动组色点，卡片贴着框。', async () => {
    await next.click()
    await expect(tour).toContainText('第 2 步，共 3 步')
    await expect.poll(() => ringFits('.kc-tool-group')).toBe(true)
    await expect.poll(() => cardHugsRing(page)).toBe(true)
  })

  await test.step('3. 第 3 步：框套着顶栏的「布局」按钮；「完成」以后框和卡片都没了。', async () => {
    await next.click()
    await expect(tour).toContainText('第 3 步，共 3 步')
    await expect.poll(() => ringFits('.kc-layout-trigger')).toBe(true)
    await expect.poll(() => cardHugsRing(page)).toBe(true)
    await tour.getByRole('button', { name: /^(完成|结束)$/ }).click()
    await expect(tour).toHaveCount(0)
    await expect(page.locator('.kc-tour-ring')).toHaveCount(0)
  })
})

/**
 * 卡片贴着高亮框：在框下面隔 6 像素（框往外占 4、再隔开 2，WorkspaceTour 的 RING_OUTSET + CARD_GAP），左边跟框对齐；
 * 卡片碰到窗口左右边缘时留出 8 像素（EDGE_PADDING）。入场动效放完前卡片有缩放，量到的不对，所以都要 poll。
 */
async function cardHugsRing(page: Page) {
  const [ring, card] = await Promise.all([
    page.locator('.kc-tour-ring').boundingBox(),
    page.locator('.kc-tour-pop').boundingBox(),
  ])
  const viewport = page.viewportSize()
  if (!ring || !card || !viewport) return false
  const left = Math.max(8, Math.min(ring.x, viewport.width - card.width - 8))
  return Math.abs(card.y - (ring.y + ring.height + 6)) < 1 && Math.abs(card.x - left) < 1
}

/** 记下页面里的下一次按键有没有被谁 preventDefault：等这一次按键派发完（所有监听都跑过）再读。 */
async function recordKey(page: Page) {
  await page.evaluate(() => {
    const record = window as Window & { keyPrevented?: boolean }
    delete record.keyPrevented
    window.addEventListener(
      'keydown',
      (event) => {
        setTimeout(() => (record.keyPrevented = event.defaultPrevented))
      },
      { once: true },
    )
  })
}

const keyPrevented = (page: Page) =>
  page.evaluate(() => (window as Window & { keyPrevented?: boolean }).keyPrevented ?? null)

test.describe('数据源只有 K 线', () => {
  // 车道的模拟行情只给 K 线：服务的能力声明如实写缺逐笔、盘口、盘口历史（packages/service/src/dev/lanes.ts），前端没有任何假数据。
  test.use({ barsOnly: true })

  test('J01 第 5 步 数据源只有 K 线时，图表照常能用，订单簿和热力图写明缺什么数据', async ({ page, lane: _lane }) => {
    test.setTimeout(90_000)
    const main = page.getByRole('main')

    await test.step('连上这个数据源，图表画出 K 线。', async () => {
      await openApp(page)
      await chart(page).getByRole('button', { name: '连接模拟行情' }).click()
      await expect(chartBar(page).getByRole('button', { name: /^品种：SIM1USDT-PERP\.SIM/ })).toBeVisible({
        timeout: 20_000,
      })
      await expect(chart(page).getByRole('group', { name: 'SIM1USDT.P 图表' })).toContainText(/最新一根.*现价 \d/)
      // 画布上有背景以外的像素：以画布角上的颜色当背景，数不一样的像素。
      await expect
        .poll(
          () =>
            page.evaluate(() => {
              const canvas = document.querySelector<HTMLCanvasElement>('.kc-live-chart canvas')
              if (!canvas || canvas.width === 0) return 0
              const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height)
              let ink = 0
              for (let at = 4; at < data.length; at += 4)
                if (data[at] !== data[0] || data[at + 1] !== data[1] || data[at + 2] !== data[2]) ink++
              return ink
            }),
          { timeout: 20_000 },
        )
        .toBeGreaterThan(500)
    })

    await test.step('市场深度写「不支持」和缺什么。', async () => {
      // 旧布局存档的右下格是市场深度，跟图表同一个联动组 A。
      const depth = main.getByRole('region', { name: /^市场深度 SIM1USDT\.P/ })
      await expect(depth).toContainText('不支持')
      await expect(depth).toContainText('这个数据源不提供订单簿或逐笔')
      await expect(depth).toContainText('服务说：这个模拟数据源只提供 K 线')
    })

    await test.step('热力图写「不支持」和缺什么。', async () => {
      await page.getByRole('button', { name: '新建' }).click()
      await page.getByRole('menuitem', { name: '新面板' }).click()
      await page.getByRole('menuitem', { name: '热力图', exact: true }).click()
      // 新开的热力图跟着当前页签（图表）进联动组 A，直接看同一个品种，不用再手动接。
      const heatmap = main.getByRole('region', { name: /^热力图 SIM1USDT\.P/ })
      await expect(heatmap).toContainText('不支持')
      await expect(heatmap).toContainText('这个数据源不提供订单簿')
      await expect(heatmap).toContainText('服务说：这个模拟数据源只提供 K 线')
    })
  })
})

test('J01 上下分割线可拖至只留表头并反向展开', async ({ page, lane: _lane }) => {
  await page.setViewportSize({ width: 1746, height: 866 })
  await openAndConnect(page)
  const dividers = page.getByRole('separator', { name: '调整上下分割线' })
  const branch = page.locator('.kc-split-column').first()
  const upper = branch.locator(':scope > .kc-split-child').first()
  const drag = async (grip: Locator, to: number) => {
    const rect = (await grip.boundingBox())!
    const x = rect.x + rect.width / 2
    await page.mouse.move(x, rect.y + rect.height / 2)
    await page.mouse.down()
    await page.mouse.move(x, to, { steps: 8 })
    await page.mouse.up()
  }
  const height = async (el: Locator) => (await el.boundingBox())!.height
  const head = upper.locator('.kc-panel-header').first()
  await expect(head).toBeVisible()
  const initial = await height(upper)
  await drag(dividers.first(), 0)
  await expect.poll(async () => Math.abs((await height(upper)) - (await height(head)))).toBeLessThan(1)
  await page.reload()
  await expect(head).toBeVisible()
  await expect.poll(async () => Math.abs((await height(upper)) - (await height(head)))).toBeLessThan(1)
  await drag(dividers.first(), (await upper.boundingBox())!.y + initial)
  await expect.poll(() => height(upper)).toBeGreaterThan(initial / 2)
  const lower = page.locator('.kc-split-column').last().locator(':scope > .kc-split-child').last()
  const initialLower = await height(lower)
  await drag(dividers.last(), 865)
  await expect
    .poll(async () => Math.abs((await height(lower)) - (await height(lower.locator('.kc-panel-header').first()))))
    .toBeLessThan(1)
  await dividers.last().press('Enter')
  await expect.poll(() => height(lower)).toBeGreaterThan(initialLower / 2)
})
