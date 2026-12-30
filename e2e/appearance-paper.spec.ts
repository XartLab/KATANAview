// SPDX-License-Identifier: AGPL-3.0-only
import type { Locator, Page } from '@playwright/test'
import { chart, expect, setTime, test } from './journeys/app'
import { openApp } from './enter-app'

// 浅色主题 Paper（#2734，复盘吧 Z18 的白色看盘模板）：从全新的浏览器起，连上模拟行情，开一份 A 股复盘看板；在「设置 › 外观」里切到 Paper，
// 整个应用变浅（根节点 data-theme、页面底色的感知明度 OKLab L），看板格子里的正文字在它真实的底色上对比度不低于 4.5:1；切回 Graphite 回到深色。
// 量的是浏览器算出来的颜色（文字色与一路往上叠出来的底色），不读画布像素、不比截图。涨跌、信号色的字不在这里量：浅底上它们的对比度由 tokens 定，
// 不够的列在 PR 的「应改 KatanaUI tokens」清单里（票的实现决定第 4 条）。

const EVENING = Date.parse('2026-09-30T20:00:00+08:00')

const board = (page: Page) => page.locator('.kc-board')
const tile = (page: Page, name: string) => board(page).locator(`.kc-board-tile[aria-label="${name}"]`)

async function pickTheme(page: Page, name: 'Paper' | 'Graphite') {
  await page.getByRole('button', { name: '打开菜单' }).click()
  await page.getByRole('menuitem', { name: '设置…' }).click()
  const dialog = page.getByRole('dialog', { name: '设置' })
  await dialog.getByRole('navigation', { name: '设置页' }).getByRole('button', { name: '外观' }).click()
  const group = dialog.getByRole('group', { name: '主题' })
  await group.getByRole('button', { name, exact: true }).click()
  await expect(group.getByRole('button', { name, exact: true })).toHaveAttribute('aria-pressed', 'true')
  await dialog.getByRole('button', { name: '完成' }).click()
  await expect(dialog).toHaveCount(0)
}

/**
 * 页面底色（body 的计算背景色）的亮度：OKLab 的 L（感知明度，0 黑 1 白，CSS oklch() 的第一个分量）。
 * 不用 WCAG 的相对亮度：Paper 的地面 #dcd8ce 是纸色，相对亮度只有 0.69，人眼看是浅色（L≈0.88）。
 */
const groundLightness = (page: Page) =>
  page.evaluate(() => {
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
    ctx.fillStyle = getComputedStyle(document.body).backgroundColor
    ctx.fillRect(0, 0, 1, 1)
    const [r, g, b] = [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3).map((c) => {
      const v = c / 255
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
    })
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
    return 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s
  })

const colorScheme = (page: Page) => page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)

/**
 * 区域里每一段正文字（叶子元素、看得见、有字）的对比度：文字色对它一路往上叠出来的底色（半透明的底按 alpha 叠在下一层上，叠到 body 的底色为止）。
 * 颜色经画布换成 sRGB（color-mix、oklab 这些写法浏览器都认）。自己和上面各层的 opacity 乘进字色的 alpha；停用的控件不算（WCAG 不要求）。
 * 字色正好是涨跌、信号 token 的不算正文（不够的列给 KatanaUI），别的带色调的字照样量。
 */
const lowContrastText = (scope: Locator, canvasUnder?: [number, number, number]) =>
  scope.evaluate((root, canvas) => {
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
    const rgba = (css: string) => {
      ctx.clearRect(0, 0, 1, 1)
      ctx.fillStyle = '#000'
      ctx.fillStyle = css
      ctx.fillRect(0, 0, 1, 1)
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data
      return [r, g, b, a / 255] as const
    }
    const lum = ([r, g, b]: readonly number[]) => {
      const [lr, lg, lb] = [r, g, b].map((c) => {
        const v = c / 255
        return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb
    }
    type Rgba = readonly number[]
    const over = (top: Rgba, under: Rgba): Rgba => {
      const a = top[3] + under[3] * (1 - top[3])
      if (a === 0) return [0, 0, 0, 0]
      return [...[0, 1, 2].map((i) => (top[i] * top[3] + under[i] * under[3] * (1 - top[3])) / a), a]
    }
    /**
     * 浏览器的合成顺序：带 opacity 的元素连自己的底和里面的内容先合成一组，整组再按 opacity 叠到后面。
     * 从最里面往外叠：start 是字色（量字）或全透明（量底）。
     */
    const composite = (el: Element, start: Rgba, canvasColor?: readonly number[]) => {
      const box = el.getBoundingClientRect()
      const [x, y] = [box.left + box.width / 2, box.top + box.height / 2]
      const covers = (node: Element) => {
        const rect = node.getBoundingClientRect()
        return rect.left <= x && x <= rect.right && rect.top <= y && y <= rect.bottom
      }
      const paint = (acc: Rgba, node: Element) => {
        const style = getComputedStyle(node)
        const [r, g, b, a] = over(acc, rgba(style.backgroundColor))
        return [r, g, b, a * Number(style.opacity)]
      }
      let acc = start
      for (let at: Element | null = el; at; at = at.parentElement) {
        // 图上的读数压在画布上：画布不是 CSS 背景，由调用方给它的底色。
        if (canvasColor && at.classList.contains('kc-chart-plot')) acc = over(acc, [...canvasColor, 1])
        acc = paint(acc, at)
        // 分段控件的选中底块是字前面的兄弟节点（绝对定位垫在下面），不在祖先链上。
        const siblings = [...(at.parentElement?.children ?? [])]
        for (const node of siblings.slice(0, siblings.indexOf(at)).reverse()) {
          if (getComputedStyle(node).position !== 'absolute' || !covers(node)) continue
          const [r, g, b, a] = paint([0, 0, 0, 0], node)
          acc = over(acc, [r, g, b, a])
        }
      }
      return over(acc, [255, 255, 255, 1]).slice(0, 3)
    }
    const rootStyle = getComputedStyle(document.documentElement)
    const signals = new Set(
      ['--pnl-up', '--pnl-down', '--signal-amber', '--signal-orange', '--signal-red', '--signal-green', '--signal-blue']
        .map((name) => rootStyle.getPropertyValue(name).trim())
        .filter(Boolean)
        .map((value) => rgba(value).slice(0, 3).join()),
    )
    const opacityOf = (el: Element) => {
      let opacity = 1
      for (let at: Element | null = el; at; at = at.parentElement) opacity *= Number(getComputedStyle(at).opacity)
      return opacity
    }
    const bad: string[] = []
    let checked = 0
    for (const el of root.querySelectorAll('*')) {
      const own = [...el.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent!.trim())
      if (!own) continue
      const box = el.getBoundingClientRect()
      const style = getComputedStyle(el)
      const opacity = opacityOf(el)
      if (box.width === 0 || box.height === 0 || style.visibility === 'hidden' || opacity === 0) continue
      if (el.closest(':disabled, [aria-disabled="true"], .kc-visually-hidden')) continue
      const [r, g, b, alpha] = rgba(style.color)
      if (signals.has([r, g, b].join())) continue
      const back = composite(el, [0, 0, 0, 0], canvas)
      const fg = composite(el, [r, g, b, alpha], canvas)
      const [hi, lo] = [lum(fg), lum(back)].sort((x, y) => y - x)
      const ratio = (hi + 0.05) / (lo + 0.05)
      checked += 1
      if (ratio < 4.5)
        bad.push(`${ratio.toFixed(2)} ${el.className} ${style.color} 「${el.textContent!.trim().slice(0, 20)}」`)
    }
    return { checked, bad }
  }, canvasUnder)

test('浅色主题 Paper：设置里切过去整个应用变浅，看板格子的正文字对比度 ≥ 4.5:1；切回 Graphite 回到深色', async ({
  page,
  lane,
}) => {
  test.setTimeout(180_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))

  await setTime(page, lane, EVENING)
  await openApp(page)
  await page.getByRole('button', { name: '连接模拟行情' }).click()
  await expect(chart(page).getByRole('button', { name: /^品种：/ })).toBeVisible({ timeout: 20_000 })
  const tabs = page.getByRole('navigation', { name: '工作区' })
  await tabs.getByRole('button', { name: '新建', exact: true }).click()
  await page.getByRole('menuitem', { name: /^从模板新建/ }).click()
  await page.getByRole('menu', { name: '从模板新建' }).getByRole('menuitem', { name: 'A 股复盘' }).click()
  await expect(tile(page, '市场状态').getByText('上证指数')).toBeVisible({ timeout: 30_000 })
  await expect(tile(page, '涨幅榜').locator('[data-row]').first()).toContainText('模拟')

  await pickTheme(page, 'Paper')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'paper')
  await expect.poll(() => groundLightness(page)).toBeGreaterThan(0.8)
  // 浏览器自带的滚动条、表单控件也按浅色画。
  await expect.poll(() => colorScheme(page)).toBe('light')
  // 量到的正文字段数要够（看板真的画出来了），没有一段低于 4.5:1。
  await expect.poll(async () => (await lowContrastText(board(page))).checked).toBeGreaterThan(20)
  await expect.poll(async () => (await lowContrastText(board(page))).bad).toEqual([])
  // 量法自查：半透明到看不清的正文要报出来，不是跳过。
  await board(page).evaluate((root) => {
    const faint = document.createElement('p')
    faint.id = 'faint-probe'
    faint.textContent = '看不清的正文'
    faint.style.opacity = '0.2'
    root.prepend(faint)
  })
  expect((await lowContrastText(board(page))).bad.join()).toContain('看不清的正文')
  await page.locator('#faint-probe').evaluate((el) => el.remove())
  // 半透明的一组（自带黑底白字）整组叠到白底上，黑底和白字一起变淡：只按字色乘透明度会漏。
  await board(page).evaluate((root) => {
    const box = document.createElement('div')
    box.id = 'group-probe'
    box.style.background = 'white'
    box.innerHTML = '<p style="background:black;color:white;opacity:.5">半透明组里的正文</p>'
    root.prepend(box)
  })
  expect((await lowContrastText(board(page))).bad.join()).toContain('半透明组里的正文')
  await page.locator('#group-probe').evaluate((el) => el.remove())

  // 四格交易模板存的是出厂深底（#0f0f0f），出厂值跟主题走：浅色主题下主图是白底，图上的读数也要看得清。
  // 先回到第一页：新开的交易页带上当前页的品种，订单簿才有内容。
  await tabs.getByRole('link', { name: /^工作区 1/ }).click()
  await tabs.getByRole('button', { name: '新建', exact: true }).click()
  await page.getByRole('menuitem', { name: /^从模板新建/ }).click()
  await page.getByRole('menu', { name: '从模板新建' }).getByRole('menuitem', { name: '交易', exact: true }).click()
  const plot = chart(page).locator('.kc-chart-plot')
  await expect(plot.getByRole('button', { name: '1h，改时间框架' })).toBeVisible({ timeout: 30_000 })
  await expect.poll(async () => (await lowContrastText(plot, [255, 255, 255])).checked).toBeGreaterThan(5)
  await expect.poll(async () => (await lowContrastText(plot, [255, 255, 255])).bad).toEqual([])

  // 订单簿没单独设底色：跟别的内容面同一个底，不是地面灰。
  const book = page.locator('.kc-order-book').first()
  await expect(book).toHaveCSS('background-color', 'rgb(255, 255, 255)')

  // 设置 › 菜单的预览：小标题与空态字在浅色下也要看得清。
  await page.getByRole('button', { name: '打开菜单' }).click()
  await page.getByRole('menuitem', { name: '设置…' }).click()
  const settings = page.getByRole('dialog', { name: '设置' })
  await settings.getByRole('navigation', { name: '设置页' }).getByRole('button', { name: '菜单' }).click()
  const preview = settings.locator('.kc-menu-preview')
  // 这里没有固定的面板：标题、空态字、标记的「K」「/」四段都要量到（某一段看不见时就少一段）。
  await expect(preview.locator('.kc-menu-preview-label')).toBeVisible()
  await expect(preview.locator('.kc-menu-preview-empty')).toHaveText('没有固定的面板')
  await expect.poll(async () => (await lowContrastText(preview)).checked).toBe(4)
  await expect.poll(async () => (await lowContrastText(preview)).bad).toEqual([])
  await settings.getByRole('button', { name: '完成' }).click()

  await pickTheme(page, 'Graphite')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'graphite')
  await expect.poll(() => groundLightness(page)).toBeLessThan(0.3)
  await expect.poll(() => colorScheme(page)).toBe('dark')

  expect(errors).toEqual([])
})
