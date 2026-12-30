// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { startFakeAshare, type FakeAshare } from '../packages/service/src/dev/fake-ashare.ts'
import { enterApp, openApp } from './enter-app'
import { APP_ORIGIN } from './local-service-support'
import { startServiceFor, type TestService } from './service-feed-support'

// 设置：菜单显隐排序与数据源重新检测（#2784，TSP T01 / T04 / T05）走一遍：整个应用连自己起的服务（开发 / 测试入口，A 股连接器指向本机的假上游，
// 能力路由的候选里有模拟行情）。把两个面板固定到顶栏 →「设置 › 菜单」里隐藏一个 → 顶栏上没了，重载后仍隐藏、另一个还在；
// 再到「连接 › A 股数据源 › 检测」对模拟行情点「重新检测」→ 矩阵出结果、日志多出这一次的条目。
test.use({ baseURL: APP_ORIGIN, viewport: { width: 1440, height: 900 } })

let service: TestService | null = null
let fake: FakeAshare | null = null
test.afterEach(async () => {
  await service?.stop('SIGKILL')
  service = null
  await fake?.close()
  fake = null
})

/** 车道上的「现在」：2026-10-23（周五）北京时间 15:30，已收盘。检测用墙钟判交易时段，这里只给假上游与车道用。 */
const NOW = Date.parse('2026-10-23T07:30:00Z')

async function pin(page: Page, name: string) {
  await page.getByRole('button', { name: '新建', exact: true }).click()
  await page.getByRole('menuitem', { name: '新面板' }).click()
  const box = page.getByRole('menuitemcheckbox', { name: `固定到工具栏：${name}` })
  await box.scrollIntoViewIfNeeded()
  await box.click()
  await expect(page.getByRole('menuitemcheckbox', { name: `取消固定：${name}` })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menuitemcheckbox', { name: `取消固定：${name}`, includeHidden: true })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menuitem', { name: '新面板', includeHidden: true })).toHaveCount(0)
}

test('菜单：隐藏一项顶栏上就没了、重载后仍隐藏；数据源：模拟行情重新检测，矩阵出结果、日志多出这一次', async ({
  page,
}) => {
  test.setTimeout(180_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  fake = await startFakeAshare({ now: () => NOW })
  service = await startServiceFor(APP_ORIGIN, { KATANA_ASHARE: JSON.stringify({ endpoints: fake.endpoints }) })
  const lane = await service.lane(NOW)
  await page.addInitScript((endpoint) => {
    Object.assign(window, {
      katanaDesktop: {
        service: () => Promise.resolve(endpoint),
        onServiceChanged: () => () => {},
        setAppearance: () => {},
      },
    })
  }, lane.endpoint)
  await openApp(page)

  // 顶栏固定收件箱与提醒。
  const bar = page.getByRole('navigation', { name: '固定的面板' })
  await pin(page, '收件箱')
  await pin(page, '提醒')
  await expect(bar.getByRole('button')).toHaveText(['收件箱', '提醒'])

  // 设置 › 菜单：两项都在，隐藏提醒；预览与顶栏都只剩收件箱。
  await page.getByRole('button', { name: '打开菜单' }).click()
  await page.getByRole('menuitem', { name: '设置…' }).click()
  const dialog = page.getByRole('dialog', { name: '设置' })
  await dialog.getByRole('navigation', { name: '设置页' }).getByRole('button', { name: '菜单' }).click()
  const items = dialog.getByRole('list', { name: '顶栏菜单项' })
  await expect(items.getByRole('listitem')).toHaveCount(2)
  await dialog.getByRole('button', { name: '隐藏提醒' }).click()
  await expect(dialog.getByRole('button', { name: '显示提醒' })).toHaveAttribute('aria-pressed', 'false')
  // 设置窗是模态的，顶栏这时不在读屏树里：按样子找（顶栏的按钮与设置页上方的预览）。
  await expect(page.locator('nav.kc-pinned-tools .kc-pinned-tool')).toHaveText(['收件箱'])
  await expect(dialog.locator('.kc-menu-preview .kc-pinned-tool')).toHaveText(['收件箱'])
  // 键盘排序：提醒那一行空格拿起、上移一格、放下，排到收件箱前面（隐藏的也能排）。
  await items.getByRole('listitem').filter({ hasText: '提醒' }).focus()
  await page.keyboard.press(' ')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press(' ')
  await expect(items.getByRole('listitem').first()).toContainText('提醒')
  await dialog.getByRole('button', { name: '完成' }).click()
  await expect(dialog).toHaveCount(0)

  // 重载：提醒仍隐藏（还固定着，设置页里在），收件箱还在顶栏。
  await page.reload()
  await enterApp(page)
  await expect(bar.getByRole('button')).toHaveText(['收件箱'])
  await expect(bar.getByRole('button', { name: '提醒' })).toHaveCount(0)

  // 设置 › 数据源 › A 股数据源 › 检测（连接窗里不按数据种类摆来源）：选模拟行情，重新检测。
  await page.getByRole('button', { name: '打开菜单' }).click()
  await page.getByRole('menuitem', { name: '设置…' }).click()
  await dialog.getByRole('navigation', { name: '设置页' }).getByRole('button', { name: '数据源', exact: true }).click()
  const probe = page.getByRole('region', { name: '数据源检测' })
  await probe.getByText('模拟行情', { exact: true }).click()
  await expect(probe.getByText(/样本 605990\.XSHG/)).toBeVisible()
  const logHead = probe.getByRole('heading', { level: 5 })
  await expect(logHead).toHaveText('检测日志：还没有')
  await probe.getByRole('button', { name: '重新检测' }).click()
  const matrix = probe.getByRole('table', { name: '检测结果' })
  // 模拟行情声明的几项都真取过、过了；没声明的写「不提供」。
  for (const dataset of ['directory', 'bars.daily', 'bars.minute', 'adjustFactors', 'quotes'])
    await expect(matrix.locator(`tr[data-dataset="${dataset}"]`)).toHaveAttribute('data-outcome', 'ok', {
      timeout: 60_000,
    })
  await expect(matrix.locator('tr[data-dataset="bars.daily"]')).toContainText('5 根 D')
  const firstRun = Number((await logHead.textContent())?.match(/最近 (\d+) 条/)?.[1])
  expect(firstRun).toBeGreaterThanOrEqual(5)
  await expect(probe.getByRole('table', { name: '检测日志' }).getByRole('row')).toHaveCount(firstRun + 1)
  // 再检测一次：日志多出这一次的条目，新的在前。
  await probe.getByRole('button', { name: '重新检测' }).click()
  await expect(logHead).toHaveText(`检测日志：最近 ${firstRun * 2} 条`, { timeout: 60_000 })
  expect(errors).toEqual([])
})
