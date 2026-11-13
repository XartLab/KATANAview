// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './support'

// 日志面板（#235）：往整个页面共用的日志（src/logging）里写几行，看面板里的样子和每个工具。时间固定，每行的时刻一样（测试台的时区是 UTC）。

type Row = [level: 'error' | 'warn' | 'info' | 'debug', source: string, message: string]
const ROWS: Row[] = [
  ['info', 'connections.data', '连接数据源：模拟市场'],
  ['info', 'workspace', '新建工作区：Tab 2'],
  ['warn', 'alerts', '提醒过期：SIM4USDT.SIM 上穿 0.3'],
  ['error', 'connections.agent', '连不上 OpenAlice（http://localhost:3002）：Failed to fetch'],
  ['debug', 'panel', '渲染了一帧'],
  ['info', 'agent', 'Agent 面板 p1 tool：成功'],
]

const seed = (page: Page, rows: Row[]) =>
  page.evaluate((list) => {
    // 调试这一级默认不记（根来源是信息）：测试里把根设成调试，几级都写得进去。
    window.panelHarness.log.setLevel('app', 'debug')
    for (const [level, source, message] of list) window.panelHarness.log.write(level, source, message)
  }, rows)
const rows = (page: Page) => page.locator('.kc-logs-row')
const messages = (page: Page) => rows(page).locator('.kc-logs-message').allTextContents()
// 日志面板不要行情（connect: false）：连本机服务的链路自己也往日志里写（连上、断开），混进来行数就对不上。
const WIDE = { kind: 'logs', symbol: null, toolbar: true, width: 900, height: 320, connect: false } as const

test('logs', async ({ page }) => {
  await openPanel(page, { kind: 'logs', symbol: null, width: 760, height: 260, connect: false })
  await seed(page, ROWS)
  await expect(rows(page)).toHaveCount(6)
  // 最新的在前；三列；按级别着色（错误红、警告橙），读屏有级别的字。
  expect(await messages(page)).toEqual([
    '信息：Agent 面板 p1 tool：成功',
    '调试：渲染了一帧',
    '错误：连不上 OpenAlice（http://localhost:3002）：Failed to fetch',
    '警告：提醒过期：SIM4USDT.SIM 上穿 0.3',
    '信息：新建工作区：Tab 2',
    '信息：连接数据源：模拟市场',
  ])
  await expect(page.getByRole('columnheader')).toHaveText(['时间', '来源', '消息'])
  await expect(rows(page).nth(0).locator('.kc-logs-time')).toHaveText('03:00:00.000')
  await expect(rows(page).nth(2).locator('.kc-logs-source')).toHaveText('Agent 连接')
  const color = (row: number) =>
    rows(page)
      .nth(row)
      .locator('.kc-logs-message')
      .evaluate((el) => getComputedStyle(el).color)
  expect(await color(2)).toBe('rgb(255, 90, 90)')
  expect(await color(3)).toBe('rgb(255, 106, 31)')
  expect(await color(0)).not.toBe(await color(2))
})

test('logs-empty', async ({ page }) => {
  await openPanel(page, { kind: 'logs', symbol: null, width: 520, height: 200, connect: false })
  await expect(page.locator('.kc-panel-state')).toContainText('还没有日志')
  await expect(rows(page)).toHaveCount(0)
  // 新的一条来了，空态换成列表。
  await seed(page, [ROWS[0]])
  await expect(rows(page)).toHaveCount(1)
  await expect(page.locator('.kc-panel-state')).toHaveCount(0)
})

test('logs-level-switches', async ({ page }) => {
  await openPanel(page, WIDE)
  await seed(page, ROWS)
  // 开关上标这一级现有几条；点一下关掉这一级，再点开回来。
  const toggle = (name: string) => page.getByRole('button', { name: new RegExp(`^${name}：`) })
  await expect(toggle('错误')).toHaveAttribute('aria-label', '错误：1 条')
  await expect(toggle('信息')).toHaveAttribute('aria-label', '信息：3 条')
  await toggle('信息').click()
  await expect(toggle('信息')).toHaveAttribute('aria-pressed', 'false')
  await expect(rows(page)).toHaveCount(3)
  await toggle('调试').click()
  await toggle('警告').click()
  await expect(rows(page)).toHaveCount(1)
  await expect(rows(page).locator('.kc-logs-message')).toContainText('连不上 OpenAlice')
  await toggle('错误').click()
  await expect(page.locator('.kc-panel-state')).toContainText('没有符合条件的日志')
  await page.getByRole('button', { name: '清除筛选' }).click()
  await expect(rows(page)).toHaveCount(6)
})

test('logs-source-and-search', async ({ page }) => {
  await openPanel(page, WIDE)
  await seed(page, ROWS)
  // 选「连接」连它下面的数据源、Agent 连接一起显示。
  await page.getByRole('button', { name: /^来源：/ }).click()
  await page.getByRole('menuitemcheckbox', { name: '连接', exact: true }).click()
  expect(await messages(page)).toEqual([
    '错误：连不上 OpenAlice（http://localhost:3002）：Failed to fetch',
    '信息：连接数据源：模拟市场',
  ])
  await page.getByRole('button', { name: /^来源：/ }).click()
  await page.getByRole('menuitemcheckbox', { name: '数据源' }).click()
  await expect(rows(page)).toHaveCount(1)
  // 搜索：只看消息，不分大小写。
  await page.getByRole('button', { name: /^来源：/ }).click()
  await page.getByRole('menuitemcheckbox', { name: '全部来源' }).click()
  await page.getByRole('searchbox', { name: '搜索消息' }).fill('openalice')
  await expect(rows(page)).toHaveCount(1)
  await page.getByRole('searchbox', { name: '搜索消息' }).fill('agent')
  // 「Agent 面板…」在消息里；来源名「Agent 连接」不算。
  expect(await messages(page)).toEqual(['信息：Agent 面板 p1 tool：成功'])
  await page.getByRole('searchbox', { name: '搜索消息' }).fill('')
  await expect(rows(page)).toHaveCount(6)
})

test('logs-virtual-scroll', async ({ page }) => {
  await openPanel(page, { kind: 'logs', symbol: null, width: 700, height: 300, connect: false })
  await page.evaluate(() => {
    window.panelHarness.log.setMaxRows(20_000)
    for (let index = 1; index <= 20_000; index++) window.panelHarness.log.info('app', `第 ${index} 条`)
  })
  // 两万行，DOM 里只有看得见的一段。
  await expect(page.locator('.kc-logs-rows')).toHaveCSS('height', `${20_000 * 22}px`)
  expect(await rows(page).count()).toBeLessThan(50)
  await expect(rows(page).first().locator('.kc-logs-message')).toContainText('第 20000 条')
  const scroller = page.locator('.kc-logs-scroll')
  await scroller.evaluate((el) => {
    el.scrollTop = el.scrollHeight
  })
  await expect(rows(page).last().locator('.kc-logs-message')).toContainText('第 1 条')
  expect(await rows(page).count()).toBeLessThan(50)
  // 滚到中间，看到的是中间的行。
  await scroller.evaluate((el) => {
    el.scrollTop = 22 * 10_000
  })
  await expect(rows(page).filter({ hasText: '第 10000 条' })).toHaveCount(1)
  expect(await rows(page).count()).toBeLessThan(50)
})

test('logs-auto-scroll', async ({ page }) => {
  await openPanel(page, { ...WIDE, settings: {} })
  await page.evaluate(() => {
    for (let index = 1; index <= 200; index++) window.panelHarness.log.info('app', `第 ${index} 条`)
  })
  const scroller = page.locator('.kc-logs-scroll')
  const top = () => scroller.evaluate((el) => el.scrollTop)
  const topMessage = () =>
    page.evaluate(() => {
      const el = document.querySelector('.kc-logs-scroll')!
      const box = el.getBoundingClientRect()
      const row = [...document.querySelectorAll('.kc-logs-row')].find(
        (item) => item.getBoundingClientRect().bottom > box.top + 1,
      )
      return row?.querySelector('.kc-logs-message')?.textContent ?? ''
    })
  // 开着：往下看着旧的，新行来了回到最上面。
  await scroller.evaluate((el) => {
    el.scrollTop = 22 * 50
  })
  expect(await top()).toBe(22 * 50)
  await page.evaluate(() => window.panelHarness.log.info('app', '第 201 条'))
  await expect.poll(top).toBe(0)
  await expect(rows(page).first().locator('.kc-logs-message')).toContainText('第 201 条')
  // 关掉：新行在上面堆着，视线停在原来那几行上。
  await page.getByRole('button', { name: '自动滚动' }).click()
  await expect(page.getByRole('button', { name: '自动滚动' })).toHaveAttribute('aria-pressed', 'false')
  await scroller.evaluate((el) => {
    el.scrollTop = 22 * 50
  })
  await expect.poll(topMessage).toBe('信息：第 151 条')
  await page.evaluate(() => {
    for (let index = 202; index <= 205; index++) window.panelHarness.log.info('app', `第 ${index} 条`)
  })
  await expect.poll(top).toBe(22 * 54)
  expect(await topMessage()).toBe('信息：第 151 条')
})

test('logs-export', async ({ page }) => {
  await openPanel(page, WIDE)
  await seed(page, ROWS)
  // 面板上筛掉一些，导出的仍是保留着的全部日志。
  await page.getByRole('searchbox', { name: '搜索消息' }).fill('工作区')
  await expect(rows(page)).toHaveCount(1)
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出日志' }).click()
  const file = await download
  expect(file.suggestedFilename()).toBe('katana-logs-2026-10-08T03-00-00.txt')
  const text = await (await import('node:fs/promises')).readFile((await file.path())!, 'utf8')
  const lines = text.split('\n')
  expect(lines).toHaveLength(6)
  expect(lines[0]).toBe('2026-10-08T03:00:00.000Z\t信息\tAgent 动作\tAgent 面板 p1 tool：成功')
  expect(lines[5]).toBe('2026-10-08T03:00:00.000Z\t信息\t数据源\t连接数据源：模拟市场')
})

test('logs-settings', async ({ page }) => {
  await openPanel(page, WIDE)
  await page.getByRole('button', { name: '日志设置' }).click()
  const dialog = page.getByRole('dialog', { name: '日志设置' })
  await expect(dialog).toBeVisible()
  // 日志级别页：按来源树设级别，没设的是「继承」，根「应用」默认信息。
  await expect(dialog.getByRole('combobox', { name: '应用的级别' })).toContainText('信息')
  await expect(dialog.getByRole('combobox', { name: '提醒的级别' })).toContainText('继承')
  await page.evaluate(() => {
    window.panelHarness.log.info('alerts', '提醒：信息一')
  })
  await dialog.getByRole('combobox', { name: '提醒的级别' }).click()
  await page.getByRole('option', { name: '警告' }).click()
  await expect(dialog.getByRole('combobox', { name: '提醒的级别' })).toContainText('警告')
  // 告警设成警告后，它的信息不再记，警告照记；别的来源不受影响。
  await page.evaluate(() => {
    window.panelHarness.log.info('alerts', '提醒：信息二')
    window.panelHarness.log.warn('alerts', '提醒：警告三')
    window.panelHarness.log.info('workspace', '工作区：信息四')
  })
  await dialog.getByRole('button', { name: '关闭', exact: true }).first().click()
  expect(await messages(page)).toEqual(['信息：工作区：信息四', '警告：提醒：警告三', '信息：提醒：信息一'])
  // 通用页：保留行数默认 1000；输完离开输入框才生效（输 150 的过程中不会先裁到 15 行）。
  await page.getByRole('button', { name: '日志设置' }).click()
  await dialog.getByRole('button', { name: '通用' }).click()
  const count = dialog.getByRole('spinbutton', { name: '保留行数' })
  await expect(count).toHaveValue('1000')
  await page.evaluate(() => {
    for (let index = 1; index <= 300; index++) window.panelHarness.log.info('workspace', `行 ${index}`)
  })
  await count.fill('')
  await count.pressSequentially('150')
  expect(await page.evaluate(() => window.panelHarness.log.entries().length)).toBe(303)
  await count.press('Enter')
  await expect.poll(() => page.evaluate(() => window.panelHarness.log.entries().length)).toBe(150)
  expect(await page.evaluate(() => window.panelHarness.log.settings().maxRows)).toBe(150)
  // 太小夹到下限 10。
  await count.fill('3')
  await count.press('Enter')
  await expect.poll(() => page.evaluate(() => window.panelHarness.log.entries().length)).toBe(10)
})

test('logs-worker-error', async ({ page }) => {
  // 画图 Worker 里没人接住的异常（#748）转进日志：来源是画图 Worker，带「未捕获的异常」。
  await openPanel(page, { kind: 'logs', symbol: null, width: 760, height: 260, connect: false, paintWorker: true })
  await expect(rows(page)).toHaveCount(0)
  await page.evaluate(() => window.panelHarness.crashPaintWorker('画图 Worker 测试错'))
  await expect(rows(page)).toHaveCount(1)
  await expect(rows(page).first().locator('.kc-logs-source')).toHaveText('画图 Worker')
  await expect(rows(page).first().locator('.kc-logs-message')).toContainText('错误：未捕获的异常：画图 Worker 测试错')
  // 只记一遍：Worker 里取消了这个错，它不会再冒到主线程的 Worker 对象上。
  // browser-practice-allow fixed-wait: 证明 Worker 的错只记一遍、之后不会再冒一条（负向断言），没有「没发生」的状态可等
  await page.waitForTimeout(300)
  await expect(rows(page)).toHaveCount(1)
})
