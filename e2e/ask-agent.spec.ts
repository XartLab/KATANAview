// SPDX-License-Identifier: AGPL-3.0-only
import type { Locator, Page } from '@playwright/test'
import { chart, expect, openAndConnect, test } from './journeys/app'
import { menuSettled } from './menu-settled'

// 问 Agent（#786）：图表、交易表、日志的右键与 Ctrl+I 把选中的东西写成一段话放进 Agent 对话的输入框，不自动发送。
// 走完整界面（根目录的开发服务器），接开发版里的模拟 Agent；断言用户看到的：对话面板、输入框里的字、有没有发出去、焦点和光标在哪。

const chatInput = (page: Page) => page.getByRole('textbox', { name: '给 Agent 的话' })
const chartMenu = (page: Page) => page.getByRole('menu', { name: '图表菜单' })
/** 对话、交易表、日志都加在图表同一格里叠成标签：回到图表那一页（这一格的标签里不是这几个的第一个；别的格子的标签不算）。 */
const showChart = (page: Page) =>
  page
    .getByRole('tablist')
    .filter({ has: page.getByRole('tab', { name: /^(会话|交易|日志)/ }) })
    .getByRole('tab')
    .filter({ hasNotText: /^(会话|交易|日志)/ })
    .first()
    .click()
const showTrades = (page: Page) => page.getByRole('tab', { name: /^交易/ }).click()
const connections = (page: Page) => page.getByRole('dialog', { name: '连接' })

/** 先在图上指着一根柱（鼠标停在绘图区正中），再右键它，点菜单里的「问 Agent」。 */
async function askFromChart(page: Page) {
  const box = (await chart(page).locator('.kc-chart-plot').boundingBox())!
  const x = box.x + box.width * 0.5
  const y = box.y + box.height * 0.4
  await page.mouse.move(x, y)
  await page.mouse.move(x + 2, y)
  await page.mouse.click(x + 2, y, { button: 'right' })
  await menuSettled(chartMenu(page))
  await chartMenu(page).getByRole('menuitem', { name: '问 Agent' }).click()
}

/** 没连 Agent 时点「问 Agent」打开连接窗的 Agent 一栏；这里顺手把模拟 Agent 连上、关掉窗口。 */
async function connectSimAgent(page: Page) {
  await askFromChart(page)
  await expect(connections(page)).toBeVisible()
  await connections(page).getByRole('button', { name: '连接 模拟 Agent' }).click()
  await expect(connections(page).getByRole('button', { name: '断开 模拟 Agent' })).toBeVisible()
  await connections(page).getByRole('button', { name: '关闭连接' }).click()
  await expect(connections(page)).toHaveCount(0)
}

/** 时区尾巴：本地时区在 UTC 时写「UTC」，别处写「UTC+8」。 */
const ZONE = String.raw`UTC(?:[+-]\d{1,2}(?::\d{2})?)?`

async function addPanel(page: Page, group: string, name: string) {
  await page.getByRole('button', { name: '新建', exact: true }).click()
  await page.getByRole('menuitem', { name: /^新面板/ }).hover()
  await page.getByRole('menuitem', { name: new RegExp(`^${group}`) }).hover()
  await page.getByRole('menuitem', { name, exact: true }).click()
}

/** 输入框里的字和光标：{ text, caretAtEnd }。 */
const composer = (input: Locator) =>
  input.evaluate((element) => {
    const area = element as HTMLTextAreaElement
    return {
      text: area.value,
      caretAtEnd: area.selectionStart === area.value.length && area.selectionEnd === area.value.length,
    }
  })

test.describe('图表', () => {
  test('没连 Agent：菜单项照样在，点了打开连接里的 Agent 一栏，不报错', async ({ page, lane }) => {
    void lane
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await openAndConnect(page)
    await askFromChart(page)
    await expect(connections(page)).toBeVisible()
    await expect(
      connections(page).getByRole('navigation', { name: '连接分类' }).getByRole('button', { name: 'Agent' }),
    ).toHaveAttribute('aria-current', 'true')
    await expect(connections(page).getByRole('list', { name: '对话面板的 Agent' })).toBeVisible()
    // 没有开对话面板，也没有错误。
    await expect(chatInput(page)).toHaveCount(0)
    expect(errors).toEqual([])
  })

  test('右键一根 K 线：对话面板打开，输入框里是这根的开收时间与收盘价，没有发出去，焦点在输入框、光标在末尾', async ({
    page,
    lane,
  }, testInfo) => {
    void lane
    await openAndConnect(page)
    await connectSimAgent(page)

    // 鼠标停在这根柱上时，图例里写着它的开高低收：右键之后输入框里要是同一根。
    const box = (await chart(page).locator('.kc-chart-plot').boundingBox())!
    const x = box.x + box.width * 0.5
    const y = box.y + box.height * 0.4
    await page.mouse.move(x, y)
    await page.mouse.move(x + 2, y)
    const legend = chart(page).locator('.kc-legend-kv.is-value')
    const legendValue = async (index: number) => (await legend.nth(index).innerText()).replace(/\D*([\d,.]+)$/, '$1')
    const legendNow = async () => [
      await legendValue(0),
      await legendValue(1),
      await legendValue(2),
      await legendValue(3),
    ]
    // 图例的读数按帧合并（#1417）：移动鼠标后它还停在上一根（x 和 x+2 可能跨在两根柱的边上），读到连着两次一样才是指针这一根。
    let before = await legendNow()
    await expect
      .poll(async () => {
        await page.waitForTimeout(100)
        const now = await legendNow()
        const same = now.join('|') === before.join('|')
        before = now
        return same
      })
      .toBe(true)
    const [open, high, low, close] = before
    await page.mouse.click(x + 2, y, { button: 'right' })
    await expect(chartMenu(page)).toBeVisible()
    await menuSettled(chartMenu(page))
    await testInfo.attach('图表右键菜单里的问 Agent', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await chartMenu(page).getByRole('menuitem', { name: '问 Agent' }).click()

    const input = chatInput(page)
    await expect(input).toBeVisible()
    await expect(input).toBeFocused()
    await expect
      .poll(async () => (await composer(input)).text)
      .toMatch(
        new RegExp(
          String.raw`^\[图表\] \S+ \S+ · \d{4}-\d\d-\d\d \d\d:\d\d–(?:\d{4}-\d\d-\d\d )?\d\d:\d\d（${ZONE}）\n`,
        ),
      )
    const { text, caretAtEnd } = await composer(input)
    const lines = text.split('\n')
    expect(lines).toHaveLength(3)
    expect(lines[1]).toContain(`开 ${open} 高 ${high} 低 ${low} 收 ${close} 量 `)
    expect(lines[2]).toMatch(/^可见范围：\d{4}-\d\d-\d\d \d\d:\d\d – \d{4}-\d\d-\d\d \d\d:\d\d$/)
    // 光标在末尾，焦点在输入框里（回车才发）。
    expect(caretAtEnd).toBe(true)
    // 没有发出去：对话里没有用户的话，欢迎页还在，发送钮是可点的。
    await expect(page.locator('.kc-chat-user')).toHaveCount(0)
    await expect(page.getByRole('heading', { name: '问 模拟 Agent 点什么' })).toBeVisible()
    await expect(page.getByRole('button', { name: '发送' })).toBeEnabled()
    await testInfo.attach('放进输入框的摘要', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('已有会话时再问：新开会话，旧的话不显示，输入框里是新的摘要', async ({ page, lane }) => {
    void lane
    await openAndConnect(page)
    await connectSimAgent(page)
    await askFromChart(page)
    await expect(chatInput(page)).toBeFocused()
    // 先聊一句，让面板里有一个带消息的会话。
    await chatInput(page).fill('先说一句旧的话')
    await page.keyboard.press('Enter')
    await expect(page.locator('.kc-chat-user')).toHaveText('先说一句旧的话')
    await expect(page.getByRole('button', { name: '发送' })).toBeVisible({ timeout: 15_000 })

    // 回到图表那一页（对话面板和图表在同一格里叠成标签），再问一次。
    await showChart(page)
    await askFromChart(page)
    const input = chatInput(page)
    await expect(input).toBeFocused()
    await expect.poll(async () => (await composer(input)).text).toMatch(/^\[图表\] /)
    await expect(page.locator('.kc-chat-user')).toHaveCount(0)
    await expect(page.getByText('先说一句旧的话')).toHaveCount(0)
    await expect(page.getByRole('heading', { name: '问 模拟 Agent 点什么' })).toBeVisible()
    expect((await composer(input)).caretAtEnd).toBe(true)
  })

  // 对话面板一直挂着（在图表旁边另一格、看得见）时再问：这时「清掉旧会话留下的字」和「放进新摘要」在同一次渲染里先后办，
  // 顺序反了摘要就被清掉。叠成标签的那条走的是重新挂载，碰不到这个顺序。
  test('对话面板一直开在旁边一格时再问：旧的话不显示，输入框里是新摘要', async ({ page, lane }) => {
    void lane
    // 脚本 Agent 的「改面板」设成先问（跟在设置里选是同一份数据）：它交的工作区先试穿，接受了才算。
    await page.context().addInitScript((key) => {
      if (location.protocol !== 'http:' || localStorage.getItem(key) !== null) return
      const grant = { name: 'e2e', kind: 'script', levels: { panels: 'ask' }, scope: 'all', createdAt: 1 }
      localStorage.setItem(key, JSON.stringify({ agentPermissions: { version: 1, agents: { 'script:e2e': grant } } }))
    }, 'katana.console.prefs.v1')
    await openAndConnect(page)
    const symbol = await page.evaluate(
      () => window.katana!.connect({ kind: 'script', name: 'e2e' }).describe().workspaces[0].panes[0].widgets[0].symbol,
    )
    const placed = await page.evaluate(
      (code) =>
        window.katana!.connect({ kind: 'script', name: 'e2e' }).setWorkspace({
          name: '问 Agent',
          layout: {
            split: 'row',
            children: [{ panels: [{ kind: 'chart', symbol: code! }] }, { panels: [{ kind: 'aliceSession' }] }],
          },
        }),
      symbol,
    )
    expect(placed, JSON.stringify(placed)).toMatchObject({ ok: true, status: 'trial' })
    await page.getByRole('region', { name: 'Agent 试穿' }).getByRole('button', { name: '接受' }).click()
    await expect(page.locator('.kc-pane')).toHaveCount(2)
    await expect(chart(page).getByRole('button', { name: /^品种：/ })).toBeVisible({ timeout: 20_000 })

    await connectSimAgent(page)
    await askFromChart(page)
    await expect(chatInput(page)).toBeFocused()
    await chatInput(page).fill('先说一句旧的话')
    await page.keyboard.press('Enter')
    await expect(page.locator('.kc-chat-user')).toHaveText('先说一句旧的话')
    await expect(page.getByRole('button', { name: '发送' })).toBeVisible({ timeout: 15_000 })
    // 再在输入框里留一句没发的话：新会话要把它清掉，换成摘要。
    await chatInput(page).fill('没发出去的草稿')

    await askFromChart(page)
    const input = chatInput(page)
    await expect(input).toBeFocused()
    await expect.poll(async () => (await composer(input)).text).toMatch(/^\[图表\] /)
    expect((await composer(input)).text).not.toContain('没发出去的草稿')
    await expect(page.locator('.kc-chat-user')).toHaveCount(0)
    await expect(page.getByText('先说一句旧的话')).toHaveCount(0)
    expect((await composer(input)).caretAtEnd).toBe(true)
  })

  test('顶栏的「问 Agent」胶囊：没连 Agent 时回车打开连接窗的 Agent 一栏，写的那句话留在输入框里', async ({
    page,
    lane,
  }) => {
    void lane
    await openAndConnect(page)
    const capsule = page.getByRole('button', { name: '唤起 Agent' })
    const box = page.getByRole('dialog', { name: '给 Agent 的一句话' })
    const words = box.getByRole('textbox', { name: '给 Agent 的一句话' })
    await capsule.click()
    await words.fill('自选里今天谁最强')
    await page.keyboard.press('Enter')
    // 浮层收起，去了连接窗；这句话没有交给谁。
    await expect(box).toHaveCount(0)
    await expect(page.getByRole('dialog', { name: /连接/ })).toBeVisible()
    await expect(page.locator('.kc-chat-user')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog', { name: /连接/ })).toHaveCount(0)
    // 再点胶囊：刚才写的还在，不用重打。
    await capsule.click()
    await expect(words).toHaveValue('自选里今天谁最强')
  })

  test('顶栏的「问 Agent」胶囊：点它从胶囊处展开输入框，写一句回车，对话面板打开并把这句话发出去；Ctrl+J 也能唤起、再按收起', async ({
    page,
    lane,
  }) => {
    void lane
    await openAndConnect(page)
    await connectSimAgent(page)
    await expect(chatInput(page)).toHaveCount(0)
    const capsule = page.getByRole('button', { name: '唤起 Agent' })
    const box = page.getByRole('dialog', { name: '给 Agent 的一句话' })
    const words = box.getByRole('textbox', { name: '给 Agent 的一句话' })
    // 圆钮：只有琥珀色的图标，28px 见方，名字与键位在悬停提示里（用户 2026-11-12：带字的胶囊太占排版）。
    await expect(capsule).toHaveText('')
    await expect(capsule).toHaveAttribute('title', /Agent（Ctrl\+J）/)
    expect(Math.round((await capsule.boundingBox())!.width)).toBe(28)
    // 琥珀色取当前主题的 --signal-amber（Graphite 与 Console 两套值不同，#1776），不写死。
    const amber = await page.evaluate(() => {
      const probe = document.createElement('span')
      probe.style.color = 'var(--signal-amber)'
      document.body.append(probe)
      const color = getComputedStyle(probe).color
      probe.remove()
      return color
    })
    await expect(capsule.locator('svg')).toHaveCSS('color', amber)
    await expect(box).toHaveCount(0)

    // 点胶囊：输入框从胶囊下面展开，右边跟胶囊对齐，焦点直接在输入框里。
    await capsule.click()
    await expect(box).toBeVisible()
    await expect(words).toBeFocused()
    await expect
      .poll(() => box.evaluate((el) => getComputedStyle(el).transform))
      .toMatch(/^(none|matrix\(1, 0, 0, 1, 0, 0\))$/)
    const [capsuleBox, popupBox] = await Promise.all([capsule.boundingBox(), box.boundingBox()])
    expect(popupBox!.y).toBeGreaterThanOrEqual(capsuleBox!.y + capsuleBox!.height)
    expect(Math.abs(popupBox!.x + popupBox!.width - (capsuleBox!.x + capsuleBox!.width))).toBeLessThanOrEqual(1)
    // 1.75 倍缩放下边界落在小数像素上，量出来不是整 420（#1773 的 CI：dpr-1.75 红），按取整比。
    expect(Math.round(popupBox!.width)).toBe(420)

    // 写一句、回车：浮层收起，对话面板打开，这句话已经发出去了（不用再按一次回车），第一句照例有光环。
    await words.fill('自选里今天谁最强')
    await page.keyboard.press('Enter')
    await expect(box).toHaveCount(0)
    await expect(page.locator('.kc-chat-user')).toHaveText('自选里今天谁最强')
    await expect(page.locator('.kc-chat-halo')).toHaveCount(1)
    await expect(chatInput(page)).toHaveValue('')

    // Ctrl+J：再唤起，输入框是空的；再按一次收起。
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.keyboard.press('Control+j')
    await expect(box).toBeVisible()
    await expect(words).toHaveValue('')
    await page.keyboard.press('Control+j')
    await expect(box).toHaveCount(0)
  })

  test('焦点在页面别处（没有可取的东西）按 Ctrl+I：只打开对话面板，输入框是空的', async ({ page, lane }) => {
    void lane
    await openAndConnect(page)
    await connectSimAgent(page)
    await expect(chatInput(page)).toHaveCount(0)
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.keyboard.press('Control+i')
    await expect(chatInput(page)).toBeVisible()
    await expect(chatInput(page)).toHaveValue('')
  })

  test('Ctrl+I：图表聚焦时按下去是「问 Agent」；焦点在对话输入框里（文字输入框）时不触发，不打断打字', async ({
    page,
    lane,
  }) => {
    void lane
    await openAndConnect(page)
    await connectSimAgent(page)
    await askFromChart(page)
    await expect(chatInput(page)).toBeFocused()
    // 记下每次按键到了窗口上时有没有被拦下（应用的监听先挂，这里后挂，看到的是它们办完之后的样子）。
    await page.evaluate(() => {
      const seen: boolean[] = []
      Object.assign(window, { seenPrevented: seen })
      window.addEventListener('keydown', (event) => {
        if (event.ctrlKey && event.key.toLowerCase() === 'i') seen.push(event.defaultPrevented)
      })
    })
    const input = chatInput(page)
    await input.fill('写到一半的字')
    await input.press('Control+i')
    // 对话输入框里：没拦、字还在、光标没被抢。
    expect(await page.evaluate(() => (window as unknown as { seenPrevented: boolean[] }).seenPrevented)).toEqual([
      false,
    ])
    await expect(input).toHaveValue('写到一半的字')
    await expect(input).toBeFocused()

    // 回到图表，鼠标停在一根柱上，焦点在绘图区：按 Ctrl+I，是「问 Agent」，被拦下。
    await showChart(page)
    const plot = chart(page).locator('.kc-chart-plot')
    const box = (await plot.boundingBox())!
    await plot.focus()
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.4)
    await page.mouse.move(box.x + box.width * 0.5 + 2, box.y + box.height * 0.4)
    await page.keyboard.press('Control+i')
    expect(await page.evaluate(() => (window as unknown as { seenPrevented: boolean[] }).seenPrevented)).toEqual([
      false,
      true,
    ])
    await expect(input).toBeFocused()
    await expect.poll(async () => (await composer(input)).text).toMatch(/^\[图表\] /)
  })
})

test.describe('交易表', () => {
  // 浏览器的时区固定在东八区：摘要里的时间要按显示时区（本地）写，并标明 UTC+8。
  test.use({ timezoneId: 'Asia/Shanghai' })

  test('选中一行按 Ctrl+I：输入框里是那一笔；什么都没选中只打开对话面板', async ({ page, lane }, testInfo) => {
    void lane
    test.setTimeout(120_000)
    await openAndConnect(page)
    await connectSimAgent(page)
    await addPanel(page, '表格', '交易')
    const trades = page.getByRole('region', { name: /^交易/ })
    // 导入两笔成交（币安 U 本位永续的导出样子）
    const csv = [
      'Date(UTC),Symbol,Side,Price,Quantity,Fee,Fee Coin',
      '2026-10-07 00:01:00,BTCUSDT,BUY,100,1,0.04,USDT',
      '2026-10-07 00:05:00,BTCUSDT,SELL,101,1,0.04,USDT',
    ].join('\n')
    await trades
      .getByRole('button', { name: /^导入 CSV/ })
      .first()
      .click()
    const dialog = page.getByRole('dialog', { name: '导入 CSV' })
    await dialog
      .getByLabel('选择 CSV 文件')
      .setInputFiles({ name: 'k.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) })
    await dialog.getByLabel('账户名').fill('文件导入')
    await dialog.getByRole('button', { name: /^导入 \d+ 笔$/ }).click()
    await expect(dialog).toContainText('新增 2 笔')
    await dialog.getByRole('button', { name: '关闭', exact: true }).click()

    const rows = trades
      .getByRole('grid')
      .getByRole('row')
      .filter({ has: page.getByRole('gridcell') })
    await expect(rows).toHaveCount(2)
    // 什么都没选中：表获得焦点按 Ctrl+I，只打开对话面板（空的输入框），不写任何摘要。
    await trades.getByRole('grid').focus()
    await page.keyboard.press('Control+i')
    await expect(chatInput(page)).toBeVisible()
    await expect(chatInput(page)).toHaveValue('')
    await showTrades(page)
    // 默认按时间倒序：第一行是卖出那一笔。点一下选中它，按 Ctrl+I。
    await rows.first().click()
    await page.keyboard.press('Control+i')
    const input = chatInput(page)
    await expect(input).toBeFocused()
    await expect
      .poll(async () => (await composer(input)).text)
      .toBe(
        [
          '[交易] 卖出 BTCUSDT.P · 数量 1 BTC · 价格 101 USDT',
          '时间 2026-10-07 08:05:00（UTC+8） · 来源 导入 · 账户 文件导入',
        ].join('\n'),
      )
    expect((await composer(input)).caretAtEnd).toBe(true)
    await expect(page.locator('.kc-chat-user')).toHaveCount(0)
    await testInfo.attach('交易表 Ctrl+I', { body: await page.screenshot(), contentType: 'image/png' })

    // 右键另一行 › 问 Agent：输入框换成那一笔（买入）。
    await showTrades(page)
    await rows.nth(1).click({ button: 'right' })
    await page.getByRole('menu', { name: '交易表菜单' }).getByRole('menuitem', { name: '问 Agent' }).click()
    await expect
      .poll(async () => (await composer(input)).text)
      .toContain('[交易] 买入 BTCUSDT.P · 数量 1 BTC · 价格 100 USDT')
  })
})

test.describe('日志', () => {
  test('右键一行 › 问 Agent：输入框里是那一条的级别、来源、时间和正文', async ({ page, lane }, testInfo) => {
    void lane
    await openAndConnect(page)
    await connectSimAgent(page)
    await addPanel(page, '工具', '日志')
    const logs = page.getByRole('region', { name: /^日志/ })
    const row = logs
      .getByRole('row')
      .filter({ has: page.getByRole('cell') })
      .first()
    await expect(row).toBeVisible()
    const message = (await row.getByRole('cell').nth(2).innerText()).replace(/^[^：]*：\s*/, '').trim()
    await row.click({ button: 'right' })
    await expect(page.getByRole('menu', { name: '日志菜单' })).toBeVisible()
    await menuSettled(page.getByRole('menu', { name: '日志菜单' }))
    await testInfo.attach('日志右键菜单里的问 Agent', { body: await page.screenshot(), contentType: 'image/png' })
    await page.getByRole('menu', { name: '日志菜单' }).getByRole('menuitem', { name: '问 Agent' }).click()
    const input = chatInput(page)
    await expect(input).toBeFocused()
    await expect
      .poll(async () => (await composer(input)).text)
      .toMatch(
        new RegExp(
          String.raw`^\[日志\] (?:错误|警告|信息|调试) · .+ · \d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3}（${ZONE}）\n`,
        ),
      )
    expect((await composer(input)).text.split('\n').slice(1).join('\n').trim()).toBe(message)
    await expect(page.locator('.kc-chat-user')).toHaveCount(0)
  })
})
