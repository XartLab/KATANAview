// SPDX-License-Identifier: AGPL-3.0-only
import type { Page } from '@playwright/test'
import { chart, expect, openAndConnect, test } from './app'
import { openApp } from '../enter-app'

// J01 第一次打开到看见行情（docs/product/journeys.md）：参考 OpenMarket、TradingView 一打开就有数据，ATAS 的连接窗口。
// 全新浏览器打开，首屏是监控（#2355）：运行中心、收件箱、仓位订单账户页签、一张小图表，图表格里摆着连接入口，一键连上模拟行情；
// 新建菜单里监控、交易排最前，恢复默认布局回到监控；要交易布局从模板新建；再从菜单进训练场。其余用例从旧的交易布局存档起（e2e/enter-app.ts）。
// 断言的都是用户看到的：首屏的按钮、面板标题里的品种、表里的行、面板里没有空态、训练页上的标识。

test('J01 第一次打开：首屏是监控，连上行情图表有数；新建菜单与恢复默认布局', async ({ page, lane }) => {
  void lane
  test.setTimeout(120_000)
  const main = page.getByRole('main')

  await test.step('1. 用全新的浏览器打开：首屏四格，运行中心、收件箱、仓位订单账户页签、一张小图表；收件箱的空态是一行，没有样本数据。', async () => {
    await openApp(page, '/', { firstScreen: true })
    await expect(main.getByRole('region', { name: /^运行中心/ })).toBeVisible()
    await expect(main.getByRole('region', { name: /^收件箱/ })).toBeVisible()
    await expect(main.getByRole('region', { name: /^仓位/ })).toBeVisible()
    await expect(main.getByRole('region', { name: /^图表/ })).toBeVisible()
    await expect(main.getByRole('region', { name: /^收件箱/ })).toContainText('还没有新消息')
    // 仓位、订单、账户是同一格里的三个页签；交易布局的盘口、自选、品种详情不在首屏。
    await expect(main.getByRole('tablist', { name: '格子内的面板' }).getByRole('tab')).toHaveText([
      /^仓位/,
      /^订单/,
      /^账户/,
    ])
    await expect(main.getByRole('region', { name: /^(市场深度|自选|品种详情)/ })).toHaveCount(0)
    // 小图表自己带着「连接」入口，不用进菜单找。
    await expect(chart(page).getByRole('button', { name: '连接模拟行情' })).toBeVisible()
  })

  await test.step('1b. 运行中心像概览不像设置页：引擎没起只是一行灰字（带「怎么启动」的链接），没有停止钮，也没有通知渠道的表单；急停常驻在运行中心头上。', async () => {
    const run = main.getByRole('region', { name: /^运行中心/ })
    // 引擎没起不是故障：一行灰字，带「怎么启动」的链接，一屏内看得到，没有停止钮。
    await expect(run.getByText(/^引擎没在运行 ·/).first()).toBeInViewport()
    await expect(run.getByRole('link', { name: '怎么启动' })).toHaveAttribute('href', /docs\/user\/engine\.md/)
    await expect(run.getByRole('button', { name: '停止引擎' })).toHaveCount(0)
    // 同一件事不在底部再摆一块大卡：没有 ENGINE 卡，也没有 python 命令（命令只在链到的文档里）。
    await expect(run.getByText('katana.py')).toHaveCount(0)
    await expect(run.getByText('引擎没在运行')).toHaveCount(1)
    // 急停常驻（它调全局 risk.estop()，不只停实例），监控读不到时也在；通知渠道的表单不在正文里（在「设置」的对话框里）。
    await expect(run.getByRole('button', { name: '急停' })).toBeVisible()
    await expect(run.getByRole('button', { name: '保存渠道' })).toHaveCount(0)
    await expect(run.getByRole('textbox', { name: '渠道地址' })).toHaveCount(0)
  })

  await test.step('2. 一键连上模拟行情：小图表打开第一个品种，画出 K 线；仓位页签跟图表在同一个联动组 A。', async () => {
    await chart(page).getByRole('button', { name: '连接模拟行情' }).click()
    await expect(chart(page).getByRole('button', { name: /^品种：SIM1USDT-PERP\.SIM/ })).toBeVisible({
      timeout: 20_000,
    })
    await expect(chart(page).getByRole('group', { name: 'SIM1USDT.P 图表' })).toContainText(/最新一根.*现价 \d/)
    await expect(main.getByRole('region', { name: /^仓位/ }).getByRole('button', { name: '联动组 A' })).toBeVisible()
  })

  await test.step('3. 新建 › 从模板新建：监控、交易排在最前（按任务命名）。', async () => {
    await page.getByRole('button', { name: '新建', exact: true }).click()
    await page.getByRole('menuitem', { name: /^从模板新建/ }).click()
    const items = page.getByRole('menu', { name: '从模板新建' }).getByRole('menuitem')
    await expect(items.nth(0)).toHaveText('监控')
    await expect(items.nth(1)).toHaveText('交易')
    await expect(items.filter({ hasText: /^A 股复盘$/ })).toHaveCount(1)
    await expect(items.filter({ hasText: /^A 股盘面$/ })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
  })

  await test.step('4. 关掉收件箱格，再「恢复默认布局」：回到监控，收件箱回来。', async () => {
    await main
      .getByRole('region', { name: /^收件箱/ })
      .getByRole('button', { name: '关闭', exact: true })
      .click()
    await expect(main.getByRole('region', { name: /^收件箱/ })).toHaveCount(0)
    await page.getByRole('navigation', { name: '工作区' }).getByRole('link').first().click({ button: 'right' })
    await page.getByRole('menuitem', { name: '恢复默认布局…' }).click()
    await page
      .getByRole('dialog', { name: '恢复默认布局' })
      .getByRole('button', { name: '恢复默认布局', exact: true })
      .click()
    await expect(main.getByRole('region', { name: /^收件箱/ })).toBeVisible()
    await expect(main.getByRole('region', { name: /^运行中心/ })).toBeVisible()
    await expect(main.getByRole('region', { name: /^(市场深度|自选)/ })).toHaveCount(0)
  })

  await test.step('5. 要交易布局：新建 › 从模板新建 › 交易，图表、自选、市场深度都有内容；账户在页签里。', async () => {
    await page.getByRole('button', { name: '新建', exact: true }).click()
    await page.getByRole('menuitem', { name: /^从模板新建/ }).click()
    await page.getByRole('menu', { name: '从模板新建' }).getByRole('menuitem', { name: '交易', exact: true }).click()
    const watchlist = main.getByRole('region', { name: /^自选/ })
    await expect(watchlist.getByRole('row').filter({ hasText: 'SIM2USDT' })).toBeVisible({ timeout: 20_000 })
    expect(await watchlist.getByRole('row').count()).toBeGreaterThan(5)
    // 新工作区的联动组还没有品种（不放样本品种）：点自选里一行，整个工作区一起看它；市场深度在右下，跟图表看同一个品种（联动组 A）。
    await watchlist.getByRole('row').filter({ hasText: 'SIM1USDT' }).click()
    await expect(main.getByRole('region', { name: /^市场深度 SIM1USDT\.P/ })).toBeVisible()
    const tabs = main.getByRole('tablist', { name: '格子内的面板' })
    await expect(tabs.getByRole('tab')).toHaveText([/^市场深度/, /^仓位/, /^订单/, /^账户/])
    await tabs.getByRole('tab', { name: /^账户/ }).click()
    await expect(main.getByRole('region', { name: /^账户/ })).toBeVisible()
  })

  await test.step('6. 能主动进训练场，页面标着「合成行情」。', async () => {
    await page.getByRole('button', { name: '打开菜单' }).click()
    await page.getByRole('menuitem', { name: '帮助' }).click()
    await page.getByRole('menuitem', { name: /^训练场/ }).click()
    await expect(page).toHaveURL(/\/training\//)
    await expect(page.getByRole('note')).toContainText('合成行情')
  })
})

test('J01 交易布局起步：图表、自选、市场深度都有内容；账户在页签里', async ({ page, lane }) => {
  void lane
  test.setTimeout(90_000)
  const main = page.getByRole('main')
  await openApp(page)
  await chart(page).getByRole('button', { name: '连接模拟行情' }).click()
  await expect(chart(page).getByRole('button', { name: /^品种：SIM1USDT-PERP\.SIM/ })).toBeVisible({
    timeout: 20_000,
  })
  const watchlist = main.getByRole('region', { name: /^自选/ })
  await expect(watchlist.getByRole('row').filter({ hasText: 'SIM2USDT' })).toBeVisible()
  await expect(main.getByRole('region', { name: /^市场深度 SIM1USDT\.P/ })).toBeVisible()
  // 运行中心、磁带、市场统计不在这个布局里，用户从目录里加。
  await expect(main.getByRole('region', { name: /^(运行中心|Smart Tape|市场统计)/ })).toHaveCount(0)
})

test('J01 新开的面板跟着联动组看同一个品种', async ({ page, lane }) => {
  void lane
  await openAndConnect(page)
  await expect(chart(page).getByRole('button', { name: /^品种：SIM1USDT-PERP\.SIM/ })).toBeVisible()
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
  lane,
}) => {
  void lane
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
  lane,
}) => {
  void lane
  test.setTimeout(60_000)
  const tour = page.getByRole('dialog', { name: '工作区教程' })
  const next = tour.getByRole('button', { name: '下一步' })
  const card = page.locator('.kc-tour-pop')

  await test.step('1. 教程开着、焦点在面板的设置栏里时按 Esc：设置栏关上（它看 defaultPrevented），教程还在第 1 步。', async () => {
    await openApp(page, '/', { tour: true })
    await expect(tour).toContainText('第 1 步，共 3 步')
    await chart(page).getByRole('button', { name: '设置', exact: true }).click()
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
    await recordKey(page)
    await page.keyboard.press('F6')
    await expect.poll(() => keyPrevented(page)).toBe(false)
    // 模态窗口把卡片的按钮标成了 aria-hidden，按角色找不到，按类名找。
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

test('J01 工作区教程在真首屏（监控）上：三步的高亮框各套着它讲的那个元素，卡片贴在框下面', async ({ page, lane }) => {
  void lane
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

  await test.step('1. 不放存档、直接是新用户的首屏：左上是运行中心；教程停在第 1 步，框套着第一个格子（运行中心）的头部。', async () => {
    await openApp(page, '/', { tour: true, firstScreen: true })
    await expect(page.getByRole('main').getByRole('region', { name: /^运行中心/ })).toBeVisible()
    await expect(tour).toContainText('第 1 步，共 3 步')
    await expect(tour.getByRole('heading', { name: '格子与页签' })).toBeVisible()
    await expect.poll(() => ringFits('.kc-pane .kc-panel-header')).toBe(true)
    await expect.poll(() => cardHugsRing(page)).toBe(true)
    // 第一个格子的头部是运行中心的，不是图表的。
    await expect(page.locator('.kc-pane .kc-panel-header').first()).toContainText('运行中心')
  })

  await test.step('2. 第 2 步：框套着第一个看得见的联动组色点（监控首屏里是仓位那一格工具条最左边），卡片贴着框。', async () => {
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
 * 框贴着窗口左边时卡片被推到离窗口边 8 像素（EDGE_PADDING）。入场动效放完前卡片有缩放，量到的不对，所以都要 poll。
 */
async function cardHugsRing(page: Page) {
  const [ring, card] = await Promise.all([
    page.locator('.kc-tour-ring').boundingBox(),
    page.locator('.kc-tour-pop').boundingBox(),
  ])
  if (!ring || !card) return false
  return Math.abs(card.y - (ring.y + ring.height + 6)) < 1 && Math.abs(card.x - Math.max(ring.x, 8)) < 1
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

  test('J01 第 5 步 数据源只有 K 线时，图表照常能用，订单簿和热力图写明缺什么数据', async ({ page, lane }) => {
    void lane
    test.setTimeout(90_000)
    const main = page.getByRole('main')

    await test.step('连上这个数据源，图表画出 K 线。', async () => {
      await openApp(page)
      await chart(page).getByRole('button', { name: '连接模拟行情' }).click()
      await expect(chart(page).getByRole('button', { name: /^品种：SIM1USDT-PERP\.SIM/ })).toBeVisible({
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
      // 默认工作区右下就是市场深度，跟图表同一个联动组 A。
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
