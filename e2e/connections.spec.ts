// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { laneClient, type Lane } from './lanes'
import { SERVICE_URL } from './local-service-support'

// 「连接」窗（#380，#1458）在真页面里：两块导航、免 Key 连接的添加与连接 / 断开（有 Key 的连接见 connection-list.spec.ts）、Agent 的一句话与等待、
// 顶栏本机服务的弹出层。服务是测试车道（真服务进程、真健康检查、真 WebSocket），经 window.katanaDesktop 这个桥交给页面的找服务。
// 一个回归：「行情通道」竖排（弹出层里那一行文字单行、宽度够）。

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
const chip = (page: Page) => page.locator('.kc-status-service')

test('两块导航：连接、Agent，点一下换一块，标题跟着换', async ({ page }) => {
  await withoutService(page)
  await page.goto('/agents.html?connections')
  const nav = dialog(page).getByRole('navigation', { name: '连接分类' })
  await expect(nav.getByRole('button')).toHaveText(['连接', 'Agent'])
  await expect(nav.getByRole('button', { name: '连接' })).toHaveAttribute('aria-current', 'true')
  await expect(dialog(page).locator('h3.kc-conn-title')).toHaveText('连接')
  await nav.getByRole('button', { name: 'Agent', exact: true }).click()
  await expect(dialog(page).getByRole('heading', { name: 'Agent', exact: true })).toBeVisible()
  // 窗口里没有表格，也没有开发者术语。
  await expect(dialog(page).getByRole('table')).toHaveCount(0)
  const text = await dialog(page).innerText()
  expect(text).not.toMatch(/Execution Gateway|协议版本|正式构建|pnpm/)
})

test('没有本机服务：连接列表是空态（列表在服务里，浏览器不另存），添加免 Key 的连接被拒并说明原因', async ({
  page,
}) => {
  await withoutService(page)
  await page.goto('/agents.html?connections&page=connections')
  await expect(dialog(page).getByText('还没有连接')).toBeVisible()
  await expect(dialog(page).getByRole('listitem')).toHaveCount(0)
  await dialog(page).getByRole('button', { name: '添加', exact: true }).click()
  await dialog(page).getByRole('button', { name: '币安 公开行情', exact: true }).click()
  await expect(dialog(page).getByRole('alert')).toContainText('没有连上本机服务')
  await expect(dialog(page).getByRole('listitem')).toHaveCount(0)
  expect(await page.evaluate(() => window.agentsHarness.controller.store.state.prefs.connections)).toEqual([])
})

test('全新的本机服务自带一行币安公开行情；断开、连上改的是服务里的列表', async ({ page }) => {
  await withService(page)
  await page.goto('/agents.html?connections&page=connections&service')
  const row = dialog(page).getByRole('listitem', { name: '币安 公开行情', exact: true })
  await expect(row).toBeVisible()
  await row.getByRole('button', { name: '断开 币安 公开行情' }).click()
  await expect(row.getByRole('img', { name: '行情：已断开（手动）' })).toBeVisible()
  expect(
    await page.evaluate(() =>
      window.agentsHarness.controller.store.state.prefs.connections.map((c) => [c.id, c.on, c.manual]),
    ),
  ).toEqual([['binance-public', false, true]])
  await row.getByRole('button', { name: '连接 币安 公开行情' }).click()
  await expect(row.getByRole('button', { name: '断开 币安 公开行情' })).toBeVisible()
})

test('服务给的数据源能加成免 Key 的连接：添加 → 点「模拟行情」卡片 → 直接连上，没有表单，行情灯变绿，账户和下单写「没有账户」', async ({
  page,
}) => {
  await withService(page)
  await page.goto('/agents.html?connections&page=connections&service')
  await page.waitForFunction(() => window.agentsHarness !== undefined)
  await page.waitForFunction(() =>
    window.agentsHarness.controller.store.state.prefs.connections.some((item) => item.id === 'binance-public'),
  )
  await page.evaluate(() => window.agentsHarness.controller.connectionAction({ type: 'remove', id: 'binance-public' }))
  await expect(dialog(page).getByText('还没有连接')).toBeVisible()
  // 用户只点两下：添加、卡片。
  await dialog(page).getByRole('button', { name: '添加', exact: true }).click()
  await dialog(page).getByRole('button', { name: '模拟行情', exact: true }).click()
  // 免 Key 的提供方点卡片就连上：没有表单，卡片页收起，有一条提示。
  await expect(dialog(page).getByRole('form')).toHaveCount(0)
  await expect(dialog(page).getByRole('group', { name: '选一个提供方' })).toHaveCount(0)
  await expect(dialog(page).getByRole('status').filter({ hasText: '已连上 模拟行情' })).toBeVisible()
  // 默认名不再把「公开行情」拼在服务给的名字后面（原来是「模拟行情 公开行情」）。
  const row = dialog(page).getByRole('listitem', { name: '模拟行情', exact: true })
  await expect(row.getByRole('img', { name: '行情：已连接' })).toBeVisible()
  // 环境牌：模拟行情不是实盘，写「模拟」、不用琥珀色的实盘牌。
  const env = row.locator('.kc-conn-env')
  await expect(env).toHaveText('模拟')
  // #ffc03a（--signal-amber）算出来是 rgb(255, 192, 58)。
  expect(await env.evaluate((el) => getComputedStyle(el).color)).not.toBe('rgb(255, 192, 58)')
  await expect(row.getByRole('img', { name: '账户：不可用' })).toBeVisible()
  await expect(row).toContainText('公开行情，没有账户')
  await row.getByRole('button', { name: '测试 模拟行情' }).click()
  const passed = row.getByRole('status').filter({ hasText: '测试通过' })
  // 带时刻、说清测了什么；连上 / 断开以后收起，不一直留着。
  await expect(passed).toContainText(/\d{1,2}:\d{2}:\d{2}/)
  await expect(passed).toContainText('行情请求成功')
  expect(
    await page.evaluate(() =>
      window.agentsHarness.controller.store.state.prefs.connections.filter((c) => c.on).map((c) => c.provider),
    ),
  ).toEqual(['sim'])
  await row.getByRole('button', { name: '断开 模拟行情' }).click()
  await expect(passed).toHaveCount(0)
  // 再点一次卡片：不加重复的一行，把那一行连回去。
  await dialog(page).getByRole('button', { name: '添加', exact: true }).click()
  await dialog(page).getByRole('button', { name: '模拟行情', exact: true }).click()
  await expect(dialog(page).getByRole('listitem', { name: '模拟行情', exact: true })).toHaveCount(1)
  await expect(row.getByRole('button', { name: '断开 模拟行情' })).toBeVisible()
})

test('连接窗只有一张列表：添加的卡片里有「自定义 API…」，列表下方没有内部编号，三盏灯的字不小于 12px，窗口标题不和小标题同名', async ({
  page,
}) => {
  await withService(page)
  await page.goto('/agents.html?connections&page=connections&service')
  await page.waitForFunction(() => window.agentsHarness !== undefined)
  const row = dialog(page).getByRole('listitem', { name: '币安 公开行情', exact: true })
  await expect(row).toBeVisible()
  // 自定义数据源并进添加表单；窗里不再有单独的「按配置接的数据源」「数据集来源」两节。
  await dialog(page).getByRole('button', { name: '添加', exact: true }).click()
  await expect(dialog(page).getByRole('button', { name: '自定义 API…', exact: true })).toBeVisible()
  await dialog(page).getByRole('button', { name: '自定义 API…', exact: true }).click()
  const form = dialog(page).getByRole('region', { name: '添加连接' })
  await expect(form.getByLabel('配置（YAML）')).toBeVisible()
  await form.getByRole('button', { name: '取消' }).click()
  await dialog(page).getByRole('group', { name: '选一个提供方' }).getByRole('button', { name: '取消' }).click()
  const text = await dialog(page).innerText()
  expect(text).not.toMatch(/按配置接的数据源|数据集来源|\bcn\.[a-zA-Z]+/)
  // 窗口标题（h2）、小标题（h3）、左栏的按钮不再是同一个词三遍。
  await expect(dialog(page).getByRole('heading', { level: 2 })).toHaveText('连接管理')
  await expect(dialog(page).locator('h3.kc-conn-title')).toHaveText('连接')
  // 三盏灯的标签和状态字都 ≥ 12px（原来是 11px 灰字）。
  const sizes = await row
    .locator('.kc-conn-lamp b, .kc-conn-lamp small')
    .evaluateAll((nodes) => nodes.map((node) => parseFloat(getComputedStyle(node).fontSize)))
  expect(sizes.length).toBeGreaterThanOrEqual(6)
  for (const size of sizes) expect(size).toBeGreaterThanOrEqual(12)
})

test('底栏的本机服务弹出层：状态、版本、行情通道；「行情通道」是单行、宽度够（回归：原来竖排成一字一行）', async ({
  page,
}) => {
  await withService(page)
  await page.goto('/agents.html?service')
  await expect(chip(page)).toHaveAccessibleName('已连接本机服务')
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
  await expect(chip(page)).toHaveAccessibleName('未连接本机服务')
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
  await expect(chip(page)).toHaveAccessibleName('行情通道已断开')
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
