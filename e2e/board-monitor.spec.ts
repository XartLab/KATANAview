// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { openPanel, setTime } from './support'

// 看板的「监控通知」格（#2847，TSP D12）：从组件库加格，车道拨时钟让本机服务认出模拟 A 股的涨停、炸板、回封（605990 在 10:15 封涨停、
// 10:30 打开、10:45 封回，同 ashare-watch.spec.ts），再放一条价格告警触发进收件箱（形状同 src/shell/alert-inbox.ts 发的那条）。
// 断言用户看得见的：格子里真出现这几行、徽记的字与颜色、点一行同组的图表换成那只票、未读点消失、格头「收件箱」请求开收件箱面板。

/** 北京时间的那一刻（毫秒）；2026-10-22 是周四、交易日。 */
const beijing = (clock: string) => Date.parse(`2026-10-22T${clock}+08:00`)

/** 只有一格（仓位计算器，不取数）的看板，监控通知格由用户从组件库加。 */
const BOARD = JSON.stringify({
  tiles: [{ id: 'calc', x: 0, y: 0, w: 20, h: 12, tools: ['position-calculator'], active: 0 }],
})

/** 经车道的本机服务往收件箱放一条价格告警触发（页面里的找服务给的地址与 token，跟前端发的是同一个接口）。 */
const publishAlert = (page: Page, at: number) =>
  page.evaluate(async (ts) => {
    const endpoint = await (
      window as unknown as { katanaDiscover: () => Promise<{ url: string; token: string }> }
    ).katanaDiscover()
    const res = await fetch(`${endpoint.url}/inbox`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${endpoint.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        source: 'alerts',
        key: 'trigger-1',
        ts,
        title: 'SIM1USDT 上穿 101',
        body: '# SIM1USDT 上穿 101\n\n成交 101.5',
        facts: {
          kind: 'alert.price',
          subject: 'SIM1USDT-PERP.SIM',
          name: 'SIM1USDT',
          price: 101.5,
          detail: '上穿 101',
          direction: 'up',
        },
      }),
    })
    return res.status
  }, at)

test('监控通知格：加格、空态、拨时钟出涨停炸板回封、告警一行、点行联动品种并标已读、去收件箱', async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  // 收件箱存在本机服务里：把页面里的「找服务」交给收件箱（桌面壳那条路），指向这条车道。
  await page.addInitScript(() => {
    const discover = () => (window as unknown as { katanaDiscover: () => Promise<unknown> }).katanaDiscover()
    Object.assign(window, { katanaDesktop: { service: discover, onServiceChanged: () => () => {} } })
  })
  await page.setViewportSize({ width: 1500, height: 800 })
  await openPanel(page, {
    kind: 'analysis',
    symbol: null,
    group: 'A',
    width: 1000,
    height: 700,
    toolbar: true,
    time: beijing('10:00'),
    settings: { board: BOARD },
    peer: { kind: 'chart', symbol: 'SIM1USDT-PERP.SIM', settings: {} },
  })

  await page.getByRole('button', { name: '添加组件' }).click()
  await page.getByRole('textbox', { name: '搜索组件' }).fill('监控')
  await page
    .getByRole('complementary', { name: '组件库' })
    .getByRole('button', { name: /^监控通知/ })
    .click()
  await page.getByRole('button', { name: '关闭组件库' }).click()
  const tile = page.locator('.kc-board-tile[aria-label="监控通知"]')
  // 基线：10:00 之前已有的异动不补发，格子写「今天还没有触发」。
  await expect(tile.getByText('今天还没有触发')).toBeVisible({ timeout: 20_000 })

  await setTime(page, beijing('10:16'))
  await setTime(page, beijing('10:31'))
  await setTime(page, beijing('10:46'))
  const list = tile.getByRole('list', { name: '监控通知' })
  const rows = list.getByRole('button')
  // 涨停、炸板、回封各一行（类型不同不合并），最近的回封在最上面。
  await expect(rows).toHaveCount(3, { timeout: 30_000 })
  await expect(rows.nth(0).locator('.kc-mfeed-badge')).toHaveText('回封')
  await expect(rows.nth(1).locator('.kc-mfeed-badge')).toHaveText('炸板')
  await expect(rows.nth(2).locator('.kc-mfeed-badge')).toHaveText('涨停')
  await expect(rows.nth(0)).toContainText('605990')
  await expect(rows.nth(1).locator('.kc-mfeed-main')).toHaveText('+8.70%')
  // 涨停涨色、炸板跌色：两个徽记的字色真的不一样（读算出来的颜色）。
  const color = (index: number) =>
    rows
      .nth(index)
      .locator('.kc-mfeed-badge')
      .evaluate((node) => getComputedStyle(node).color)
  expect(await color(2)).not.toBe(await color(1))
  expect(await color(2)).toBe(await color(0))
  const upColor = await color(0)
  const downColor = await color(1)

  // 价格告警触发：放进收件箱，格子里多一行（徽记写价格告警，要点写条件与成交价）。
  expect(await publishAlert(page, beijing('10:47'))).toBe(200)
  await expect(rows).toHaveCount(4, { timeout: 15_000 })
  const alert = rows.filter({ has: page.locator('.kc-mfeed-badge', { hasText: '价格告警' }) })
  await expect(alert.locator('.kc-mfeed-main')).toHaveText('上穿 101')
  await expect(alert).toHaveAttribute('aria-label', /价格告警 SIM1USDT .*上穿 101 成交 101\.50/)
  // 告警的徽记不染涨跌色（读不出是告警），方向只在要点文字上：徽记的字色跟涨停、炸板都不一样，要点「上穿」是涨色。
  const alertColor = await alert.locator('.kc-mfeed-badge').evaluate((node) => getComputedStyle(node).color)
  expect(alertColor).not.toBe(upColor)
  expect(alertColor).not.toBe(downColor)
  expect(await alert.locator('.kc-mfeed-main').evaluate((node) => getComputedStyle(node).color)).toBe(upColor)
  // 筛选胶囊单独一行，不跟未读数、收件箱按钮挤在一行：整行在按钮下面。
  const chipRow = (await tile.locator('.kc-mfeed-chiprow').boundingBox())!
  const inboxButton = (await tile.getByRole('button', { name: '收件箱', exact: true }).boundingBox())!
  expect(chipRow.y).toBeGreaterThanOrEqual(inboxButton.y + inboxButton.height)

  // 按类型筛：只看炸板。再点一次回到全部。
  const chips = tile.getByRole('group', { name: '按类型筛选' })
  await chips.getByRole('button', { name: /炸板/ }).click()
  await expect(rows).toHaveCount(1)
  await chips.getByRole('button', { name: /炸板/ }).click()
  await expect(rows).toHaveCount(4)

  // 点涨停那一行：同组的图表换成 605990，这一行标成当前，未读点没了（收件箱里也标了已读）。
  const chart = page.locator('#pane2')
  await expect(chart.getByRole('group', { name: 'SIM1USDT.P 图表' })).toBeVisible()
  const limitUp = rows.filter({ has: page.locator('.kc-mfeed-badge', { hasText: '涨停' }) })
  await expect(limitUp.getByRole('img', { name: '未读' })).toBeVisible()
  await limitUp.click()
  await expect(chart.getByRole('group', { name: '605990 图表' })).toBeVisible({ timeout: 15_000 })
  await expect(limitUp).toHaveAttribute('aria-current', 'true')
  await expect(limitUp.getByRole('img', { name: '未读' })).toHaveCount(0, { timeout: 15_000 })
  await page.screenshot({ path: testInfo.outputPath('board-monitor.png') })

  // 格头的「收件箱」：请求打开收件箱面板（测试台只记下请求）。
  await tile.getByRole('button', { name: '收件箱', exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.panelHarness.shownPanels)).toContain('inbox')
  expect(errors).toEqual([])
})
