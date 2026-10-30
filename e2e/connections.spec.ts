// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { laneClient, type Lane } from './lanes'
import { SERVICE_URL } from './local-service-support'

// 「连接」窗（#380）在真页面里：三块导航、数据源的卡片网格（状态、连接 / 断开、详情、搜索）、交易账户的说明、Agent 的一句话与等待、
// 顶栏本机服务的弹出层。服务是测试车道（真服务进程、真健康检查、真 WebSocket），经 window.katanaDesktop 这个桥交给页面的找服务。
// 两个回归：「行情通道」竖排（弹出层里那一行文字单行、宽度够）；标题的「N 个已连接」跟写着「已连接」的卡一样多。

test.use({ viewport: { width: 1000, height: 760 } })

const lanes = laneClient(SERVICE_URL, process.env.KATANA_TEST_ADMIN_TOKEN ?? '')
const made = new WeakMap<Page, Lane>()

test.afterEach(async ({ page }) => {
  const lane = made.get(page)
  if (lane) await lanes.remove(lane).catch(() => {})
})

/** 页面里找得到本机服务（交出车道的地址与 token）。 */
async function withService(page: Page) {
  const lane = await lanes.create(Date.UTC(2026, 9, 8, 3))
  made.set(page, lane)
  await page.addInitScript((endpoint) => {
    Object.assign(window, {
      katanaDesktop: { service: () => Promise.resolve(endpoint), onServiceChanged: () => () => {} },
    })
  }, lane.endpoint)
}

/** 页面里没有本机服务（桥交出 null，不碰开发服务器的交接文件：本机服务的另一组用例会写它）。 */
const withoutService = (page: Page) =>
  page.addInitScript(() => {
    Object.assign(window, { katanaDesktop: { service: () => Promise.resolve(null), onServiceChanged: () => () => {} } })
  })

const dialog = (page: Page) => page.getByRole('dialog')
const chip = (page: Page) => page.locator('.kc-service-status')
const connectedCards = (page: Page) => page.locator('.kc-conn-card .kc-conn-status', { hasText: /^已连接$/ })

test('三块导航：行情数据源、交易账户、Agent，点一下换一块，标题跟着换', async ({ page }) => {
  await withoutService(page)
  await page.goto('/agents.html?connections')
  const nav = dialog(page).getByRole('navigation', { name: '连接分类' })
  await expect(nav.getByRole('button')).toHaveText(['行情数据源', '交易账户', 'Agent'])
  await expect(nav.getByRole('button', { name: '行情数据源' })).toHaveAttribute('aria-current', 'true')
  await expect(dialog(page).getByRole('heading', { name: '行情数据源' })).toBeVisible()
  await nav.getByRole('button', { name: '交易账户' }).click()
  await expect(dialog(page).getByRole('heading', { name: '交易账户' })).toBeVisible()
  await nav.getByRole('button', { name: 'Agent', exact: true }).click()
  await expect(dialog(page).getByRole('heading', { name: 'Agent', exact: true })).toBeVisible()
  // 窗口里没有表格，也没有开发者术语。
  await expect(dialog(page).getByRole('table')).toHaveCount(0)
  const text = await dialog(page).innerText()
  expect(text).not.toMatch(/Execution Gateway|协议版本|正式构建|pnpm/)
})

test('没有本机服务：数据源一块写为什么，没有灰着的按钮', async ({ page }) => {
  await withoutService(page)
  await page.goto('/agents.html?connections&page=sources')
  const empty = dialog(page).locator('.kc-conn-empty')
  await expect(empty).toContainText('还没有行情数据源')
  await expect(empty).toContainText('请用桌面版打开 KATANA')
  await expect(empty.getByRole('button')).toHaveCount(0)
  await expect(dialog(page).locator('.k-dlg-meta')).toHaveCount(0)
})

test('交易账户：有 OKX 模拟盘一节；实盘账户没开放，写原因和现在能做什么，没有按钮', async ({ page }) => {
  await withoutService(page)
  await page.goto('/agents.html?connections&page=accounts')
  await expect(dialog(page).getByRole('table', { name: 'OKX 模拟盘状态' })).toBeVisible()
  const empty = dialog(page).locator('.kc-conn-empty')
  await expect(empty).toContainText('实盘账户还没开放')
  await expect(empty).toContainText('回放交易')
  await expect(empty.getByRole('button')).toHaveCount(0)
})

test('服务给的数据源是卡片：状态一行、连接 / 断开、详情；标题的计数跟「已连接」的卡一样多', async ({ page }) => {
  await withService(page)
  await page.goto('/agents.html?connections&page=sources&service')
  const card = dialog(page).getByRole('listitem', { name: '模拟行情' })
  await expect(card).toBeVisible()
  // 模拟行情的头像是一个图标（跟 Agent 行的图标同一套），不是一个「模」字。
  await expect(card.locator('.kc-conn-mark svg.lucide-flask-conical')).toBeVisible()
  await expect(card.locator('.kc-conn-mark')).toHaveText('')
  await expect(card.locator('.kc-conn-status')).toHaveText('未连接')
  // 标题的计数：一个都没连是 0，跟写着「已连接」的卡一样多（回归：原来写 0，下面却亮着一片已连接）。
  const meta = dialog(page).locator('.k-dlg-meta')
  await expect(meta).toHaveText('0 个已连接')
  await expect(connectedCards(page)).toHaveCount(0)

  // 开关的名字固定，开 / 关只在 aria-checked 上（#472 U-04）。
  const toggle = card.getByRole('switch', { name: '模拟行情', exact: true })
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-checked', 'true')
  await expect(card.locator('.kc-conn-status')).toHaveText('已连接')
  await expect(meta).toHaveText('1 个已连接')
  await expect(connectedCards(page)).toHaveCount(1)
  // 同一件事的另一面：连接动作真的改了偏好，不只是文字变了。偏好里还有默认开着的币安（main 的默认），这个服务没报它，所以不算进计数。
  expect(
    await page.evaluate(() =>
      window.agentsHarness.controller.store.state.prefs.connections
        .filter((item) => item.on)
        .map((item) => item.provider),
    ),
  ).toContain('sim')

  // 详情收在卡片里：点开才有说明、范围、来源。
  const more = card.getByRole('button', { name: '详情' })
  await expect(more).toHaveAttribute('aria-expanded', 'false')
  await expect(card.getByText('本机服务', { exact: true })).toHaveCount(0)
  await more.click()
  await expect(more).toHaveAttribute('aria-expanded', 'true')
  await expect(card.locator('.kc-conn-facts')).toContainText('开发与测试')
  await expect(card.locator('.kc-conn-facts')).toContainText('本机服务')

  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  await expect(card.locator('.kc-conn-status')).toHaveText('未连接')
  await expect(meta).toHaveText('0 个已连接')
})

test('卡片多了顶部出搜索，按名字找；找不到写一句；少了没有搜索', async ({ page }) => {
  await withoutService(page)
  await page.goto('/agents.html?connections&page=sources')
  // 测试台的模块在 load 之后才求值完：先等它挂上，再往里塞数据源。
  await page.waitForFunction(() => window.agentsHarness !== undefined)
  const infos = ['binance', 'okx', 'bybit', 'coinbase', 'gate', 'bitstamp', 'upbit', 'hyperliquid'].map((venue) => ({
    id: venue,
    venues: [venue],
    name: venue.toUpperCase(),
    scope: '加密货币',
    note: `${venue} 的公开行情`,
    firstTime: 0,
    state: 'ready',
    // 声明了 K 线才算行情源、出卡片（只提供表格的数据源不算，#441）。
    capabilities: { bars: { ok: true } },
  }))
  await page.evaluate((list) => window.agentsHarness.serviceSources.set(list as never), infos.slice(0, 4))
  await expect(dialog(page).locator('.kc-conn-card')).toHaveCount(4)
  await expect(dialog(page).getByRole('textbox', { name: '搜索数据源' })).toHaveCount(0)

  await page.evaluate((list) => window.agentsHarness.serviceSources.set(list as never), infos)
  await expect(dialog(page).locator('.kc-conn-card')).toHaveCount(8)
  const search = dialog(page).getByRole('textbox', { name: '搜索数据源' })
  await search.fill('okx')
  await expect(dialog(page).locator('.kc-conn-card')).toHaveCount(1)
  await expect(dialog(page).getByRole('listitem', { name: 'OKX' })).toBeVisible()
  await search.fill('不存在的')
  await expect(dialog(page).getByText('没有匹配「不存在的」的数据源')).toBeVisible()
  await search.fill('')
  await expect(dialog(page).locator('.kc-conn-card')).toHaveCount(8)
  // logo：币安、OKX 用交易所 logo（图），不是字母块。
  await expect(dialog(page).getByRole('listitem', { name: 'BINANCE' }).locator('svg').first()).toBeVisible()
})

test('顶栏的本机服务弹出层：状态、版本、行情通道；「行情通道」是单行、宽度够（回归：原来竖排成一字一行）', async ({
  page,
}) => {
  await withService(page)
  await page.goto('/agents.html?service')
  await expect(chip(page)).toHaveText('已连接本机服务')
  await chip(page).click()
  const pop = page.getByRole('dialog', { name: '本机服务' })
  await expect(pop).toBeVisible()
  const rows = pop.locator('.kc-service-pop-rows > div')
  await expect(rows.locator('dt')).toHaveText(['状态', '版本', '行情通道'])
  await expect(rows.locator('dd').first()).toHaveText('已连接')
  await expect(pop.locator('.kc-service-pop-advice')).toHaveCount(0)

  // 行情通道一行：文字单行（高度不超过行高的 1.5 倍）、没被截断（scrollWidth 不超过 clientWidth）。
  await expect(rows.locator('dd').nth(2)).toHaveText('已连上')
  const label = rows.locator('dt', { hasText: '行情通道' })
  const metrics = await label.evaluate((element) => {
    const style = getComputedStyle(element)
    return {
      height: element.getBoundingClientRect().height,
      lineHeight: parseFloat(style.lineHeight),
      scroll: element.scrollWidth,
      client: element.clientWidth,
    }
  })
  expect(metrics.height).toBeLessThanOrEqual(metrics.lineHeight * 1.5)
  expect(metrics.scroll).toBeLessThanOrEqual(metrics.client)
  expect(metrics.client).toBeGreaterThan(40)
})

test('没有服务：指示是灰的，弹出层写怎么办，能重新检查', async ({ page }) => {
  await withoutService(page)
  await page.goto('/agents.html')
  await expect(chip(page)).toHaveText('未连接本机服务')
  await chip(page).click()
  const pop = page.getByRole('dialog', { name: '本机服务' })
  await expect(pop.locator('.kc-service-pop-advice')).toContainText('请用桌面版打开 KATANA')
  await expect(pop.getByRole('button', { name: '重新检查' })).toBeVisible()
})

test('行情通道断了：指示变色、写原因，弹出层给处理办法', async ({ page }) => {
  await withService(page)
  // 服务还在、健康检查是通的，只是行情通道（WebSocket）一建就被掐掉。
  await page.routeWebSocket(/\/ws$/, (socket) => void socket.close())
  await page.goto('/agents.html?service')
  await expect(chip(page)).toHaveText('行情通道已断开')
  const color = await chip(page)
    .locator('.k-led')
    .evaluate((element) => getComputedStyle(element).backgroundColor)
  expect(color).not.toBe('rgba(0, 0, 0, 0)')
  await expect(chip(page).locator('.k-led')).toHaveClass(/warn/)
  await chip(page).click()
  const pop = page.getByRole('dialog', { name: '本机服务' })
  await expect(pop.locator('.kc-service-pop-advice')).toContainText('自动重连')
  await expect(pop.locator('dd', { hasText: '已断开，稍后自动重连' })).toBeVisible()
  await expect(pop.getByRole('button', { name: '重新检查' })).toBeVisible()
})

test('Agent 说明文件：/llms.txt 取得到，写着怎么连', async ({ page }) => {
  const res = await page.request.get('/llms.txt')
  expect(res.ok()).toBe(true)
  expect(res.headers()['content-type']).toContain('text/plain')
  const body = await res.text()
  expect(body).toContain('window.katana.connect')
  expect(body).toContain('describe()')
  expect(body).toContain('cannot place')
})

test('Agent：一句可复制的话、等待状态；连上来的 Agent 列在下面，权限在行内设', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await withoutService(page)
  await page.goto('/agents.html?connections&page=agent')
  const invite = dialog(page).getByRole('region', { name: '连接你的 Agent' })
  const origin = new URL(page.url()).origin
  await expect(invite.locator('.kc-invite-text')).toHaveText(`Read ${origin}/llms.txt and connect yourself to KATANA`)
  await expect(invite).not.toContainText('window.katana')
  await expect(invite.getByRole('status')).toContainText('正在等待你的 Agent')

  // 复制：剪贴板里就是框里那一句。
  await invite.getByRole('button', { name: '复制这句话' }).click()
  await expect(invite.getByRole('button', { name: '已复制' })).toBeVisible()
  const copied = await page.evaluate(() => navigator.clipboard.readText())
  expect(copied).toBe(await invite.locator('.kc-invite-text').innerText())

  // Agent 连上来：等待换成「已连上」，行出现在列表里，预设一点就设好。
  await page.evaluate(() => window.katana!.connect({ kind: 'script', name: 'my-bot' }))
  await expect(invite.getByRole('status')).toContainText('my-bot 已连上')
  const row = dialog(page).getByRole('group', { name: 'my-bot 的权限' })
  await expect(row).toBeVisible()
  await row.getByRole('group', { name: 'my-bot 的预设' }).getByRole('button', { name: '委托' }).click()
  expect(await page.evaluate(() => window.agentsHarness.controller.agentGrant('script:my-bot')?.levels.panels)).toBe(
    'allow',
  )
})
