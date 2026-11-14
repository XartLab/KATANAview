// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { laneClient, type Lane } from './lanes'
import { APP_ORIGIN, SERVICE_URL } from './local-service-support'
import { FIXED_TIME } from './support'
import { openApp } from './enter-app'

// 窄屏（#476，来自 #470 的 P-08、P-09）：320 像素宽（WCAG 1.4.10 回流，放大到 400% 时 1280 像素的屏就是这个宽）下，
// 「连接」窗口不横向滚动，表格改上下堆叠，没有一个字一行的单元格。走完整界面，没有截图，只断言用户看到的版式。
test.use({ viewport: { width: 320, height: 640 } })

const lanes = laneClient(SERVICE_URL, process.env.KATANA_TEST_ADMIN_TOKEN ?? '')
const made = new WeakMap<Page, Lane>()

test.afterEach(async ({ page }) => {
  const lane = made.get(page)
  if (lane) await lanes.remove(lane).catch(() => {})
})

async function withService(page: Page) {
  const lane = await lanes.create(Date.UTC(2026, 9, 8, 3))
  made.set(page, lane)
  await page.addInitScript((endpoint) => {
    Object.assign(window, {
      katanaDesktop: { service: () => Promise.resolve(endpoint), onServiceChanged: () => () => {} },
    })
  }, lane.endpoint)
}

/**
 * 窗口里「挤」的文字：至少 4 个字的元素，折成的行数让平均每行不到 3 个字（一个字一行就是 1）。
 * 行数用文字自己的外框高除以行高量，不看 CSS。
 */
const cramped = (page: Page) =>
  page.evaluate(() => {
    const out: { text: string; lines: number; width: number }[] = []
    for (const el of document.querySelectorAll<HTMLElement>('[role="dialog"] *')) {
      const style = getComputedStyle(el)
      if (style.display === 'none' || style.visibility === 'hidden') continue
      const texts = [...el.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE)
      const own = texts
        .map((node) => node.textContent ?? '')
        .join('')
        .trim()
      if (own.length < 4) continue
      const rect = el.getBoundingClientRect()
      if (rect.width === 0 || rect.width === 1) continue
      // 行数数文字自己的行框（每折一行多一个框），不拿元素高度除行高：定高、行高等于字号的按钮会被算成两行。
      const tops = new Set<number>()
      for (const node of texts) {
        const range = document.createRange()
        range.selectNodeContents(node)
        for (const box of range.getClientRects()) if (box.width > 0) tops.add(Math.round(box.top))
      }
      const lines = tops.size
      if (lines >= 1 && own.length / lines < 3) out.push({ text: own, lines, width: Math.round(rect.width) })
    }
    return out
  })

// 连接窗口（agents.html）由面板测试页的开发服务器服务，不是整个应用：包在「面板测试台」里归面板组（分组约定见 e2e/app-specs.ts）。
test.describe('面板测试台', () => {
  for (const [name, query] of [
    ['连接', 'connections'],
    ['Agent', 'agent'],
  ] as const) {
    test(`narrow-connections: 320 像素宽，连接窗口「${name}」不横向溢出、没有一个字一行的单元格`, async ({ page }) => {
      await withService(page)
      await page.goto(`/agents.html?connections&page=${query}&service`)
      const dialog = page.getByRole('dialog')
      await expect(dialog).toBeVisible()
      await expect(dialog.locator('h3.kc-conn-title', { hasText: name })).toBeVisible()
      if (query === 'connections') await expect(dialog.getByRole('list').getByRole('listitem').first()).toBeVisible()
      // 窗口不比视口宽，页面没有横向滚动条；内容区里也没有横向溢出。
      const box = await dialog.boundingBox()
      expect(box!.x).toBeGreaterThanOrEqual(0)
      expect(box!.x + box!.width).toBeLessThanOrEqual(320)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
      expect(await dialog.locator('.kc-conn-content').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
      // 左栏收成顶上一排：两个分页按钮在同一行，右边的面板占满窗口宽。
      const tops = await dialog
        .getByRole('navigation', { name: '连接分类' })
        .getByRole('button')
        .evaluateAll((nodes) => nodes.map((node) => Math.round(node.getBoundingClientRect().top)))
      expect(new Set(tops).size).toBe(1)
      expect(await cramped(page)).toEqual([])
    })
  }

  test('narrow-connections: 连接行折行：灯、操作都在窗口里，添加表单一列，整行不比内容区宽', async ({ page }) => {
    await withService(page)
    await page.goto('/agents.html?connections&page=connections&service')
    const dialog = page.getByRole('dialog')
    const row = dialog.getByRole('listitem', { name: '币安 公开行情' })
    await expect(row).toBeVisible()
    await dialog.getByRole('button', { name: '添加', exact: true }).click()
    // 第一屏是提供方卡片：整排都在内容区里；点 OKX 进它的表单。
    const cards = dialog.getByRole('group', { name: '选一个提供方' })
    await expect(cards).toBeVisible()
    await dialog.getByRole('button', { name: 'OKX 模拟盘', exact: true }).click()
    const form = dialog.getByRole('form', { name: '添加连接' })
    await expect(form).toBeVisible()
    const content = (await dialog.locator('.kc-conn-content').boundingBox())!
    for (const box of [await row.boundingBox(), await form.boundingBox()]) {
      expect(box!.x).toBeGreaterThanOrEqual(content.x - 1)
      expect(box!.x + box!.width).toBeLessThanOrEqual(content.x + content.width + 1)
    }
    // 表单窄屏是一列：标签在输入框上面，不是并排。
    const label = (await form.getByText('粘贴 API 信息', { exact: true }).boundingBox())!
    const name = (await form.getByLabel('粘贴 API 信息').boundingBox())!
    expect(name.y).toBeGreaterThan(label.y + label.height - 1)
    expect(await dialog.locator('.kc-conn-content').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  })
})

// P-09：整个应用在 320 宽下，图表的图例不在行尾截成省略号（值折到下一行），图例与绘图栏都在视口里。
test.describe('narrow-chart', () => {
  test.use({ baseURL: APP_ORIGIN })

  test('narrow-chart: 320 像素宽，图例的值折行不截断，图例与绘图栏的外框在视口内', async ({ page }) => {
    const lane = await lanes.create(FIXED_TIME)
    made.set(page, lane)
    await page.addInitScript((endpoint) => {
      Object.assign(window, {
        katanaDesktop: { service: () => Promise.resolve(endpoint), onServiceChanged: () => () => {} },
      })
    }, lane.endpoint)
    await page.clock.setFixedTime(FIXED_TIME)
    await openApp(page)
    await page.getByRole('button', { name: '连接模拟行情' }).click()
    const legend = page.locator('.kc-legend').first()
    const values = legend.locator('.kc-legend-vals').first()
    await expect(values).toContainText('开')
    await expect(values).toContainText('量')

    // 值那一段没有被截：内容宽不超过它自己的框，也没有被行的 overflow 剪掉。
    expect(await values.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    const viewport = page.viewportSize()!
    for (const [name, box] of [
      ['图例', await legend.boundingBox()],
      ['绘图栏', await page.locator('.kc-drawing-rail').boundingBox()],
    ] as const) {
      expect(box, name).not.toBeNull()
      expect(box!.x, name).toBeGreaterThanOrEqual(0)
      expect(box!.y, name).toBeGreaterThanOrEqual(0)
      expect(box!.x + box!.width, name).toBeLessThanOrEqual(viewport.width)
      expect(box!.y + box!.height, name).toBeLessThanOrEqual(viewport.height)
    }
    // 绘图栏的工具多于一屏放得下的：栏自己能滚，键盘聚焦到最后一个工具它会滚进来（不是被剪掉）。
    const rail = page.locator('.kc-drawing-rail')
    const last = rail.locator('.kc-rail-tool').last()
    await last.focus()
    const lastBox = (await last.boundingBox())!
    const railBox = (await rail.boundingBox())!
    expect(lastBox.y + lastBox.height).toBeLessThanOrEqual(railBox.y + railBox.height + 1)
    expect(lastBox.y).toBeGreaterThanOrEqual(railBox.y - 1)
  })
})

// O-08（R-07）：数字框是 spinbutton，↑ 加一步、↓ 减一步，读屏读到的 valuenow 跟着变。用「设置 › 提醒」的「最多同时显示」（默认 4 条，范围 1 到 10，步长 1）。
test.describe('number-spinbutton', () => {
  test.use({ baseURL: APP_ORIGIN, viewport: { width: 1280, height: 800 } })

  test('number-spinbutton: ↑ 值加一步、↓ 减一步，valuenow 跟着变，到下限不越界', async ({ page }) => {
    await openApp(page)
    await page.getByRole('button', { name: '打开菜单' }).click()
    await page.getByRole('menuitem', { name: '设置…' }).click()
    await page
      .getByRole('dialog', { name: '设置' })
      .getByRole('navigation', { name: '设置页' })
      .getByRole('button', { name: '提醒' })
      .click()
    const field = page.getByRole('dialog', { name: '设置' }).getByRole('spinbutton', { name: '最多同时显示' })
    await expect(field).toHaveAttribute('aria-valuenow', '4')
    await field.focus()
    await page.keyboard.press('ArrowUp')
    await expect(field).toHaveAttribute('aria-valuenow', '5')
    await expect(field).toHaveValue('5')
    await page.keyboard.press('ArrowUp')
    await expect(field).toHaveAttribute('aria-valuenow', '6')
    await page.keyboard.press('ArrowDown')
    await expect(field).toHaveAttribute('aria-valuenow', '5')
    // 一直按下去停在下限，不越界。
    const min = Number(await field.getAttribute('aria-valuemin'))
    for (let i = 0; i < 40; i++) await page.keyboard.press('ArrowDown')
    await expect(field).toHaveAttribute('aria-valuenow', String(min))
  })
})
