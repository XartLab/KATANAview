import { expect, test, type Page } from '@playwright/test'
import { SIM1, openPanel } from './support'

// 设置栏的无障碍（#220，#352 起设置窗改成停靠的设置栏）：勾选框都有读屏器读得出的名字（axe 的 aria-toggle-field-name），文字与底色的对比度够 4.5:1（axe 的 color-contrast）。
// axe 不是项目的依赖，这里直接量这两样：名字取浏览器算出来的无障碍名（toHaveAccessibleName），对比度按 WCAG 公式用算出来的文字色与
// 叠好的底色算。每个面板种类的每一页、图表上每个图层的页都量一遍（页签与标题下拉切页）。模拟行情下固定在 2026-10-08 03:00 UTC，不拍截图。

const LAYERS = [
  { id: 'rsi', ref: 'rsi', hidden: false },
  { id: 'c1', ref: 'compare', hidden: false, params: { symbol: 'SIM2USDT.P@sim', color: '#3c86d8' } },
]

async function openSettings(page: Page, kind: string, layers?: typeof LAYERS) {
  await openPanel(page, { kind, symbol: SIM1, width: 1400, height: 700, toolbar: true, settingsDock: true, layers })
  await page.setViewportSize({ width: 1500, height: 800 })
  await page.locator('.kc-tool[aria-label="设置"]').click()
  await expect(page.locator('.kc-dock')).toBeVisible()
}

/**
 * 页签（面板本体的每一页，含收进 ⌄ 菜单的）与对象下拉里的每个对象（图层）都点一遍，对每一页跑 check。
 * 页签先点第一个，再按 → 逐个走（收起的页签选中后会换进条里）。
 */
async function eachPage(page: Page, check: (name: string) => Promise<void>) {
  const first = page.locator('.kc-dock-tab').first()
  const more = page.getByRole('button', { name: '全部页签' })
  let total = await page.locator('.kc-dock-tab').count()
  if (await more.count()) {
    await more.click()
    total = await page.getByRole('menu', { name: '全部页签' }).locator('[role^="menuitem"]').count()
    await page.keyboard.press('Escape')
  }
  expect(total).toBeGreaterThan(0)
  await first.click()
  for (let i = 0; i < total; i++) {
    if (i > 0) await page.keyboard.press('ArrowRight')
    await expect(page.locator('.kc-dock-tab[aria-selected="true"]')).toBeVisible()
    await check(await page.locator('.kc-dock-tab[aria-selected="true"]').innerText())
  }
  const menu = page.locator('.kc-dock-object.is-menu')
  if (!(await menu.count())) return
  await menu.click()
  const objects = page.getByRole('menu', { name: '设置对象' }).locator('[role^="menuitem"]')
  const count = await objects.count()
  await page.keyboard.press('Escape')
  for (let i = 1; i < count; i++) {
    await menu.click()
    const item = page.getByRole('menu', { name: '设置对象' }).locator('[role^="menuitem"]').nth(i)
    const name = await item.innerText()
    await item.click()
    await expect(menu).toContainText(name.trim())
    await check(`图层 ${name.trim()}`)
  }
}

/** 勾选框、开关（role=checkbox / switch）都有无障碍名。 */
async function expectNamed(page: Page, where: string) {
  const boxes = await page.locator('.kc-dock [role="checkbox"], .kc-dock [role="switch"]').all()
  for (const [index, box] of boxes.entries())
    await expect(box, `${where}：第 ${index + 1} 个勾选框没有名字`).toHaveAccessibleName(/\S/)
}

/**
 * 设置栏里每一段文字的对比度：文字色对着往上叠好的底色（半透明的底一层层叠到不透明的）。
 * 返回不到 4.5:1 的文字（最多 5 条）。10px 以上的正文要 4.5:1（WCAG AA，axe 的 color-contrast 同此）。
 */
const lowContrast = (page: Page) =>
  page.evaluate(() => {
    type Rgba = [number, number, number, number]
    const parse = (text: string): Rgba => {
      const found = text.match(/[\d.]+/g)?.map(Number) ?? [0, 0, 0, 0]
      return [found[0], found[1], found[2], found[3] ?? 1]
    }
    const over = (top: Rgba, below: Rgba): Rgba => {
      const alpha = top[3] + below[3] * (1 - top[3])
      const mix = (a: number, b: number) => (a * top[3] + b * below[3] * (1 - top[3])) / (alpha || 1)
      return [mix(top[0], below[0]), mix(top[1], below[1]), mix(top[2], below[2]), alpha]
    }
    const luminance = ([r, g, b]: Rgba) => {
      const channel = (value: number) => {
        const unit = value / 255
        return unit <= 0.03928 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4
      }
      return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
    }
    const backdrop = (element: Element): Rgba => {
      const layers: Rgba[] = []
      for (let node: Element | null = element; node; node = node.parentElement) {
        const color = parse(getComputedStyle(node).backgroundColor)
        if (color[3] > 0) layers.push(color)
        if (color[3] === 1) break
      }
      return layers.reduceRight((below, top) => over(top, below), [0, 0, 0, 1] as Rgba)
    }
    const failures: string[] = []
    const walker = document.createTreeWalker(document.querySelector('.kc-dock')!, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const element = node.parentElement
      if (!element || !node.textContent?.trim() || element.closest('[aria-hidden="true"], .kc-visually-hidden'))
        continue
      const style = getComputedStyle(element)
      if (style.visibility === 'hidden' || element.getClientRects().length === 0) continue
      const foreground = over(parse(style.color), backdrop(element))
      const light = luminance(foreground)
      const dark = luminance(backdrop(element))
      const ratio = (Math.max(light, dark) + 0.05) / (Math.min(light, dark) + 0.05)
      // 禁用的控件不要求对比度（WCAG 例外）。
      if (ratio < 4.5 && !element.closest('[disabled], [aria-disabled="true"], [data-disabled]'))
        failures.push(
          `${ratio.toFixed(2)}:1「${node.textContent.trim().slice(0, 12)}」 <${element.tagName.toLowerCase()} class="${element.className}">`,
        )
    }
    return failures.slice(0, 5)
  })

for (const [kind, layers] of [
  ['chart', LAYERS],
  ['positions', undefined],
  ['smartTape', undefined],
  ['bookDelta', undefined],
] as const) {
  test(`设置栏（${kind}）：勾选框都有名字，文字对比度够 4.5:1`, async ({ page }) => {
    await openSettings(page, kind, layers as typeof LAYERS | undefined)
    await eachPage(page, async (name) => {
      await expectNamed(page, `${kind} · ${name}`)
      expect(await lowContrast(page), `${kind} · ${name}：对比度不够的文字`).toEqual([])
    })
  })
}
