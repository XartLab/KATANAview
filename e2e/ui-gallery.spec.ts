// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator, type Page } from '@playwright/test'
import { summarize, type CoverageMap } from '../packages/ui/docs/coverage-core'
import coverageMap from '../packages/ui/docs/coverage-map.json' with { type: 'json' }
import { GROUPS, PAGES } from '../packages/ui/gallery/registry'

// @katanaview/ui 的组件文档站（packages/ui/gallery，测试台的 /ui-gallery.html，#1838、#1860）：在真浏览器里看用户看到的。
// 每个件在 Console 与 Graphite 两个主题下各跑一遍：看得见、有尺寸；悬停与按下底色真的变；勾选与开关点了翻转；
// 菜单键盘 ↓ Enter 选中、子菜单 → 开 ← 关、位置对；对话框 Esc 关、焦点回到触发处；Tailwind 的类压得过旧样式；入场动效是我们的。
//（#1777 的 components-gallery.spec.ts 里基础件与动效的断言并到这里；任务清单样板没有搬，它的断言一并去掉。）

test.use({ viewport: { width: 1100, height: 1500 } })

const THEMES = ['console', 'graphite'] as const

// 文档站（#1860）：一页一个组件，地址 #/<件名>，预览容器带 data-gallery=<件名>。?theme= 指定主题（不带是 Console）。
const open = async (page: Page, theme: (typeof THEMES)[number], id = 'button') => {
  await page.goto(`/ui-gallery.html?theme=${theme}#/${id}`)
  await page.locator(`[data-gallery="${id}"]`).waitFor()
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
}
/** 换到另一页：点左侧目录的链接（单页应用，不重载，主题与页面状态都留着）。 */
const show = async (page: Page, id: string) => {
  await page.getByRole('navigation', { name: '组件' }).getByRole('link', { name: id, exact: true }).click()
  await page.locator(`[data-gallery="${id}"]`).waitFor()
}
const section = (page: Page, id: string) => page.locator(`[data-gallery="${id}"]`)
const bg = (locator: Locator) => locator.evaluate((element) => getComputedStyle(element).backgroundColor)
const token = (page: Page, name: string) =>
  page.evaluate((variable) => {
    const probe = document.createElement('i')
    probe.style.backgroundColor = `var(${variable})`
    document.body.append(probe)
    const color = getComputedStyle(probe).backgroundColor
    probe.remove()
    return color
  }, name)
const radius = (page: Page, name: string) =>
  page.evaluate((variable) => {
    const probe = document.createElement('i')
    probe.style.borderTopLeftRadius = `var(${variable})`
    document.body.append(probe)
    const value = getComputedStyle(probe).borderTopLeftRadius
    probe.remove()
    return value
  }, name)
/** 任何 CSS 颜色写法（rgb、oklab、color-mix 的结果）统一画到一个像素上读出 [r, g, b, a]：Tailwind 的 border-white/7 算出来是 oklab，旧 CSS 写的是 rgba，同一个颜色。 */
const rgba = (page: Page, color: string) =>
  page.evaluate((value) => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 1
    const context = canvas.getContext('2d', { willReadFrequently: true })!
    context.fillStyle = value
    context.fillRect(0, 0, 1, 1)
    const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data
    return [r, g, b, Math.round((a! / 255) * 100) / 100]
  }, color)
/** 把一条 CSS 声明（可以带 var()）放到探针上，读它算出来的值（fontSize：em 单位的值按这个字号算，字距就是）：旧皮肤写的是 token，和菜单上算出来的比。 */
const resolved = (page: Page, property: string, value: string, fontSize = '') =>
  page.evaluate(
    ([property, value, fontSize]) => {
      const probe = document.createElement('i')
      if (fontSize) probe.style.fontSize = fontSize
      probe.style.setProperty(property!, value!)
      document.body.append(probe)
      const out = getComputedStyle(probe).getPropertyValue(property!)
      probe.remove()
      return out
    },
    [property, value, fontSize],
  )
/** 一个元素某条属性算出来的颜色，画到一个像素上读成 [r, g, b, a]（color-mix 的结果可能是 color(srgb …)，直接比字符串不稳）。 */
const colorAt = (page: Page, locator: Locator, property: string) =>
  locator
    .evaluate((element, name) => getComputedStyle(element).getPropertyValue(name), property)
    .then((value) => rgba(page, value))
const settled = (page: Page) =>
  page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'))

/**
 * 入场中途取样：弹层一出现就把入场动画停在 15% 处，读那一帧的 opacity 与 translate，再让它走完。
 * 只看 animation-name 和放完的样子，keyframes 改空也绿；这里量的是动画真的在动。（opacity 取 0 与 1 之间，上移量取 0 与起点之间。）
 */
const armMidFrame = (page: Page, selector: string, animationName: string) =>
  page.evaluate(
    ([selector, animationName]) => {
      const w = window as unknown as { __mid?: unknown }
      w.__mid = undefined
      const observer = new MutationObserver(() => {
        const el = document.querySelector<HTMLElement>(selector)
        const animation = el?.getAnimations().find((a) => (a as CSSAnimation).animationName === animationName)
        if (!el || !animation) return
        observer.disconnect()
        animation.pause()
        animation.currentTime = Number(animation.effect!.getComputedTiming().duration) * 0.15
        const style = getComputedStyle(el)
        const lift = /([\d.]+)px\)?\s*$/.exec(style.translate)
        w.__mid = { opacity: Number(style.opacity), lift: lift ? Number(lift[1]) : null, translate: style.translate }
        animation.finish()
      })
      observer.observe(document.body, { childList: true, subtree: true, attributes: true })
    },
    [selector, animationName],
  )
const midFrame = async (page: Page) => {
  const handle = await page.waitForFunction(() => (window as unknown as { __mid?: unknown }).__mid)
  return (await handle.jsonValue()) as { opacity: number; lift: number | null; translate: string }
}

for (const theme of THEMES) {
  test.describe(`组件文档站 · ${theme}`, () => {
    test('每一页的预览都看得见、有尺寸，每个能点的件都有尺寸，页上没有报错', async ({ page }) => {
      const errors: string[] = []
      page.on('pageerror', (error) => errors.push(error.message))
      page.on('console', (message) => message.type() === 'error' && errors.push(message.text()))
      await open(page, theme, PAGES[0].id)
      // 每个能点的件：按钮、勾选、开关、触发器、页签、折叠标题，逐个量尺寸。
      const selector =
        '[data-slot="button"], [data-slot="checkbox"], [data-slot="switch"], [data-slot="dropdown-menu-trigger"], [data-slot="tabs-trigger"], [data-slot="accordion-trigger"]'
      let count = 0
      for (const { id } of PAGES) {
        await show(page, id)
        const box = await section(page, id).boundingBox()
        expect(box?.width, `${id} 的宽`).toBeGreaterThan(200)
        expect(box?.height, `${id} 的高`).toBeGreaterThan(40)
        const controls = section(page, id).locator(selector)
        const here = await controls.count()
        count += here
        for (let index = 0; index < here; index++) {
          const controlBox = await controls.nth(index).boundingBox()
          expect(controlBox && controlBox.width > 0 && controlBox.height > 0, `${id} 第 ${index} 个控件有尺寸`).toBe(
            true,
          )
        }
      }
      expect(count).toBeGreaterThan(25)
      // 提示默认开着：里面有字、有底色。
      await show(page, 'tooltip')
      const tip = page.locator('[data-slot="tooltip-content"]')
      await expect(tip).toBeVisible()
      expect(await bg(tip)).not.toBe('rgba(0, 0, 0, 0)')
      expect(errors).toEqual([])
    })

    test('按钮：Tailwind 的类压得过旧样式；悬停和按下底色各变一次；禁用的不响应', async ({ page }) => {
      await open(page, theme, 'button')
      const button = section(page, 'button').getByRole('button', { name: 'default', exact: true })
      // 30 高、圆角取 token（不是浏览器原生按钮的样子：没有灰底、没有 2px 凸边框）。
      expect(Math.round((await button.boundingBox())!.height)).toBe(30)
      await expect(button).toHaveCSS('border-top-width', '1px')
      // 字号档 k-text-data（tokens.css：500 12px/16px）。档类被 cn 误删时按钮会退回祖先的 13px/400。
      await expect(button).toHaveCSS('font-size', '12px')
      await expect(button).toHaveCSS('font-weight', '500')
      const rest = await bg(button)
      expect(rest).toMatch(/\/ 0\.04\)$|, 0\.04\)$/)
      await button.hover()
      await settled(page)
      const hover = await bg(button)
      expect(hover).not.toBe(rest)
      await page.mouse.down()
      await settled(page)
      const pressed = await bg(button)
      expect(pressed).not.toBe(hover)
      await expect(button).toHaveCSS('scale', '0.97')
      await page.mouse.up()
      // 主按钮的底是主题的 ink-100，两个主题各一个色；
      const primary = section(page, 'button').getByRole('button', { name: 'primary', exact: true })
      const ink = await token(page, '--ink-100')
      expect(await bg(primary)).toBe(ink)
      // 禁用的：悬停也不变底色。
      const disabled = section(page, 'button').getByRole('button', { name: 'default 禁用' })
      await expect(disabled).toBeDisabled()
      const before = await bg(disabled)
      await disabled.hover({ force: true })
      await settled(page)
      expect(await bg(disabled)).toBe(before)
    })

    test('键盘 Tab 到按钮有焦点环（取 --focus-ring，2px）', async ({ page }) => {
      await open(page, theme)
      // 点一下预览前面的标题（把键盘的起点放在这里），再按 Tab：落到第一个按钮上（键盘到达的焦点才画焦点环）。
      await page.getByRole('heading', { level: 1 }).click()
      await page.keyboard.press('Tab')
      const focused = page.locator(':focus')
      await expect(focused).toHaveAttribute('data-slot', 'button')
      await expect(focused).toHaveCSS('outline-style', 'solid')
      await expect(focused).toHaveCSS('outline-width', '2px')
      const ring = await page.evaluate(() => {
        const probe = document.createElement('i')
        probe.style.color = 'var(--focus-ring)'
        document.body.append(probe)
        const color = getComputedStyle(probe).color
        probe.remove()
        return color
      })
      await expect(focused).toHaveCSS('outline-color', ring)
    })

    test('勾选与开关：点了翻转，开关的圆钮真的挪过去，轨道换成强调色', async ({ page }) => {
      await open(page, theme, 'checkbox')
      const boxes = section(page, 'checkbox')
      const check = boxes.getByRole('checkbox', { name: '未勾', exact: true })
      await expect(check).toHaveAttribute('aria-checked', 'false')
      const checkRest = await bg(check)
      await check.click()
      await expect(check).toHaveAttribute('aria-checked', 'true')
      await settled(page)
      expect(await bg(check)).not.toBe(checkRest)
      // 组件卡的样子：勾上后中心一块 6 × 6 的强调色发光方块（LED），框是暗橙边、暗橙底，不是勾。
      const led = check.locator('[data-slot="checkbox-indicator"]')
      const ledBox = (await led.boundingBox())!
      const checkBox = (await check.boundingBox())!
      expect([Math.round(checkBox.width), Math.round(checkBox.height)]).toEqual([14, 14])
      expect([Math.round(ledBox.width), Math.round(ledBox.height)]).toEqual([6, 6])
      expect(Math.abs(ledBox.x + 3 - (checkBox.x + 7))).toBeLessThanOrEqual(0.5)
      expect(Math.abs(ledBox.y + 3 - (checkBox.y + 7))).toBeLessThanOrEqual(0.5)
      expect(await bg(led)).toBe(await token(page, '--signal-orange'))
      const glow = await page.evaluate(() => {
        const probe = document.createElement('i')
        probe.style.boxShadow = 'var(--glow-orange)'
        document.body.append(probe)
        const shadow = getComputedStyle(probe).boxShadow
        probe.remove()
        return shadow
      })
      // Tailwind 的 shadow 工具类前面垫着四层透明占位，发光是最后两层。
      expect((await led.evaluate((el) => getComputedStyle(el).boxShadow)).endsWith(glow)).toBe(true)
      expect(await check.evaluate((el) => getComputedStyle(el).borderTopColor)).toBe(
        await page.evaluate(() => {
          const probe = document.createElement('i')
          probe.style.borderTop = '1px solid var(--signal-orange-dim)'
          document.body.append(probe)
          const color = getComputedStyle(probe).borderTopColor
          probe.remove()
          return color
        }),
      )
      await expect(check.locator('svg')).toHaveCount(0)
      await check.click()
      await expect(check).toHaveAttribute('aria-checked', 'false')
      // 键盘空格也能翻。
      await check.focus()
      await page.keyboard.press('Space')
      await expect(check).toHaveAttribute('aria-checked', 'true')

      await show(page, 'switch')
      const toggle = section(page, 'switch').getByRole('switch', { name: '关', exact: true })
      const thumb = toggle.locator('[data-slot="switch-thumb"]')
      const place = async () => (await thumb.boundingBox())!.x - (await toggle.boundingBox())!.x
      await expect(toggle).toHaveAttribute('aria-checked', 'false')
      const trackOf = toggle.locator('[data-slot="switch-track"]')
      const off = { x: await place(), track: await bg(trackOf) }
      await toggle.click()
      await expect(toggle).toHaveAttribute('aria-checked', 'true')
      await settled(page)
      // 圆钮右移 16px（轨道 34、圆钮 14、两边各留 2），轨道是强调色。
      expect(Math.round((await place()) - off.x)).toBe(16)
      const orange = await token(page, '--signal-orange')
      await page.mouse.move(0, 0)
      await settled(page)
      expect(await bg(trackOf)).toBe(orange)
      expect(await bg(trackOf)).not.toBe(off.track)
      // 外层盒 40 × 28（行高与焦点环按它，#1838 迁移不变），里面可见的轨道 34 × 18。
      const outer = (await toggle.boundingBox())!
      const track = (await trackOf.boundingBox())!
      expect([Math.round(outer.width), Math.round(outer.height)]).toEqual([40, 28])
      expect([Math.round(track.width), Math.round(track.height)]).toEqual([34, 18])
    })

    test('下拉菜单：键盘 ↓ Enter 选中；子菜单 → 开、← 关，位置照 #1832', async ({ page }) => {
      await open(page, theme, 'dropdown-menu')
      const trigger = section(page, 'dropdown-menu').getByRole('button', { name: '菜单', exact: true })
      const triggerBox = (await trigger.boundingBox())!
      await trigger.focus()
      await page.keyboard.press('Enter')
      const menu = page.getByRole('menu')
      await expect(menu).toBeVisible()
      // 顶层菜单：触发器下方 2px，行 30 高。
      await settled(page)
      const menuBox = (await menu.boundingBox())!
      expect(Math.round(menuBox.y - (triggerBox.y + triggerBox.height))).toBe(2)
      const first = menu.getByRole('menuitem', { name: '添加组件' })
      await expect(first).toBeFocused()
      expect(Math.round((await first.boundingBox())!.height)).toBe(30)
      // ↓ ↓ 走过已禁用的一项落到「显示网格」，Enter 选中：菜单收起、焦点回触发器、再开时它的勾没了。
      await page.keyboard.press('ArrowDown')
      await expect(menu.getByRole('menuitem', { name: '编辑布局' })).toBeFocused()
      await page.keyboard.press('ArrowDown')
      const grid = menu.getByRole('menuitemcheckbox', { name: '显示网格' })
      await expect(grid).toBeFocused()
      await expect(grid).toHaveAttribute('aria-checked', 'true')
      await page.keyboard.press('Enter')
      await expect(menu).toHaveCount(0)
      await expect(trigger).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(first).toBeFocused()
      await expect(page.getByRole('menuitemcheckbox', { name: '显示网格' })).toHaveAttribute('aria-checked', 'false')
      // 单选：走到「紧凑」Enter，再开它被选中。
      const compact = page.getByRole('menuitemradio', { name: '紧凑' })
      for (const name of ['编辑布局', '显示网格', '正常', '紧凑']) {
        await page.keyboard.press('ArrowDown')
        await expect(
          page
            .getByRole('menuitem', { name })
            .or(page.getByRole('menuitemcheckbox', { name }))
            .or(page.getByRole('menuitemradio', { name })),
        ).toBeFocused()
      }
      await expect(compact).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(menu).toHaveCount(0)
      // 同上：焦点回到触发器再按 Enter 重开（Radix 收完菜单才还焦点）
      await expect(trigger).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(first).toBeFocused()
      await expect(page.getByRole('menuitemradio', { name: '紧凑' })).toHaveAttribute('aria-checked', 'true')

      // 子菜单：走到「更多」，→ 打开，第一项拿焦点；位置是父项（不是菜单边）右边 2px、第一项与父项同一行（alignOffset -7）。
      const parent = menu.getByRole('menuitem', { name: '更多' })
      for (const name of ['编辑布局', '显示网格', '正常', '紧凑']) {
        await page.keyboard.press('ArrowDown')
        await expect(
          page.getByRole(
            name === '显示网格' ? 'menuitemcheckbox' : name === '编辑布局' ? 'menuitem' : 'menuitemradio',
            { name },
          ),
        ).toBeFocused()
      }
      await page.keyboard.press('ArrowDown')
      await expect(parent).toBeFocused()
      await page.keyboard.press('ArrowRight')
      const sub = page.getByRole('menuitem', { name: '导出为图片' })
      await expect(sub).toBeVisible()
      await expect(sub).toBeFocused()
      await settled(page)
      const [parentBox, subBox, subMenuBox] = [
        (await page.locator('[data-slot="dropdown-menu-sub-trigger"]').boundingBox())!,
        (await sub.boundingBox())!,
        (await page.locator('[data-slot="dropdown-menu-sub-content"]').boundingBox())!,
      ]
      expect(Math.round(subMenuBox.x - (parentBox.x + parentBox.width))).toBe(2)
      // 实测差 1.25px（alignOffset -7 是 #1832 的值，边框与内边距合起来不是整 7），容差 1.5。
      expect(Math.abs(subBox.y - parentBox.y)).toBeLessThanOrEqual(1.5)
      // ← 关子菜单，焦点回到父项。
      await page.keyboard.press('ArrowLeft')
      await expect(sub).toHaveCount(0)
      await expect(parent).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(menu).toHaveCount(0)
    })

    test('菜单皮肤：每个数一项项对旧皮肤（旧值取自 main 的 src/ui/ui.css，行号为 2026-11-13 的 ca7ef061）', async ({
      page,
    }) => {
      await open(page, theme, 'dropdown-menu')
      await section(page, 'dropdown-menu').getByRole('button', { name: '菜单', exact: true }).click()
      const menu = page.getByRole('menu')
      await expect(menu).toBeVisible()
      await settled(page)
      const css = (target: Locator, props: string[]) =>
        target.evaluate((element, names) => {
          const style = getComputedStyle(element)
          return Object.fromEntries(names.map((name) => [name, style.getPropertyValue(name)]))
        }, props)
      // 弹层：.k-pop（ui.css:453）。min-width 180（:454）· padding 6（:457）· 圆角 --radius-overlay（:460）· 底 --bg-400（:458）· 字色 --ink-200（:464）·
      // 边框 1px 7% 白（:459）· 阴影 0 16 48 + 0 2 8（:461-463）· 字号 body 13（:465）· line-height 1（:466）。
      const pop = await css(menu, [
        'min-width',
        'padding-top',
        'padding-left',
        'border-top-left-radius',
        'background-color',
        'color',
        'border-top-width',
        'border-top-color',
        'box-shadow',
        'font-size',
        'line-height',
      ])
      expect(pop['min-width']).toBe('180px')
      expect([pop['padding-top'], pop['padding-left']]).toEqual(['6px', '6px'])
      expect(pop['border-top-left-radius']).toBe(await radius(page, '--radius-overlay'))
      expect(pop['background-color']).toBe(await token(page, '--bg-400'))
      expect(pop.color).toBe(await token(page, '--ink-200'))
      expect(pop['border-top-width']).toBe('1px')
      expect(await rgba(page, pop['border-top-color']!)).toEqual(await rgba(page, 'rgba(255, 255, 255, 0.07)'))
      expect(pop['box-shadow']).toContain('rgba(0, 0, 0, 0.55) 0px 16px 48px 0px')
      expect(pop['box-shadow']).toContain('rgba(0, 0, 0, 0.3) 0px 2px 8px 0px')
      expect(pop['font-size']).toBe('13px')
      expect(pop['line-height']).toBe('13px')

      // 行：.k-pop-item（ui.css:487）。高 30（:492）· padding 0 8（:493）· 圆角 6（:494）· 间距 12（:491，来自 :474 的变量）· 不换行（:497）· 指针手形（:496）· 过渡 background-color、color 0.1s（:499-501）。
      const row = menu.getByRole('menuitem', { name: '编辑布局' })
      const item = await css(row, [
        'height',
        'padding-left',
        'padding-top',
        'border-top-left-radius',
        'column-gap',
        'white-space',
        'cursor',
        'display',
        'justify-content',
        'transition-property',
        'transition-duration',
        'color',
      ])
      expect(item.height).toBe('30px')
      expect([item['padding-left'], item['padding-top']]).toEqual(['8px', '0px'])
      expect(item['border-top-left-radius']).toBe('6px')
      expect(item['column-gap']).toBe('12px')
      expect([item['white-space'], item.cursor, item.display, item['justify-content']]).toEqual([
        'nowrap',
        'pointer',
        'flex',
        'space-between',
      ])
      expect(item['transition-property']).toBe('background-color, color')
      expect(item['transition-duration']).toBe('0.1s')
      expect(item.color).toBe(await token(page, '--ink-200'))

      // 悬停：[data-highlighted]（:503）4% 白底、字色 --ink-100（:504-505）。
      await row.hover()
      await expect(row).toHaveAttribute('data-highlighted', '')
      await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'))
      expect(await rgba(page, await bg(row))).toEqual(await rgba(page, 'rgba(255, 255, 255, 0.04)'))
      await expect(row).toHaveCSS('color', await token(page, '--ink-100'))

      // 禁用：[data-disabled]（:522）opacity .6 · 字色 --ink-300 · 手形 default（:523-526）。
      const disabled = await css(menu.getByRole('menuitem', { name: '已禁用的一项' }), ['opacity', 'color', 'cursor'])
      expect(disabled).toEqual({ opacity: '0.6', color: await token(page, '--ink-300'), cursor: 'default' })

      // 勾选行选中：[data-checked]（:518）字色 --ink-100（:519）· 500（:520）；勾选列 .k-pop-check（:562）宽 10（:564）· 色 --signal-orange（:565）· 字号 caption（:566）。
      const grid = menu.getByRole('menuitemcheckbox', { name: '显示网格' })
      const checked = await css(grid, ['color', 'font-weight'])
      expect(checked).toEqual({ color: await token(page, '--ink-100'), 'font-weight': '500' })
      const check = await css(grid.locator('.k-pop-check'), ['width', 'color', 'font-size'])
      expect(check.width).toBe('10px')
      expect(check.color).toBe(await token(page, '--signal-orange'))
      expect(check['font-size']).toBe('11px')

      // 分隔线：.k-pop-sep（:568）高 1（:569）· 上下外边距 4、左右 -6（:570）· 7% 白（:571）。
      const sep = await css(menu.locator('.k-pop-sep').first(), [
        'height',
        'margin-top',
        'margin-left',
        'background-color',
      ])
      expect({ ...sep, 'background-color': await rgba(page, sep['background-color']!) }).toEqual({
        height: '1px',
        'margin-top': '4px',
        'margin-left': '-6px',
        'background-color': await rgba(page, 'rgba(255, 255, 255, 0.07)'),
      })

      // 分组小标题：.k-pop-group（:574）padding 8 8 4（:575）· --ink-200（:576）· micro 10 · sans 字族（:577）· line-height 1.5（:578）· 字距 --text-micro-tracking（:579）· 大写（:580）。
      const group = await css(menu.locator('.k-pop-group'), [
        'padding-top',
        'padding-left',
        'padding-bottom',
        'color',
        'font-size',
        'text-transform',
        'letter-spacing',
        'line-height',
        'font-family',
      ])
      expect(group).toEqual({
        'padding-top': '8px',
        'padding-left': '8px',
        'padding-bottom': '4px',
        color: await token(page, '--ink-200'),
        'font-size': '10px',
        'text-transform': 'uppercase',
        'letter-spacing': await resolved(page, 'letter-spacing', 'var(--text-micro-tracking)', '10px'),
        'line-height': '15px',
        'font-family': await resolved(page, 'font-family', 'var(--font-sans)'),
      })

      // 快捷键方块：.k-kbd（:586）min 宽 20 · 高 20 · padding 0 4 · 圆角 4 · 6% 白底 · 12% 白边 · 500。
      const kbd = await css(menu.locator('.k-kbd'), [
        'min-width',
        'height',
        'padding-left',
        'border-top-left-radius',
        'background-color',
        'border-top-color',
        'font-weight',
      ])
      expect({
        ...kbd,
        'background-color': await rgba(page, kbd['background-color']!),
        'border-top-color': await rgba(page, kbd['border-top-color']!),
      }).toEqual({
        'min-width': '20px',
        height: '20px',
        'padding-left': '4px',
        'border-top-left-radius': '4px',
        'background-color': await rgba(page, 'rgba(255, 255, 255, 0.06)'),
        'border-top-color': await rgba(page, 'rgba(255, 255, 255, 0.12)'),
        'font-weight': '500',
      })

      // 二级触发器行尾的箭头：.k-pop-more（:549）--ink-300（:552）· 13px（:558-560）。
      const arrow = menu.getByRole('menuitem', { name: '更多' }).locator('.k-pop-more')
      expect(await css(arrow, ['color'])).toEqual({ color: await token(page, '--ink-300') })
      const svg = (await arrow.locator('svg').boundingBox())!
      expect([Math.round(svg.width), Math.round(svg.height)]).toEqual([13, 13])
    })

    test('菜单入场：从触发处轻升（淡入加上移的弹簧），不是从中心长出来', async ({ page }) => {
      await open(page, theme, 'dropdown-menu')
      await armMidFrame(page, '[role="menu"]', 'kc-pop-in')
      await section(page, 'dropdown-menu').getByRole('button', { name: '菜单', exact: true }).click()
      const menu = page.getByRole('menu')
      await expect(menu).toBeVisible()
      // 中途那一帧：半透明、已经上移了一部分但还没到位（keyframes 是 opacity 0 → 1、translate 0 4px → 0）。
      const mid = await midFrame(page)
      expect(mid.opacity, '入场中途 opacity 在 0 与 1 之间').toBeGreaterThan(0)
      expect(mid.opacity).toBeLessThan(1)
      expect(mid.lift, `入场中途还差一点上移（translate: ${mid.translate}）`).toBeGreaterThan(0)
      expect(mid.lift).toBeLessThan(4)
      await expect(menu).toHaveCSS('animation-name', 'kc-pop-in')
      // 起点在触发处那一侧（Radix 的 --radix-popper-transform-origin），不是元素中心。
      expect(await menu.evaluate((el) => getComputedStyle(el).transformOrigin)).not.toBe('50% 50%')
      await settled(page)
      await expect(menu).toHaveCSS('opacity', '1')
      await expect(menu).toHaveCSS('scale', /^(none|1)$/)
    })

    test('右键菜单：右键开、行与皮肤同下拉菜单；→ 开二级、Esc 只关二级、再 Esc 关整个菜单', async ({ page }) => {
      await open(page, theme, 'context-menu')
      const area = page.locator('[data-gallery-ctx]')
      await area.click({ button: 'right' })
      const menu = page.getByRole('menu', { name: '面板菜单' })
      await expect(menu).toBeVisible()
      await settled(page)
      // 行 30 高，皮肤与下拉菜单一样（取同一份样式）。
      const row = menu.getByRole('menuitem', { name: '克隆面板' })
      expect(Math.round((await row.boundingBox())!.height)).toBe(30)
      await expect(menu).toHaveCSS('padding-top', '6px')
      expect(await menu.evaluate((el) => getComputedStyle(el).boxShadow)).toContain('rgba(0, 0, 0, 0.55) 0px 16px 48px')
      // 键盘：↓ 走到「更多」，→ 开二级（开在右边 2px），Esc 只关二级、焦点回到「更多」。
      await page.keyboard.press('ArrowDown')
      await expect(row).toBeFocused()
      await page.keyboard.press('ArrowDown')
      await expect(menu.getByRole('menuitemcheckbox', { name: '显示网格' })).toBeFocused()
      await page.keyboard.press('ArrowDown')
      const parent = menu.getByRole('menuitem', { name: '更多' })
      await expect(parent).toBeFocused()
      await page.keyboard.press('ArrowRight')
      const sub = page.getByRole('menuitem', { name: '导出为图片' })
      await expect(sub).toBeFocused()
      await settled(page)
      const parentBox = (await parent.boundingBox())!
      const subMenu = page.getByRole('menu', { name: '更多' })
      expect(Math.round((await subMenu.boundingBox())!.x - (parentBox.x + parentBox.width))).toBe(2)
      expect(Math.abs((await sub.boundingBox())!.y - parentBox.y)).toBeLessThanOrEqual(1.5)
      await page.keyboard.press('Escape')
      await expect(subMenu).toHaveCount(0)
      await expect(menu).toBeVisible()
      await expect(parent).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(menu).toHaveCount(0)
    })

    test('菜单项的 onSelect 一次点击只叫一次（下拉、右键、二级里的项）', async ({ page }) => {
      await open(page, theme, 'dropdown-menu')
      const calls = async () => JSON.parse((await page.locator('[data-gallery-calls]').textContent()) ?? '{}')
      // 下拉：鼠标点。Radix 在 pointerup 上选中，后到的 click 不该再叫一次。
      await section(page, 'dropdown-menu').getByRole('button', { name: '菜单', exact: true }).click()
      await page.getByRole('menuitem', { name: '添加组件' }).click()
      await expect(page.getByRole('menu')).toHaveCount(0)
      expect(await calls()).toEqual({ 添加组件: 1 })
      // 下拉：键盘 Enter。
      await section(page, 'dropdown-menu').getByRole('button', { name: '菜单', exact: true }).focus()
      await page.keyboard.press('Enter')
      await page.keyboard.press('Enter')
      await expect(page.getByRole('menu')).toHaveCount(0)
      expect(await calls()).toEqual({ 添加组件: 2 })
      // 右键菜单的一项、二级里的一项。
      await show(page, 'context-menu')
      await page.locator('[data-gallery-ctx]').click({ button: 'right' })
      await page.getByRole('menuitem', { name: '克隆面板' }).click()
      await expect(page.getByRole('menu')).toHaveCount(0)
      await page.locator('[data-gallery-ctx]').click({ button: 'right' })
      await page.getByRole('menuitem', { name: '更多' }).hover()
      await page.getByRole('menuitem', { name: '导出为图片' }).click()
      await expect(page.getByRole('menu')).toHaveCount(0)
      expect(await calls()).toEqual({ 添加组件: 2, 克隆面板: 1, '导出为图片（右键）': 1 })
    })

    test('代码打开的对话框（没有触发器）：Esc 关后焦点回到打开前的按钮；Tab 与 Shift+Tab 走一圈焦点不出对话框', async ({
      page,
    }) => {
      await open(page, theme, 'dialog')
      const opener = section(page, 'dialog').getByRole('button', { name: '代码开的对话框', exact: true })
      // 真实按键：Tab 走到按钮、回车打开（鼠标点也行，但键盘用户走的是这条路）。
      await opener.focus()
      await page.keyboard.press('Enter')
      const dialog = page.getByRole('dialog', { name: '由代码打开' })
      await expect(dialog).toBeVisible()
      // 焦点陷阱：Tab 走一圈（对话框里 4 个可聚焦件：输入、关闭钮、取消、确定，多按几圈），每一步焦点都还在对话框里。
      const inside = () => dialog.evaluate((el) => el.contains(document.activeElement))
      const seen = new Set<string>()
      for (let step = 0; step < 10; step++) {
        await page.keyboard.press('Tab')
        expect(await inside(), `Tab 第 ${step + 1} 下焦点在对话框里`).toBe(true)
        seen.add(
          await page.evaluate(
            () => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent ?? '',
          ),
        )
      }
      expect(seen.size, 'Tab 绕着对话框里的件转').toBeGreaterThanOrEqual(3)
      for (let step = 0; step < 10; step++) {
        await page.keyboard.press('Shift+Tab')
        expect(await inside(), `Shift+Tab 第 ${step + 1} 下焦点在对话框里`).toBe(true)
      }
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
      await expect(opener, '没有 DialogTrigger，焦点靠 DialogContent 记下的打开前焦点回位').toBeFocused()
    })

    test('对话框里的提示刚收起就按 Esc：一下就关对话框（收起中的提示不吞 Esc）', async ({ page }) => {
      await open(page, theme, 'dialog')
      await section(page, 'dialog').getByRole('button', { name: '代码开的对话框', exact: true }).click()
      const dialog = page.getByRole('dialog', { name: '由代码打开' })
      await expect(dialog).toBeVisible()
      const button = dialog.getByRole('button', { name: '带提示的按钮' })
      await button.hover()
      await expect(page.locator('[data-slot="tooltip-content"]')).toBeVisible()
      // 点按钮：提示立刻转 closed 开始收起，紧接着按 Esc（不等）。提示若还带着退场动画，它仍是最上层，会吞掉这一下。
      await button.click()
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0, { timeout: 1000 })
    })

    test('对话框：升起、居中；Esc 关；焦点回到触发处', async ({ page }) => {
      await open(page, theme, 'dialog')
      const trigger = section(page, 'dialog').getByRole('button', { name: '对话框', exact: true })
      await armMidFrame(page, '[role="dialog"]', 'kc-dialog-in')
      await trigger.click()
      const dialog = page.getByRole('dialog', { name: '恢复默认布局' })
      await expect(dialog).toBeVisible()
      // 中途那一帧：半透明，且比放完的位置低一点（keyframes 是 opacity 0 → 1、translate 往下 8px → 0）。
      const mid = await midFrame(page)
      expect(mid.opacity, '入场中途 opacity 在 0 与 1 之间').toBeGreaterThan(0)
      expect(mid.opacity).toBeLessThan(1)
      expect(mid.lift, `入场中途还差一点上移（translate: ${mid.translate}）`).toBeGreaterThan(0)
      expect(mid.lift).toBeLessThan(8)
      await expect(dialog).toHaveCSS('animation-name', 'kc-dialog-in')
      await settled(page)
      const box = (await dialog.boundingBox())!
      expect(Math.abs(box.x + box.width / 2 - 550)).toBeLessThan(2)
      expect(box.width).toBe(560)
      // 标题栏 50 高，关闭钮有名字。
      expect(Math.round((await dialog.locator('[data-slot="dialog-header"]').boundingBox())!.height)).toBe(50)
      await expect(dialog.getByRole('button', { name: '关闭' })).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
      await expect(trigger).toBeFocused()
      // 点「取消」也关。
      await trigger.click()
      await page.getByRole('dialog').getByRole('button', { name: '取消' }).click()
      await expect(page.getByRole('dialog')).toHaveCount(0)
    })

    test('对话框皮肤：逐项对旧皮肤（旧值取自 main 的 src/ui/ui.css，ca7ef061）', async ({ page }) => {
      await open(page, theme, 'dialog')
      await section(page, 'dialog').getByRole('button', { name: '对话框', exact: true }).click()
      const dialog = page.getByRole('dialog', { name: '恢复默认布局' })
      await expect(dialog).toBeVisible()
      await settled(page)
      const css = (target: Locator, props: string[]) =>
        target.evaluate((element, names) => {
          const style = getComputedStyle(element)
          return Object.fromEntries(names.map((name) => [name, style.getPropertyValue(name)]))
        }, props)
      // .k-dlg（ui.css:611）：宽 min(560, 100vw-24)（:619）· 圆角 14（:623）· 底 --bg-300（:621）· 9% 白边（:622）· 阴影 0 2 4 + 0 24 70（:624-626）· 字色 --ink-100（:628）· line-height 1.45（:630）· z-index 41（:613）。
      const box = await css(dialog, [
        'width',
        'border-top-left-radius',
        'background-color',
        'border-top-color',
        'border-top-width',
        'box-shadow',
        'color',
        'line-height',
        'z-index',
        'overflow',
      ])
      expect(box.width).toBe('560px')
      expect(box['border-top-left-radius']).toBe('14px')
      expect(box['background-color']).toBe(await token(page, '--bg-300'))
      expect(await rgba(page, box['border-top-color']!)).toEqual(await rgba(page, 'rgba(255, 255, 255, 0.09)'))
      expect(box['border-top-width']).toBe('1px')
      expect(box['box-shadow']).toContain('rgba(0, 0, 0, 0.5) 0px 2px 4px 0px')
      expect(box['box-shadow']).toContain('rgba(0, 0, 0, 0.45) 0px 24px 70px 0px')
      expect(box.color).toBe(await token(page, '--ink-100'))
      expect(box['z-index']).toBe('41')
      expect(box.overflow).toBe('hidden')
      // 背板 .k-dlg-backdrop（:600）：45% 黑（:604）· z-index 40（:603）。
      const backdrop = await css(page.locator('[data-slot="dialog-overlay"]'), ['background-color', 'z-index'])
      expect(await rgba(page, backdrop['background-color']!)).toEqual(await rgba(page, 'rgba(0, 0, 0, 0.45)'))
      expect(backdrop['z-index']).toBe('40')
      // 标题栏 .k-dlg-head（:647）：高 50 · padding 0 12 0 16（含关闭钮留的位置：旧值右 12，新的右 48 给关闭钮绝对定位）· 下边线 6% 白（:654）· 高 50（:652）· padding（:653）。
      const head = await css(dialog.locator('[data-slot="dialog-header"]'), [
        'height',
        'padding-left',
        'column-gap',
        'border-bottom-color',
      ])
      expect([head.height, head['padding-left'], head['column-gap']]).toEqual(['50px', '16px', '12px'])
      expect(await rgba(page, head['border-bottom-color']!)).toEqual(await rgba(page, 'rgba(255, 255, 255, 0.06)'))
      // 正文 .k-dlg-body（:672）padding 16 24 24（:676）· gap 8（:679）；脚 .k-dlg-foot（:681）padding 12 16（:687）· gap 8（:684）· 右对齐（:685）· 上边线 6% 白（:688）。
      const body = await css(dialog.locator('[data-slot="dialog-body"]'), [
        'padding-top',
        'padding-left',
        'padding-bottom',
        'row-gap',
      ])
      expect(body).toEqual({
        'padding-top': '16px',
        'padding-left': '24px',
        'padding-bottom': '24px',
        'row-gap': '8px',
      })
      const foot = await css(dialog.locator('[data-slot="dialog-footer"]'), [
        'padding-top',
        'padding-left',
        'column-gap',
        'justify-content',
        'border-top-color',
      ])
      expect({ ...foot, 'border-top-color': await rgba(page, foot['border-top-color']!) }).toEqual({
        'padding-top': '12px',
        'padding-left': '16px',
        'column-gap': '8px',
        'justify-content': 'flex-end',
        'border-top-color': await rgba(page, 'rgba(255, 255, 255, 0.06)'),
      })
    })

    test('弹层与提示：入场用我们的弹簧动画，从触发处长出来，放完是清楚的原大小', async ({ page }) => {
      await open(page, theme, 'popover')
      await armMidFrame(page, '[data-slot="popover-content"]', 'kc-pop-in')
      await section(page, 'popover').getByRole('button', { name: '弹层', exact: true }).click()
      const popover = page.locator('[data-slot="popover-content"]')
      await expect(popover).toBeVisible()
      const mid = await midFrame(page)
      expect(mid.opacity, '入场中途 opacity 在 0 与 1 之间').toBeGreaterThan(0)
      expect(mid.opacity).toBeLessThan(1)
      expect(mid.lift, `入场中途还差一点上移（translate: ${mid.translate}）`).toBeGreaterThan(0)
      expect(mid.lift).toBeLessThan(4)
      await expect(popover).toHaveCSS('animation-name', 'kc-pop-in')
      expect(await popover.evaluate((el) => getComputedStyle(el).transformOrigin)).not.toBe('50% 50%')
      await settled(page)
      await expect(popover).toHaveCSS('opacity', '1')
      await expect(popover).toHaveCSS('scale', /^(none|1)$/)
      expect(await bg(popover)).not.toBe('rgba(0, 0, 0, 0)')
      await page.keyboard.press('Escape')
      await expect(popover).toHaveCount(0)
    })

    test('字号档：按钮、sm 按钮、页签、提示、菜单行与分组标题、对话框标题都是 token 里的字号与字重', async ({
      page,
    }) => {
      await open(page, theme, 'button')
      const font = async (target: Locator) =>
        target.evaluate((el) => {
          const style = getComputedStyle(el)
          return [style.fontSize, style.fontWeight]
        })
      // tokens.css：title 600 15 / body 400 13 / data 500 12 / caption 400 11 / micro 600 10。
      expect(await font(section(page, 'button').getByRole('button', { name: 'default', exact: true }))).toEqual([
        '12px',
        '500',
      ])
      expect(await font(section(page, 'button').getByRole('button', { name: 'default sm', exact: true }))).toEqual([
        '11px',
        '600',
      ])
      // 间距刻度钉在 4px 一格（应用根字号是 13px，Tailwind 默认的 rem 会让 px-2 变 6.5px）。
      await expect(section(page, 'button').getByRole('button', { name: 'default sm', exact: true })).toHaveCSS(
        'padding-left',
        '8px',
      )
      expect(await font(section(page, 'button').getByRole('button', { name: 'primary', exact: true }))).toEqual([
        '12px',
        '700',
      ])
      await show(page, 'tabs')
      expect(await font(section(page, 'tabs').getByRole('tab', { name: '成交额榜', exact: true }))).toEqual([
        '12px',
        '500',
      ])
      await show(page, 'tooltip')
      expect(await font(page.locator('[data-slot="tooltip-content"]'))).toEqual(['12px', '400'])
      await show(page, 'dropdown-menu')
      const trigger = section(page, 'dropdown-menu').getByRole('button', { name: '菜单', exact: true })
      await trigger.click()
      expect(await font(page.getByRole('menuitem', { name: '编辑布局' }))).toEqual(['13px', '400'])
      expect(await font(page.locator('[data-slot="dropdown-menu-label"]'))).toEqual(['10px', '600'])
      expect(await font(page.locator('[data-slot="dropdown-menu-shortcut"]'))).toEqual(['11px', '500'])
      await page.keyboard.press('Escape')
      await show(page, 'dialog')
      await section(page, 'dialog').getByRole('button', { name: '对话框', exact: true }).click()
      expect(await font(page.locator('[data-slot="dialog-title"]'))).toEqual(['15px', '600'])
    })

    test('子菜单悬停延迟：悬停不到 100ms 不开，超过 100ms 开（Radix 默认）', async ({ page }) => {
      await open(page, theme, 'dropdown-menu')
      await section(page, 'dropdown-menu').getByRole('button', { name: '菜单', exact: true }).click()
      const parent = page.locator('[data-slot="dropdown-menu-sub-trigger"]')
      const box = (await parent.boundingBox())!
      const sub = page.getByRole('menuitem', { name: '导出为图片' })
      // 进到「更多」后马上离开（路过）：不开。
      await page.mouse.move(box.x + 10, box.y + 5)
      // browser-practice-allow fixed-wait: 模拟人手路过：指针在子菜单触发处只停 40 ms 就走开（比 Radix 写死的 100 ms 悬停延迟短），停留的时长就是被测的输入，没有「没发生」的状态可等
      await page.waitForTimeout(40)
      await page.mouse.move(box.x + 10, box.y - 60)
      // browser-practice-allow fixed-wait: 证明路过之后过了悬停延迟（100 ms）子菜单也没开（负向断言；延迟是 Radix 内部写死的定时器），没有「没发生」的状态可等
      await page.waitForTimeout(250)
      await expect(sub).toHaveCount(0)
      // 停住：过 100ms 开。
      await page.mouse.move(box.x + 10, box.y + 5)
      // browser-practice-allow fixed-wait: 证明停住 40 ms（不到 100 ms 悬停延迟）时子菜单还没开（负向断言；延迟是 Radix 内部写死的定时器），没有「没发生」的状态可等
      await page.waitForTimeout(40)
      await expect(sub).toHaveCount(0)
      await expect(sub).toBeVisible({ timeout: 1000 })
    })

    // 安全三角（#1832「0 关，靠自带的安全三角防误收」）：指针从「更多」斜着朝二级走，路上压过下面一行「删除看板」，
    // 二级不收、那一行不亮；对照：从「更多」直着往下到同一行（背离二级），二级收起、那一行亮。真人移动是一串 pointermove，不瞬移，所以逐步移。
    test('子菜单安全三角：斜着朝二级走、路过下一行不误收；直着往下走就收', async ({ page }) => {
      await open(page, theme, 'dropdown-menu')
      await section(page, 'dropdown-menu').getByRole('button', { name: '菜单', exact: true }).click()
      const parent = page.locator('[data-slot="dropdown-menu-sub-trigger"]')
      const below = page.getByRole('menuitem', { name: '删除看板' })
      const csv = page.getByRole('menuitem', { name: '导出为 CSV' })
      const from = (await parent.boundingBox())!
      const start = { x: from.x + 12, y: from.y + from.height / 2 }
      await page.mouse.move(start.x, start.y, { steps: 4 })
      await expect(csv).toBeVisible({ timeout: 1000 })
      const target = (await csv.boundingBox())!
      const row = (await below.boundingBox())!
      // 终点在二级末项的下半截：斜率够缓，直线才会先压过下面一行再进二级
      const end = { x: target.x + 8, y: target.y + target.height - 6 }
      // 前提：这条直线真的压过「删除看板」那一行（在那一行的高度上，x 还在菜单里），不然测不到「路过下一行」。
      const yMid = row.y + row.height / 2
      const xAtRow = start.x + ((end.x - start.x) * (yMid - start.y)) / (end.y - start.y)
      expect(yMid, '「删除看板」在起点与终点之间').toBeGreaterThan(start.y)
      expect(yMid).toBeLessThan(end.y + 1)
      expect(xAtRow, '直线在那一行的高度上还在菜单里').toBeLessThan(row.x + row.width - 2)

      const steps = 12
      let crossed = false
      for (let i = 1; i <= steps; i += 1) {
        const x = start.x + ((end.x - start.x) * i) / steps
        const y = start.y + ((end.y - start.y) * i) / steps
        await page.mouse.move(x, y)
        if (x < row.x + row.width && y > row.y && y < row.y + row.height) crossed = true
        await expect(csv, `第 ${i} 步：二级还开着`).toBeVisible({ timeout: 50 })
        await expect(below, `第 ${i} 步：路过的「删除看板」不亮`).not.toHaveAttribute('data-highlighted', /.*/, {
          timeout: 50,
        })
      }
      expect(crossed, '至少有一步落在「删除看板」那一行上').toBe(true)
      await expect(csv).toHaveAttribute('data-highlighted', /.*/)

      // 对照：回到「更多」，直着往下到「删除看板」（背离二级）：二级收起，那一行亮。
      await page.mouse.move(start.x, start.y, { steps: 6 })
      await expect(page.getByRole('menuitem', { name: '导出为 CSV' })).toBeVisible({ timeout: 1000 })
      await page.mouse.move(start.x, yMid, { steps: 6 })
      await expect(page.getByRole('menuitem', { name: '导出为 CSV' }), '背离二级：收起').toHaveCount(0, {
        timeout: 400,
      })
      await expect(below).toHaveAttribute('data-highlighted', /.*/)
    })

    test('页签与折叠：点页签换内容，底块滑到它底下；折叠标题点了收起展开', async ({ page }) => {
      await open(page, theme, 'tabs')
      const nav = section(page, 'tabs')
      const tab = (name: string) => nav.getByRole('tab', { name, exact: true })
      const pill = nav.locator('[data-slot="tabs-pill"]')
      await expect(tab('涨幅榜')).toHaveAttribute('aria-selected', 'true')
      const first = (await tab('涨幅榜').boundingBox())!
      await expect.poll(async () => Math.round((await pill.boundingBox())!.x)).toBe(Math.round(first.x))
      await expect(pill).toHaveCSS('transition-property', 'translate, width')
      await tab('换手榜').click()
      await expect(tab('换手榜')).toHaveAttribute('aria-selected', 'true')
      await expect(nav.getByText('换手榜的内容')).toBeVisible()
      await expect(nav.getByText('涨幅榜的内容')).toHaveCount(0)
      const third = (await tab('换手榜').boundingBox())!
      await expect.poll(async () => Math.round((await pill.boundingBox())!.x)).toBe(Math.round(third.x))
      // 禁用的页签点不动。
      await expect(tab('已禁用')).toBeDisabled()
      // 折叠。
      await show(page, 'accordion')
      const accordion = section(page, 'accordion')
      const head = accordion.getByRole('button', { name: '数据从哪来' })
      await expect(head).toHaveAttribute('aria-expanded', 'true')
      await head.click()
      await expect(head).toHaveAttribute('aria-expanded', 'false')
      await expect(accordion.getByText('A 股公开数据连接')).toBeHidden()
      await head.click()
      await expect(accordion.getByText('A 股公开数据连接')).toBeVisible()
    })

    // 控件换新（#1794 #1795 #1796）：样子照改前的皮肤，数值取自 xart/main（2f063a43）的 src/ui/ui.css，行号为改前。
    const css = (locator: Locator, props: string[]) =>
      locator.evaluate((node, names) => {
        const style = getComputedStyle(node)
        return names.map((name) => style.getPropertyValue(name))
      }, props)
    const colorOf = (locator: Locator) => locator.evaluate((node) => getComputedStyle(node).color)

    test('输入：默认与 sm 的高、内边距、圆角、字族字号字重行高、颜色等于改前 .k-in', async ({ page }) => {
      await open(page, theme, 'input')
      const fields = section(page, 'input')
      const input = fields.getByRole('textbox', { name: '输入', exact: true })
      const small = fields.getByRole('textbox', { name: '输入 sm' })
      // .k-in（ui.css 118-129）：30 高 · 内边 8 · 1px 边 · 圆角 6 · 13px/18px 400 · 字色 ink-100 · sans 字族（Inter）。
      expect(
        await css(input, ['height', 'padding-left', 'padding-top', 'border-top-width', 'border-top-left-radius']),
      ).toEqual(['30px', '8px', '0px', '1px', '6px'])
      expect(await css(input, ['font-size', 'font-weight', 'line-height'])).toEqual(['13px', '400', '18px'])
      expect((await css(input, ['font-family']))[0]).toContain('Inter')
      expect(await colorOf(input)).toBe(await token(page, '--ink-100'))
      expect(await bg(input)).toMatch(/0\.04\)$/)
      // .k-in.sm（ui.css 140-145）：26 高 · 内边 6 · 圆角 6 · 字号 12px，字重与行高、字族仍是 .k-in 的 400 / 18px / Inter。
      expect(await css(small, ['height', 'padding-left', 'padding-top', 'border-top-left-radius'])).toEqual([
        '26px',
        '6px',
        '0px',
        '6px',
      ])
      expect(await css(small, ['font-size', 'font-weight', 'line-height', 'font-style'])).toEqual([
        '12px',
        '400',
        '18px',
        'normal',
      ])
      expect((await css(small, ['font-family']))[0]).toContain('Inter')
      expect(await colorOf(small)).toBe(await token(page, '--ink-100'))
      // :focus（ui.css 134-136）：边框提亮到 22% 白。
      await input.focus()
      await expect(input).toHaveCSS('border-top-color', /0\.22\)$/)
    })

    test('下拉触发器与列表项：圆角、字号字重、颜色、边色、内边距等于改前 .k-sel*', async ({ page }) => {
      await open(page, theme, 'select')
      const select = section(page, 'select').getByRole('combobox', { name: '图表类型' })
      // .k-sel（ui.css 250-262）：30 高 · 内边 8 · 圆角 control · 12px 500 line-height 1（:258）· 字色 ink-100 · 2.4% 白底 · 9% 白边 · 两端对齐。
      expect(await css(select, ['height', 'padding-left', 'border-top-width', 'justify-content', 'min-width'])).toEqual(
        ['30px', '8px', '1px', 'space-between', '120px'],
      )
      expect(await css(select, ['font-size', 'font-weight', 'line-height'])).toEqual(['12px', '500', '12px'])
      expect(await css(select, ['border-top-left-radius'])).toEqual([await radius(page, '--radius-control')])
      expect(await colorOf(select)).toBe(await token(page, '--ink-100'))
      expect(await bg(select)).toMatch(/0\.024\)$/)
      await expect(select).toHaveCSS('border-top-color', /0\.09\)$/)
      await select.click()
      const list = page.locator('[data-slot="select-content"]')
      await expect(list).toBeVisible()
      await settled(page)
      // .k-sel-pop（ui.css 287-300）：4 内边 · 圆角 7 · 9% 白边 · 底 bg-400（surface-4）。
      expect(await css(list, ['padding-left', 'border-top-left-radius', 'border-top-width'])).toEqual([
        '4px',
        '7px',
        '1px',
      ])
      expect(await bg(list)).toBe(await token(page, '--bg-400'))
      // .k-sel-opt（ui.css 310-324）：6px 8px · 圆角 inner · 11px/16px→行高 1.4 · 字色 ink-300；当前项（:328-332）9% 白底 · ink-100 · 600。
      const other = page.getByRole('option', { name: 'K 线' })
      expect(await css(other, ['padding-top', 'padding-left', 'font-size', 'font-weight'])).toEqual([
        '6px',
        '8px',
        '11px',
        '400',
      ])
      expect(await css(other, ['border-top-left-radius'])).toEqual([await radius(page, '--radius-inner')])
      expect(await colorOf(other)).toBe(await token(page, '--ink-300'))
      const current = page.getByRole('option', { name: '折线' })
      expect(await bg(current)).toMatch(/0\.09\)$/)
      expect(await colorOf(current)).toBe(await token(page, '--ink-100'))
      expect((await css(current, ['font-weight']))[0]).toBe('600')
      // 悬停（:325-327）：5% 白。
      await other.hover()
      await expect.poll(() => bg(other)).toMatch(/0\.05\)$/)
    })

    test('多选弹层：内边、圆角、边、阴影、最大高与滚动、项的样式等于改前 .k-sel-pop / .k-sel-opt', async ({ page }) => {
      await open(page, theme, 'multi-select')
      await section(page, 'multi-select').getByRole('combobox', { name: '显示的列' }).click()
      const list = page.getByRole('listbox', { name: '显示的列' })
      await expect(list).toBeVisible()
      await settled(page)
      const pop = page.locator('[data-slot="popover-content"]')
      // .k-sel-pop（ui.css 287-300）：4 内边 · 圆角 7 · 9% 白边 · 阴影 0 8 24 · overflow auto · max-height min(可用高, 100dvh-16)。
      expect(await css(pop, ['padding-left', 'border-top-left-radius', 'border-top-width', 'overflow-y'])).toEqual([
        '4px',
        '7px',
        '1px',
        'auto',
      ])
      await expect(pop).toHaveCSS('border-top-color', /0\.09\)$/)
      expect((await css(pop, ['box-shadow']))[0]).toContain('24px')
      expect(await bg(pop)).toBe(await token(page, '--bg-400'))
      const maxHeight = parseFloat((await css(pop, ['max-height']))[0])
      expect(maxHeight).toBeGreaterThan(0)
      expect(maxHeight).toBeLessThanOrEqual(1500 - 16)
      // .k-sel-opt（ui.css 310-324）：6px 8px · 11px · ink-300；选中项（:328-332）9% 白底 · ink-100 · 600。
      const off = list.getByRole('option', { name: '值' })
      expect(await css(off, ['padding-top', 'padding-left', 'font-size', 'font-weight'])).toEqual([
        '6px',
        '8px',
        '11px',
        '400',
      ])
      expect(await colorOf(off)).toBe(await token(page, '--ink-300'))
      const on = list.getByRole('option', { name: '名称' })
      expect(await bg(on)).toMatch(/0\.09\)$/)
      expect((await css(on, ['font-weight']))[0]).toBe('600')
      // 打字跳项：焦点在列表里时打 v，焦点跳到「Volume」。
      await on.focus()
      await page.keyboard.press('v')
      await expect(list.getByRole('option', { name: 'Volume' })).toBeFocused()
    })

    test('按钮：danger、link、禁用 0.45、sm 圆角 8、带图标的按钮、图标按钮等于改前 .k-btn / .k-icon-btn', async ({
      page,
    }) => {
      await open(page, theme, 'button')
      const buttons = section(page, 'button')
      const by = (name: string) => buttons.getByRole('button', { name, exact: true })
      // .k-btn.dan（ui.css 44-51）：字色 signal-red · 边 30% 红；悬停底 8% 红。
      const danger = by('danger')
      expect(await colorOf(danger)).toBe(await token(page, '--signal-red'))
      await expect(danger).toHaveCSS('border-top-color', /0\.3\)$/)
      await danger.hover()
      await expect.poll(() => bg(danger)).toMatch(/0\.08\)$/)
      // .k-btn.lnk（ui.css 52-66）：高 auto · 内边 2px 4px · ink-300 · 400 · 下划线偏移 3px。
      const link = by('link')
      expect(await css(link, ['padding-top', 'padding-left', 'font-weight', 'text-underline-offset'])).toEqual([
        '2px',
        '4px',
        '400',
        '3px',
      ])
      expect(await colorOf(link)).toBe(await token(page, '--ink-300'))
      expect((await css(link, ['text-decoration-line']))[0]).toBe('underline')
      expect(Math.round((await link.boundingBox())!.height)).toBeLessThan(26)
      // .k-btn:disabled（ui.css 67-70）：不透明度 0.45。
      await expect(by('default 禁用')).toHaveCSS('opacity', '0.45')
      // .k-btn.sm（ui.css 71-77）：26 高 · 内边 8 · 圆角 8 · 11px 600。
      const small = by('default sm')
      expect(
        await css(small, ['height', 'padding-left', 'border-top-left-radius', 'font-size', 'font-weight']),
      ).toEqual(['26px', '8px', '8px', '11px', '600'])
      // .k-btn svg.lucide（ui.css 78-82）：13px；带图标的按钮里图标与字隔 6px（:6-25 gap）。
      const withIcon = by('带图标')
      expect((await css(withIcon.locator('svg'), ['width']))[0]).toBe('13px')
      expect((await css(withIcon, ['column-gap']))[0]).toBe('6px')
      // .k-icon-btn（ui.css 83-116）：28 见方 · 圆角 control · ink-300 · 透明 · svg 15px；悬停 ink-100；按下不缩放。
      const icon = by('图标按钮')
      expect(await colorOf(icon)).toBe(await token(page, '--ink-300'))
      expect(await css(icon, ['border-top-left-radius'])).toEqual([await radius(page, '--radius-control')])
      expect((await css(icon.locator('svg'), ['width', 'height'])).join()).toBe('15px,15px')
      await icon.hover()
      await settled(page)
      expect(await colorOf(icon)).toBe(await token(page, '--ink-100'))
      const hovered = await bg(icon)
      await page.mouse.down()
      await settled(page)
      await expect(icon).toHaveCSS('scale', '1')
      expect(await bg(icon)).toBe(hovered)
      await page.mouse.up()
    })

    test('分段：默认态圆角、未选中项字色、选中项字重等于改前 .k-seg', async ({ page }) => {
      await open(page, theme, 'toggle-group')
      const normal = section(page, 'toggle-group').locator('[data-slot="toggle-group"]').nth(0)
      // .k-seg（ui.css 358-365）：圆角 control · 5% 白底 · 10% 白边；按钮（:366-383）圆角 inner · 12px 500 · 未选中字色 ink-200。
      expect(await css(normal, ['border-top-left-radius'])).toEqual([await radius(page, '--radius-control')])
      await expect(normal).toHaveCSS('border-top-color', /0\.1\)$/)
      expect(await bg(normal)).toMatch(/0\.05\)$/)
      const off = normal.getByRole('button', { name: '周' })
      expect(await css(off, ['border-top-left-radius', 'font-size', 'font-weight'])).toEqual([
        await radius(page, '--radius-inner'),
        '12px',
        '500',
      ])
      expect(await colorOf(off)).toBe(await token(page, '--ink-200'))
      // 选中（:387-391）：--seg-on-ink 字色。
      expect(await colorOf(normal.getByRole('button', { name: '日' }))).toBe(await token(page, '--seg-on-ink'))
    })

    test('分段：点另一项选中跟过去；sm 的选中块滑过去；禁用的点不动', async ({ page }) => {
      await open(page, theme, 'toggle-group')
      const small = section(page, 'toggle-group').locator('[data-slot="toggle-group"]').nth(1)
      const pill = small.locator('[data-slot="toggle-group-pill"]')
      const week = small.getByRole('button', { name: '周' })
      const month = small.getByRole('button', { name: '月' })
      await expect(week).toHaveAttribute('aria-pressed', 'true')
      const from = (await pill.boundingBox())!.x
      // 点下去以后逐帧记选中块的左边：弹簧走过的路上有一帧落在起点与终点之间（没有 layoutId 就一步跳到终点）。
      const trail = month.evaluate(
        (node) =>
          new Promise<number[]>((resolve) => {
            const xs: number[] = []
            const started = performance.now()
            const tick = () => {
              const pill = node.closest('[data-slot="toggle-group"]')!.querySelector('[data-slot="toggle-group-pill"]')
              if (pill) xs.push(pill.getBoundingClientRect().x)
              if (performance.now() - started < 600) requestAnimationFrame(tick)
              else resolve(xs)
            }
            requestAnimationFrame(tick)
          }),
      )
      await month.click()
      await expect(month).toHaveAttribute('aria-pressed', 'true')
      await expect(week).toHaveAttribute('aria-pressed', 'false')
      const target = (await month.boundingBox())!.x
      expect((await trail).some((x) => x > from + 2 && x < target - 2)).toBe(true)
      // 选中块从上一项滑到这一项（snappy 弹簧）：落点是「月」那一格的左边。
      await expect
        .poll(async () => Math.round((await pill.boundingBox())!.x))
        .toBe(Math.round((await month.boundingBox())!.x))
      expect((await pill.boundingBox())!.x).toBeGreaterThan(from)
      // 再点已选中的项不取消。
      await month.click()
      await expect(month).toHaveAttribute('aria-pressed', 'true')
      await expect(section(page, 'toggle-group').getByRole('button', { name: '禁用', exact: true })).toBeDisabled()
    })

    test('下拉：列表贴在触发器下面，选一项换值、列表收起；当前项加粗', async ({ page }) => {
      await open(page, theme, 'select')
      const select = section(page, 'select').getByRole('combobox', { name: '图表类型' })
      await expect(select).toContainText('折线')
      const trigger = (await select.boundingBox())!
      await select.click()
      const list = page.locator('[data-slot="select-content"]')
      await expect(list).toBeVisible()
      await settled(page)
      const pop = (await list.boundingBox())!
      expect(Math.abs(pop.y - (trigger.y + trigger.height + 2))).toBeLessThan(2)
      // .k-sel-pop（ui.css 287-300）：4 内边 · 圆角 7；当前项 600（:328）。
      expect(await list.evaluate((n) => getComputedStyle(n).paddingLeft)).toBe('4px')
      expect(await list.evaluate((n) => getComputedStyle(n).borderTopLeftRadius)).toBe('7px')
      await expect(page.getByRole('option', { name: '折线' })).toHaveCSS('font-weight', '600')
      await page.getByRole('option', { name: 'K 线' }).click()
      await expect(list).toHaveCount(0)
      await expect(select).toContainText('K 线')
    })

    test('多选：点一项只切这一项、列表不收；触发器写已选项的名字；键盘 ↓ 走到下一项、Space 切换', async ({ page }) => {
      await open(page, theme, 'multi-select')
      const trigger = section(page, 'multi-select').getByRole('combobox', { name: '显示的列' })
      await expect(trigger).toContainText('名称')
      await trigger.click()
      const list = page.getByRole('listbox', { name: '显示的列' })
      await expect(list).toBeVisible()
      const option = (name: string) => list.getByRole('option', { name })
      await expect(option('名称')).toHaveAttribute('aria-selected', 'true')
      await expect(option('值')).toHaveAttribute('aria-selected', 'false')
      await option('值').click()
      await expect(list).toBeVisible()
      await expect(trigger).toContainText('名称、值')
      await option('名称').click()
      await expect(trigger).not.toContainText('名称')
      await option('值').click()
      await expect(trigger).toContainText('隐藏')
      await option('值').focus()
      await page.keyboard.press('ArrowDown')
      await expect(option('线形图')).toBeFocused()
      await page.keyboard.press('Space')
      await expect(option('线形图')).toHaveAttribute('aria-selected', 'true')
      await expect(trigger).toContainText('线形图')
      await page.keyboard.press('Escape')
      await expect(list).toHaveCount(0)
    })

    test('滑块：卡上的样子；拖动时把手跟手；松手吸附到步进；← → 走一格', async ({ page }) => {
      await open(page, theme, 'slider')
      const fields = section(page, 'slider')
      const root = fields.locator('[data-slot="slider"]').first()
      const thumb = root.locator('[data-slot="slider-thumb"]')
      // 组件卡 Controls「Slider」：把手 14 · 强调色 · glow；轨 6 高 · 凹槽阴影；填充是竖纹点阵。
      expect(await bg(thumb)).toBe(await token(page, '--signal-orange'))
      await expect(thumb).toHaveCSS('width', '14px')
      expect(await thumb.evaluate((n) => parseFloat(getComputedStyle(n).borderTopLeftRadius))).toBeGreaterThanOrEqual(7)
      await expect(root.locator('[data-slot="slider-track"]')).toHaveCSS('height', '6px')
      expect(await root.locator('[data-slot="slider-track"]').evaluate((n) => getComputedStyle(n).boxShadow)).not.toBe(
        'none',
      )
      expect(
        await root
          .locator('[data-slot="slider-fill"]')
          .first()
          .evaluate((n) => getComputedStyle(n).backgroundImage),
      ).toContain('repeating-linear-gradient')
      const out = fields.getByTestId('slider-value')
      await expect(out).toHaveText('40')
      const box = (await root.boundingBox())!
      const y = box.y + box.height / 2
      const x = (fraction: number) => box.x + 7 + fraction * (box.width - 14)
      const center = async () => {
        const rect = (await thumb.boundingBox())!
        return rect.x + rect.width / 2
      }
      // 拖到 34% 处：值吸到 30，但把手跟在手上，不在 30% 的位置。
      await page.mouse.move(x(0.4), y)
      await page.mouse.down()
      await page.mouse.move(x(0.33), y, { steps: 4 })
      await expect(out).toHaveText('30')
      expect(Math.abs((await center()) - x(0.33))).toBeLessThan(3)
      expect(Math.abs((await center()) - x(0.3))).toBeGreaterThan(2)
      // 松手：走 settle 弹簧吸回 30% 的位置。
      // 逐帧记把手中心：弹簧走过的路上有帧落在松手处与终点之间（硬跳就一步到终点）。
      const trail = thumb.evaluate(
        (node) =>
          new Promise<number[]>((resolve) => {
            const xs: number[] = []
            const started = performance.now()
            const tick = () => {
              const rect = node.getBoundingClientRect()
              xs.push(rect.x + rect.width / 2)
              if (performance.now() - started < 900) requestAnimationFrame(tick)
              else resolve(xs)
            }
            requestAnimationFrame(tick)
          }),
      )
      const released = await center()
      await page.mouse.up()
      await expect(fields.getByTestId('slider-committed')).toHaveText('30')
      const finalX = x(0.3)
      expect(
        (await trail).some((c) => Math.abs(c - finalX) > 1 && Math.abs(c - finalX) < Math.abs(released - finalX) - 1),
      ).toBe(true)
      await expect.poll(async () => Math.round((await center()) - x(0.3))).toBe(0)
      // 键盘：← 减一格，→ 加一格。
      await root.getByRole('slider', { name: '音量' }).focus()
      await page.keyboard.press('ArrowLeft')
      await expect(out).toHaveText('20')
      await page.keyboard.press('ArrowRight')
      await page.keyboard.press('ArrowRight')
      await expect(out).toHaveText('40')
      // 两个把手：填充两端对着把手中心（Radix 的 Range 差最多 7px）。
      const pair = fields.locator('[data-slot="slider"]').nth(1)
      const [fillBox, startBox, endBox] = await Promise.all([
        pair.locator('[data-slot="slider-fill"]').boundingBox(),
        pair.getByRole('slider', { name: '起' }).boundingBox(),
        pair.getByRole('slider', { name: '止' }).boundingBox(),
      ])
      expect(Math.abs(fillBox!.x - (startBox!.x + startBox!.width / 2))).toBeLessThan(1)
      expect(Math.abs(fillBox!.x + fillBox!.width - (endBox!.x + endBox!.width / 2))).toBeLessThan(1)
      await expect(fields.getByRole('slider', { name: '禁用的滑块' })).toHaveAttribute('data-disabled', '')
    })

    // 下面九条是从 src/ui 搬进包的 KATANA 自有件（#1860）：样子没改，断言的值就是搬家前 main 上 src/ui/ui.css 的值（行号是搬家前的）。
    test('状态灯：8 见方的圆点，on 橙色发光，小灯 6，空心 1px 边，联动组用组的颜色（等于改前 .k-led）', async ({
      page,
    }) => {
      await open(page, theme, 'led')
      const led = (name: string) => section(page, 'led').getByRole('img', { name })
      // .k-led（ui.css 118-127）：8×8 · 全圆角 · 底色 led-off。
      await expect(led('状态 off')).toHaveCSS('width', '8px')
      await expect(led('状态 off')).toHaveCSS('height', '8px')
      await expect(led('状态 off')).toHaveCSS('border-top-left-radius', await radius(page, '--radius-pill'))
      await expect(led('状态 off')).toHaveCSS('background-color', await token(page, '--led-off'))
      // .on（:134-137）橙底 + glow-orange；.ok（:138-141）绿底 + 0 0 6px 同色。
      await expect(led('状态 on')).toHaveCSS('background-color', await token(page, '--signal-orange'))
      await expect(led('状态 on')).toHaveCSS('box-shadow', await resolved(page, 'box-shadow', 'var(--glow-orange)'))
      await expect(led('状态 ok')).toHaveCSS('background-color', await token(page, '--signal-green'))
      await expect(led('状态 danger')).toHaveCSS('background-color', await token(page, '--signal-red'))
      // .link-a（:158-161）、.sm（:174-177）、.hollow（:178-182）。
      await expect(led('联动组 A')).toHaveCSS('background-color', await token(page, '--link-a'))
      await expect(led('小灯')).toHaveCSS('width', '6px')
      await expect(led('空心灯')).toHaveCSS('border-top-width', '1px')
      await expect(led('空心灯')).toHaveCSS('border-top-color', await token(page, '--line-200'))
      await expect(led('空心灯')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      // .bare（:130-132）：熄灭灯画一圈环，不是近乎看不见的暗点。
      await expect(led('旁边没有文字的熄灭灯')).toHaveCSS(
        'box-shadow',
        await resolved(page, 'box-shadow', 'inset 0 0 0 1px var(--ink-300)'),
      )
    })

    test('LCD 读数窗：纵向排，标签点阵字、数字 LCD 字、小字 10px；涨跌与警告改数字颜色；没有数据是「—」（等于改前 .k-lcd）', async ({
      page,
    }) => {
      await open(page, theme, 'lcd')
      const lcd = section(page, 'lcd')
      const pnl = lcd.locator('.k-lcd').filter({ hasText: 'PNL' }).first()
      // .k-lcd（ui.css 176-187）：inline-flex（在 flex 行里被块化成 flex，所以不断言 display）纵向 · gap 2 · 内边 6 12 · 数字用 font-lcd；.t（:188-194）点阵字 tag 档、不加字距；.v（:195-201）lcd 档 · 行高 20 · 500。
      await expect(pnl).toHaveCSS('flex-direction', 'column')
      await expect(pnl).toHaveCSS('row-gap', '2px')
      await expect(pnl).toHaveCSS('padding', '6px 12px')
      await expect(pnl.locator('.t')).toHaveCSS('font-size', await resolved(page, 'font-size', 'var(--text-tag-size)'))
      await expect(pnl.locator('.t')).toHaveCSS('letter-spacing', 'normal')
      await expect(pnl.locator('.v')).toHaveCSS('font-size', await resolved(page, 'font-size', 'var(--text-lcd-size)'))
      await expect(pnl.locator('.v')).toHaveCSS('line-height', '20px')
      await expect(pnl.locator('.v')).toHaveCSS('font-weight', '500')
      // 色调（:215-226）。
      await expect(pnl.locator('.v')).toHaveCSS('color', await token(page, '--pnl-up'))
      await expect(lcd.locator('.k-lcd').filter({ hasText: 'DD' }).locator('.v')).toHaveCSS(
        'color',
        await token(page, '--pnl-down'),
      )
      await expect(lcd.locator('.k-lcd').filter({ hasText: 'FOCUS' }).locator('.v')).toHaveCSS(
        'color',
        await token(page, '--signal-orange'),
      )
      await expect(lcd.locator('.k-lcd').filter({ hasText: 'WARN' }).locator('.v')).toHaveCSS(
        'color',
        await token(page, '--signal-amber'),
      )
      const empty = lcd.locator('.k-lcd.is-empty')
      await expect(empty.locator('.v')).toHaveText('—')
      await expect(empty.locator('.v')).toHaveCSS('color', await token(page, '--ink-300'))
      // .n（:202-210）10px 灰字；.inline（:236-242）横排 · 内边 2 6；.fill（:227-235）撑满 · 内边 6 8。
      await expect(lcd.locator('.k-lcd .n')).toHaveCSS(
        'font-size',
        await resolved(page, 'font-size', 'var(--text-micro-size)'),
      )
      await expect(lcd.locator('.k-lcd.inline').first()).toHaveCSS('flex-direction', 'row')
      await expect(lcd.locator('.k-lcd.inline').first()).toHaveCSS('padding', '2px 6px')
      await expect(lcd.locator('.k-lcd.fill')).toHaveCSS('padding', '6px 8px')
    })

    test('点阵：4 实 2 空的方点（点 4、点距 6），颜色可换', async ({ page }) => {
      await open(page, theme, 'dot-matrix')
      const area = section(page, 'dot-matrix')
      // DotMatrix.tsx 原有的 DOT_SIZE = 4、DOT_PITCH = 6。
      await expect(area.locator('#gal-dots-default')).toHaveAttribute('width', '6')
      await expect(area.locator('#gal-dots-default')).toHaveAttribute('height', '6')
      await expect(area.locator('#gal-dots-default .k-dot-tile')).toHaveAttribute('width', '4')
      await expect(area.locator('#gal-dots-default .k-dot-tile')).toHaveCSS('fill', await token(page, '--seq-300'))
      await expect(area.locator('#gal-dots-orange .k-dot-tile')).toHaveCSS('fill', await token(page, '--signal-orange'))
    })

    test('滚动数字：涨一下旧字往上滚出、整串闪涨色，文本里只有新的整串数字；跌往下滚', async ({ page }) => {
      await open(page, theme, 'rolling-text')
      const area = section(page, 'rolling-text')
      const roll = area.locator('[data-gallery-price] .k-roll')
      await expect(roll).toHaveText('106,977.4')
      await expect(roll).toHaveCSS('display', 'inline-block')
      await area.getByRole('button', { name: '涨 8' }).click()
      await expect(roll).toHaveText('106,985.4')
      await expect(roll).toHaveAttribute('data-direction', 'up')
      // 改了的那几位带 data-from（旧字画在伪元素里，不进文本）。
      await expect(roll.locator('.k-roll-slot[data-from]').first()).toHaveAttribute('data-from', /\d/)
      await expect(roll.locator('.k-roll-slot[data-from]').first()).toHaveCSS('overflow', 'hidden')
      // 动画：.k-roll[data-direction='up'] 的闪色是 k-flash-up 0.15s；位上的新字是 k-roll-in-up 0.12s（ui.css 494-531）。
      await expect(roll).toHaveCSS('animation-name', 'k-flash-up')
      await expect(roll.locator('.k-roll-in').first()).toHaveCSS('animation-name', 'k-roll-in-up')
      await expect(roll.locator('.k-roll-in').first()).toHaveCSS('animation-duration', '0.12s')
    })

    test('徽标：上标小字，次要文字色，悬停写全称，读屏名是全称；没有徽标什么都不画', async ({ page }) => {
      await open(page, theme, 'badge')
      const area = section(page, 'badge')
      const star = area.getByRole('img', { name: '科创板：涨跌幅 20%' })
      // .k-badge（ui.css 591-602）：micro 档 · 次要文字色 · 行高 1 · 指针 help；.k-badges 间距 space-1。
      await expect(star).toHaveText('科')
      await expect(star).toHaveAttribute('title', '科创板：涨跌幅 20%')
      await expect(star).toHaveCSS('color', await token(page, '--ink-300'))
      await expect(star).toHaveCSS('font-size', await resolved(page, 'font-size', 'var(--text-micro-size)'))
      await expect(star).toHaveCSS('cursor', 'help')
      await expect(area.locator('.k-badges').nth(1)).toHaveCSS(
        'column-gap',
        await resolved(page, 'column-gap', 'var(--space-1)'),
      )
      await expect(area.locator('.k-badges')).toHaveCount(2)
    })

    test('快捷键方块：20 高、圆角 4、6% 白底 12% 白边、500 字重（等于改前 .k-kbd）', async ({ page }) => {
      await open(page, theme, 'kbd')
      const area = section(page, 'kbd')
      const group = area.getByLabel('Ctrl+Shift+H')
      await expect(group.locator('.k-kbd')).toHaveText(['Ctrl', 'Shift', 'H'])
      // .k-keys（ui.css 451-454）gap 4；.k-kbd（:456-470）。
      await expect(group).toHaveCSS('column-gap', '4px')
      const key = group.locator('.k-kbd').first()
      await expect(key).toHaveCSS('height', '20px')
      await expect(key).toHaveCSS('padding', '0px 4px')
      await expect(key).toHaveCSS('border-top-left-radius', '4px')
      await expect(key).toHaveCSS('background-color', 'rgba(255, 255, 255, 0.06)')
      await expect(key).toHaveCSS('border-top-color', 'rgba(255, 255, 255, 0.12)')
      await expect(key).toHaveCSS('font-weight', '500')
      await expect(key).toHaveCSS('color', await token(page, '--ink-200'))
    })

    test('数字框：30 高、3% 白底 12% 白边；打字、方向键、拖动改值；sm 26、禁用 0.45、非法红边（等于改前 .k-num）', async ({
      page,
    }) => {
      await open(page, theme, 'number-input')
      const area = section(page, 'number-input')
      const box = area.locator('.k-num').first()
      const field = area.getByRole('spinbutton', { name: '线宽' })
      // .k-num（ui.css 8-22）：30 高 · 圆角 control · 3% 白底 12% 白边 · 指针 ew-resize；值 500；.k-unit 在右。
      await expect(box).toHaveCSS('height', '30px')
      await expect(box).toHaveCSS('width', '96px')
      await expect(box).toHaveCSS('background-color', 'rgba(255, 255, 255, 0.03)')
      await expect(box).toHaveCSS('border-top-color', 'rgba(255, 255, 255, 0.12)')
      await expect(box).toHaveCSS('border-top-left-radius', await radius(page, '--radius-control'))
      await expect(box).toHaveCSS('cursor', 'ew-resize')
      await expect(field).toHaveCSS('font-weight', '500')
      await expect(field).toHaveCSS('padding-left', '12px')
      await expect(box.locator('.k-unit')).toHaveText('px')
      await expect(box.locator('.k-unit')).toHaveCSS('color', await token(page, '--ink-300'))
      // .sm（:101-103）26 高；.dis（:45-48）0.45 · not-allowed；.err（:55-57）红边。
      await expect(area.locator('.k-num.sm')).toHaveCSS('height', '26px')
      await expect(area.getByRole('spinbutton', { name: '禁用' }).locator('..')).toHaveCSS('opacity', '0.45')
      await expect(area.getByRole('spinbutton', { name: '非法' }).locator('..')).toHaveCSS(
        'border-top-color',
        'rgba(255, 90, 90, 0.55)',
      )
      // 聚焦（:35-38）：边变亮、指针变打字的 I 形。
      await field.focus()
      await expect(box).toHaveCSS('border-top-color', 'rgba(255, 255, 255, 0.22)')
      await expect(box).toHaveCSS('cursor', 'text')
      // 方向键按步长改；打字越界夹进范围（1–40）。
      const shown = area.locator('[data-gallery-number]')
      await page.keyboard.press('ArrowUp')
      await expect(shown).toHaveText('15')
      await page.keyboard.press('Shift+ArrowDown')
      await expect(shown).toHaveText('5')
      await field.fill('99')
      await expect(shown).toHaveText('40')
      // 自动：值等于哨兵时框里写「自动」。
      await expect(area.getByRole('spinbutton', { name: '根数' })).toHaveValue('自动')
      // 按住往左拖 20px：每 4px 一档，向左变小（40 → 35）。
      await field.blur()
      const edge = (await box.boundingBox())!
      await page.mouse.move(edge.x + 40, edge.y + 15)
      await page.mouse.down()
      await page.mouse.move(edge.x + 40 - 20, edge.y + 15, { steps: 5 })
      await expect(box).toHaveClass(/scrubbing/)
      await page.mouse.up()
      await expect(shown).toHaveText('35')
    })

    test('日期时间框：分段打字、日历按钮打开日历选日、范围外的日子点不了（外框等于改前 .k-dt-input）', async ({
      page,
    }) => {
      await open(page, theme, 'date-time-input')
      const area = section(page, 'date-time-input')
      const shown = area.locator('[data-gallery-datetime]')
      await expect(shown).toHaveText('2026-11-14 09:30')
      const input = area.locator('.k-dt-date .k-dt-input').first()
      // .k-dt-input（ui.css 618-632）：30 高 · 内边 0 8 · 4% 白底 8% 白边 · 圆角 6；sm（:640-644）26 高 · 内边 0 6。
      await expect(input).toHaveCSS('height', '30px')
      await expect(input).toHaveCSS('padding', '0px 8px')
      await expect(input).toHaveCSS('background-color', 'rgba(255, 255, 255, 0.04)')
      await expect(input).toHaveCSS('border-top-color', 'rgba(255, 255, 255, 0.08)')
      await expect(input).toHaveCSS('border-top-left-radius', '6px')
      await expect(area.locator('.k-dt.sm .k-dt-input')).toHaveCSS('height', '26px')
      // 分段：聚焦的那一段橙暗底（:651-654，28% 橙）；打字改值（月 → 12）。
      const month = area.locator('.k-dt-date .k-dt-seg').nth(1)
      await month.click()
      await expect
        .poll(() => colorAt(page, month, 'background-color'))
        .toEqual(
          await rgba(
            page,
            await resolved(page, 'background-color', 'color-mix(in srgb, var(--signal-orange) 28%, transparent)'),
          ),
        )
      await page.keyboard.type('12')
      await expect(shown).toHaveText('2026-12-14 09:30')
      // 日历：按钮打开，选中日橙底（:719-723），范围外的日子（min / max 只在「带秒」那一行）点不了。
      await area.getByRole('button', { name: '选起点的日期' }).click()
      const cal = page.locator('.k-cal')
      await expect(cal).toBeVisible()
      await expect(cal.locator('.k-cal-cell[data-selected]')).toHaveCSS(
        'background-color',
        await token(page, '--signal-orange'),
      )
      await cal
        .getByRole('button', { name: /12月20日/ })
        .first()
        .click()
      await expect(cal).toHaveCount(0)
      await expect(shown).toHaveText('2026-12-20 09:30')
    })

    test('加载骨架：点阵条（12 高、bg-200、line-200 边），500ms 后才出，到了就换成内容；超时是琥珀条加重试', async ({
      page,
    }) => {
      await open(page, theme, 'skeleton')
      const area = section(page, 'skeleton')
      const line = area.locator('.k-loading-line').first()
      // .k-loading-line（ui.css 757-767）：12 高 · bg-200 · 1px line-200 边 · 圆角 control；.k-loading（:747-752）纵向 gap 8 · 内边 space-3。
      await expect(line).toHaveCSS('height', '12px')
      await expect(line).toHaveCSS('background-color', await token(page, '--bg-200'))
      await expect(line).toHaveCSS('border-top-color', await token(page, '--line-200'))
      await expect(line).toHaveCSS('border-top-left-radius', await radius(page, '--radius-control'))
      await expect(area.locator('.k-loading').first()).toHaveCSS('row-gap', '8px')
      await expect(area.locator('.k-loading').first()).toHaveCSS(
        'padding-left',
        await resolved(page, 'padding-left', 'var(--space-3)'),
      )
      await expect(area.getByRole('status').first()).toHaveAttribute('aria-busy', 'true')
      // 读屏文字用 Tailwind 的 sr-only（原来是应用里的 .kc-visually-hidden）：包的样式表里要真有这条类，文字才不露出来。
      await expect(area.getByRole('status').first().locator('.sr-only')).toHaveCSS('width', '1px')
      // caption（:786-788）：LED on + 文案；超时（:792-799）：琥珀条 + 重试按钮靠右。
      await expect(area.getByText('加载 涨停池 · 本机服务')).toBeVisible()
      await expect(area.getByText('仍在加载 · 本机服务')).toBeVisible()
      const bar = area.locator('.k-loading-bar')
      await expect(bar).toContainText('点重试 · 本机服务 10 秒无回应')
      await expect(bar.getByRole('img', { name: '没有回应' })).toBeVisible()
      await expect
        .poll(() => colorAt(page, bar, 'border-top-color'))
        .toEqual(
          await rgba(
            page,
            await resolved(page, 'border-top-color', 'color-mix(in srgb, var(--signal-amber) 35%, transparent)'),
          ),
        )
      const retry = bar.getByRole('button', { name: '重试' })
      const [barBox, retryBox] = await Promise.all([bar.boundingBox(), retry.boundingBox()])
      expect(retryBox!.x + retryBox!.width).toBeGreaterThan(barBox!.x + barBox!.width - 16)
      // Loading：等了 500ms 才出骨架；数据到了换成内容。
      const wait = area.locator('[data-gallery-toggle]')
      await expect(area.locator('.k-loading-wait').last().locator('.k-loading-line').first()).toBeVisible()
      await wait.click()
      await expect(area.locator('[data-gallery-loaded]')).toBeVisible()
    })

    test('量化：涨跌色读 pnl-up / pnl-down；根上设 data-updown="cn" 互换；方向不只靠颜色；三类市场的价格写法', async ({
      page,
    }) => {
      await open(page, theme, 'change-text')
      const change = section(page, 'change-text')
      const up = change.getByTestId('quant-up')
      const down = change.getByTestId('quant-down')
      const color = (locator: Locator) => locator.evaluate((element) => getComputedStyle(element).color)
      // 默认绿涨红跌：算出来的颜色就是 token 的值，两个不一样。
      await expect.poll(() => color(up)).toBe(await token(page, '--pnl-up'))
      await expect.poll(() => color(down)).toBe(await token(page, '--pnl-down'))
      const before = { up: await color(up), down: await color(down) }
      expect(before.up).not.toBe(before.down)
      // 零不着色：继承周围的字色，不是涨也不是跌的颜色。
      const flat = await color(change.getByTestId('quant-flat'))
      expect(flat).not.toBe(before.up)
      expect(flat).not.toBe(before.down)
      // 文字自带符号，箭头是另加的。
      await expect(up).toHaveText('+1.23%')
      await expect(down).toHaveText('-0.50%')
      await expect(change.getByTestId('quant-arrow-up')).toContainText('\u25B2')
      await expect(change.getByTestId('quant-arrow-down')).toContainText('\u25BC')
      await show(page, 'pnl-text')
      const pnl = section(page, 'pnl-text')
      await expect.poll(() => color(pnl.getByTestId('quant-pnl-up'))).toBe(before.up)
      await expect.poll(() => color(pnl.getByTestId('quant-pnl-down'))).toBe(before.down)
      // 红涨绿跌：涨的颜色变成原来跌的，跌的变成原来涨的，件没改。
      await page.evaluate(() => document.documentElement.setAttribute('data-updown', 'cn'))
      await expect.poll(() => color(pnl.getByTestId('quant-pnl-up'))).toBe(before.down)
      await expect.poll(() => color(pnl.getByTestId('quant-pnl-down'))).toBe(before.up)
      await show(page, 'quant-format')
      const format = section(page, 'quant-format')
      await expect(format.getByTestId('quant-price-ashare')).toHaveText('1,688.00')
      await expect(format.getByTestId('quant-price-future')).toHaveText('4,500.25')
      await expect(format.getByTestId('quant-price-crypto')).toHaveText('0.00000123')
    })

    // 下面十条是 #1870 补的标准件：每件至少一条用户看得见的断言（打开、键盘、焦点回还）。
    test('弹出提示：键盘弹出，窗口右下角的读屏区域，两条出「全部关掉」，叉与全部关掉都收起并摘掉节点', async ({
      page,
    }) => {
      await open(page, theme, 'toast')
      const area = section(page, 'toast')
      const viewport = page.getByTestId('toast-viewport')
      await expect(viewport).toHaveAttribute('role', 'region')
      await expect(viewport).toHaveAttribute('aria-live', 'assertive')
      const add = area.getByRole('button', { name: '弹一条提示' })
      await add.focus()
      await page.keyboard.press('Enter')
      const toasts = page.getByTestId('toast')
      await expect(toasts).toHaveCount(1)
      // 进来的过渡播完：不透明、没有起点属性。
      await expect(toasts.first()).toHaveCSS('opacity', '1')
      await expect(toasts.first()).not.toHaveAttribute('data-starting-style', '')
      // 贴着右下角：离右边与下边各 16px。
      const size = page.viewportSize()!
      const box = (await viewport.boundingBox())!
      expect(Math.round(size.width - (box.x + box.width))).toBe(16)
      expect(Math.round(size.height - (box.y + box.height))).toBe(16)
      await expect(page.getByRole('button', { name: /^全部关掉/ })).toHaveCount(0)
      await page.keyboard.press('Enter')
      await expect(toasts).toHaveCount(2)
      await expect(page.getByRole('button', { name: '全部关掉（2）' })).toBeVisible()
      // 新的在前、在下面时贴着窗口边：第一条的底边比第二条低。
      const [first, second] = [(await toasts.nth(0).boundingBox())!, (await toasts.nth(1).boundingBox())!]
      expect(first.y).toBeGreaterThan(second.y)
      // 键盘关第一条：焦点到叉，回车；收起后节点摘掉。
      const close = toasts.nth(0).getByRole('button', { name: '关掉这条提示' })
      await close.focus()
      await page.keyboard.press('Enter')
      await expect(toasts).toHaveCount(1)
      await page.keyboard.press('Shift+Tab')
      await add.focus()
      await page.keyboard.press('Enter')
      await page.keyboard.press('Enter')
      await expect(toasts).toHaveCount(3)
      await page.getByRole('button', { name: '全部关掉（3）' }).click()
      await expect(toasts).toHaveCount(0)
    })

    test('行内提示：warn 与 danger 是 alert、其余是 status；左边 2px 色条取语气的颜色；图标在左', async ({ page }) => {
      await open(page, theme, 'alert')
      const area = section(page, 'alert')
      await expect(area.getByTestId('alert-default')).toHaveAttribute('role', 'status')
      await expect(area.getByTestId('alert-ok')).toHaveAttribute('role', 'status')
      await expect(area.getByTestId('alert-warn')).toHaveAttribute('role', 'alert')
      await expect(area.getByTestId('alert-danger')).toHaveAttribute('role', 'alert')
      const danger = area.getByTestId('alert-danger')
      await expect(danger).toHaveCSS('border-left-width', '2px')
      await expect(danger).toHaveCSS('border-left-color', await token(page, '--signal-red'))
      await expect(area.getByTestId('alert-ok')).toHaveCSS('border-left-color', await token(page, '--signal-green'))
      await expect(area.getByTestId('alert-warn')).toHaveCSS('border-left-color', await token(page, '--signal-amber'))
      // 有图标的那条：svg 在标题左边（x 更小），16px 见方。
      const icon = (await danger.locator('svg').boundingBox())!
      const title = (await danger.getByText('下单被拒').boundingBox())!
      expect(icon.x + icon.width).toBeLessThanOrEqual(title.x)
      expect(Math.round(icon.width)).toBe(16)
    })

    test('进度条：aria-valuenow 跟值，填充比例对，点一下变；不知道进度是不确定态一块 40% 的滑条', async ({ page }) => {
      await open(page, theme, 'progress')
      const area = section(page, 'progress')
      const bar = area.getByTestId('progress')
      const fraction = () =>
        bar.evaluate((track) => {
          const fill = track.firstElementChild!.getBoundingClientRect()
          const rect = track.getBoundingClientRect()
          return Math.round(((fill.right - rect.left) / rect.width) * 100) / 100
        })
      await expect(bar).toHaveAttribute('aria-valuenow', '30')
      await expect(bar).toHaveCSS('height', '4px')
      await expect.poll(fraction).toBe(0.3)
      await area.getByRole('button', { name: '加 20' }).click()
      await expect(bar).toHaveAttribute('aria-valuenow', '50')
      await expect.poll(fraction).toBe(0.5)
      await expect(area.getByTestId('progress-ok').locator('[data-slot=progress-indicator]')).toHaveCSS(
        'background-color',
        await token(page, '--signal-green'),
      )
      const indeterminate = area.getByTestId('progress-indeterminate')
      await expect(indeterminate).not.toHaveAttribute('aria-valuenow', /.*/)
      await expect(indeterminate).toHaveAttribute('data-state', 'indeterminate')
      await expect(indeterminate.locator('[data-slot=progress-indicator]')).toHaveCSS(
        'animation-name',
        'kc-progress-slide',
      )
    })

    test('抽屉：键盘打开贴着右边（宽 360、满高），焦点锁在里面，Esc 关，焦点回触发器；左边的贴左', async ({ page }) => {
      await open(page, theme, 'sheet')
      const area = section(page, 'sheet')
      const trigger = area.getByRole('button', { name: '右侧抽屉' })
      await trigger.focus()
      await page.keyboard.press('Enter')
      const sheet = page.getByRole('dialog', { name: '品种详情' })
      await expect(sheet).toBeVisible()
      await expect(page.locator('[data-slot=sheet-overlay]')).toBeVisible()
      await expect
        .poll(async () => Math.round((await sheet.boundingBox())!.x + (await sheet.boundingBox())!.width))
        .toBe(page.viewportSize()!.width)
      const box = (await sheet.boundingBox())!
      expect(Math.round(box.width)).toBe(360)
      expect(Math.round(box.height)).toBe(page.viewportSize()!.height)
      // 焦点陷阱：Tab 走多圈，焦点一直在抽屉里。
      const inside = () => sheet.evaluate((el) => el.contains(document.activeElement))
      for (let step = 0; step < 8; step++) {
        await page.keyboard.press('Tab')
        expect(await inside(), `Tab 第 ${step + 1} 下焦点在抽屉里`).toBe(true)
      }
      await page.keyboard.press('Escape')
      await expect(sheet).toBeHidden()
      await expect(trigger).toBeFocused()
      // 左边：贴着窗口左边，点叉关。
      await area.getByRole('button', { name: '左侧抽屉' }).click()
      const left = page.getByRole('dialog', { name: '筛选' })
      await expect(left).toBeVisible()
      await expect.poll(async () => Math.round((await left.boundingBox())!.x)).toBe(0)
      await left.getByRole('button', { name: '关闭抽屉' }).click()
      await expect(left).toBeHidden()
    })

    test('悬停卡：指针停在触发器上出卡、移开收；键盘焦点到触发器也出，Esc 收', async ({ page }) => {
      await open(page, theme, 'hover-card')
      const area = section(page, 'hover-card')
      const trigger = area.getByTestId('hover-trigger')
      const card = page.getByTestId('hover-content')
      await expect(card).toHaveCount(0)
      await trigger.hover()
      await expect(card).toBeVisible()
      await expect(card).toContainText('BTCUSDT 永续')
      await page.mouse.move(5, 5)
      await expect(card).toHaveCount(0)
      await trigger.focus()
      await expect(card).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(card).toHaveCount(0)
    })

    test('命令：打字过滤（含别名）、↑↓ 移动高亮、回车执行、没有匹配写原因；对话框 Esc 关、焦点回按钮', async ({
      page,
    }) => {
      await open(page, theme, 'command')
      const area = section(page, 'command')
      const input = area.getByRole('combobox', { name: '演示命令' })
      const options = area.getByRole('option')
      await input.focus()
      await expect(options).toHaveCount(4)
      await expect(options.first()).toHaveAttribute('data-selected', 'true')
      await page.keyboard.press('ArrowDown')
      await expect(options.nth(1)).toHaveAttribute('data-selected', 'true')
      await expect(options.first()).toHaveAttribute('data-selected', 'false')
      await page.keyboard.press('Enter')
      await expect(area.getByTestId('command-last')).toHaveText('斐波那契回撤')
      // 别名：keywords 里的 time zone 匹配到「显示时区」。
      await input.fill('time zone')
      await expect(options).toHaveCount(1)
      await expect(options.first()).toHaveText('显示时区')
      await input.fill('不存在的命令')
      await expect(area.getByText('没有匹配的命令')).toBeVisible()
      // 禁用的行不可选。
      await input.fill('声音')
      await expect(options.first()).toHaveAttribute('data-disabled', 'true')
      // 对话框：按钮打开，输入框拿焦点，回车执行并关，焦点回按钮；再开一次 Esc 关。
      const opener = area.getByRole('button', { name: '打开命令面板' })
      await opener.focus()
      await page.keyboard.press('Enter')
      const dialog = page.getByRole('dialog', { name: '命令面板' })
      await expect(dialog).toBeVisible()
      await expect(dialog.getByRole('combobox', { name: '命令面板' })).toBeFocused()
      await page.keyboard.type('告警')
      await expect(dialog.getByRole('option')).toHaveCount(1)
      await page.keyboard.press('Enter')
      await expect(dialog).toBeHidden()
      await expect(area.getByTestId('command-last')).toHaveText('新建告警')
      await expect(opener).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(dialog).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(dialog).toBeHidden()
      await expect(opener).toBeFocused()
    })

    test('可搜索下拉：键盘打开焦点在搜索框，打字过滤，回车选中并收起、焦点回触发器；多选点一项不收', async ({
      page,
    }) => {
      await open(page, theme, 'combobox')
      const area = section(page, 'combobox')
      const trigger = area.getByRole('combobox', { name: '周期', exact: true })
      await expect(trigger).toHaveText('1 小时')
      await expect(trigger).toHaveAttribute('aria-expanded', 'false')
      await trigger.focus()
      await page.keyboard.press('Enter')
      await expect(trigger).toHaveAttribute('aria-expanded', 'true')
      const search = page.getByRole('combobox', { name: '搜周期' })
      await expect(search).toBeFocused()
      const options = page.getByRole('option')
      await expect(options).toHaveCount(6)
      // 当前选中的 1 小时前面有勾。
      await expect(options.filter({ hasText: '1 小时' })).toHaveAttribute('data-checked', '')
      await page.keyboard.type('周')
      await expect(options).toHaveCount(1)
      await page.keyboard.press('Enter')
      await expect(trigger).toHaveAttribute('aria-expanded', 'false')
      await expect(area.getByTestId('combobox-value')).toHaveText('1w')
      await expect(trigger).toHaveText('周线')
      await expect(trigger).toBeFocused()
      // 方向键选：重开，↓ 一次，回车。
      await page.keyboard.press('Enter')
      await expect(search).toBeFocused()
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('Enter')
      await expect(area.getByTestId('combobox-value')).not.toHaveText('1w')
      // Esc 收起也回触发器。
      await page.keyboard.press('Enter')
      await expect(search).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(trigger).toBeFocused()
      // 多选：点两项，列表不收，触发器写已选个数。
      const many = area.getByRole('combobox', { name: '常用周期' })
      await many.click()
      await page.getByRole('option', { name: '1 分钟' }).click()
      await page.getByRole('option', { name: '日线' }).click()
      await expect(page.getByRole('combobox', { name: '搜常用周期' })).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(many).toHaveText('已选 3 个')
    })

    test('分隔线：横的 1px 高、竖的 1px 宽，取 line 色；默认读屏不报，decorative=false 是 separator', async ({
      page,
    }) => {
      await open(page, theme, 'separator')
      const area = section(page, 'separator')
      const horizontal = area.getByTestId('separator-h')
      await expect(horizontal).toHaveCSS('height', '1px')
      await expect(horizontal).toHaveCSS('background-color', await token(page, '--line-100'))
      expect((await horizontal.boundingBox())!.width).toBeGreaterThan(100)
      const vertical = area.getByTestId('separator-v')
      await expect(vertical).toHaveCSS('width', '1px')
      expect((await vertical.boundingBox())!.height).toBeGreaterThan(10)
      await expect(horizontal).toHaveAttribute('role', 'none')
      const semantic = area.getByRole('separator')
      await expect(semantic).toHaveCount(1)
      await expect(semantic).toHaveAttribute('aria-orientation', 'vertical')
    })

    test('滚动区：平时没有滚动条，指到才出 4px 的线；滚轮与键盘都能滚', async ({ page }) => {
      await open(page, theme, 'scroll-area')
      const area = section(page, 'scroll-area')
      const box = area.getByTestId('scroll-area')
      const viewport = box.locator('[data-slot=scroll-area-viewport]')
      const bar = box.locator('[data-slot=scroll-area-scrollbar][data-orientation=vertical]')
      await expect(bar).toHaveCount(0)
      await box.hover()
      await expect(bar).toBeVisible()
      expect(Math.round((await bar.boundingBox())!.width)).toBe(4)
      await page.mouse.wheel(0, 200)
      await expect.poll(() => viewport.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
      // 键盘：Tab 聚焦，方向键与 End 滚。
      await viewport.evaluate((el) => {
        el.scrollTop = 0
      })
      await viewport.focus()
      await expect(viewport).toBeFocused()
      await page.keyboard.press('ArrowDown')
      await expect.poll(() => viewport.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
      const before = await viewport.evaluate((el) => el.scrollTop)
      await page.keyboard.press('ArrowDown')
      await expect.poll(() => viewport.evaluate((el) => el.scrollTop)).toBeGreaterThan(before)
    })

    test('字段：点标签聚焦控件；说明进 aria-describedby；出错时 aria-invalid、错误 role=alert 进 describedby、标签变危险色', async ({
      page,
    }) => {
      await open(page, theme, 'field')
      const area = section(page, 'field')
      const field = area.getByTestId('field')
      const input = field.getByRole('textbox')
      await field.getByText('止损距离').click()
      await expect(input).toBeFocused()
      const description = field.getByText('单位是价格的最小变动价位。')
      const describedBy = await input.getAttribute('aria-describedby')
      expect(describedBy).toBe(await description.getAttribute('id'))
      await expect(input).not.toHaveAttribute('aria-invalid', 'true')
      await expect(field.getByRole('alert')).toHaveCount(0)
      const label = field.getByText('止损距离')
      const normal = await label.evaluate((el) => getComputedStyle(el).color)
      // 出错：键盘切换。
      await area.getByRole('button', { name: '切换出错' }).focus()
      await page.keyboard.press('Enter')
      const error = field.getByRole('alert')
      await expect(error).toHaveText('请输入数字。')
      await expect(input).toHaveAttribute('aria-invalid', 'true')
      await expect(input).toHaveAttribute('aria-describedby', new RegExp(`(^| )${await error.getAttribute('id')}( |$)`))
      await expect(input).toHaveAttribute(
        'aria-describedby',
        new RegExp(`(^| )${await description.getAttribute('id')}( |$)`),
      )
      await expect(label).toHaveCSS('color', await token(page, '--signal-red'))
      expect(normal).not.toBe(await label.evaluate((el) => getComputedStyle(el).color))
      // 横向的字段：点标签勾上/取消勾选框。
      const box = area.getByRole('checkbox')
      await expect(box).toBeChecked()
      await area.getByText('下单前确认').click()
      await expect(box).not.toBeChecked()
    })
  })
}

test('两个主题下的颜色真的不同：同一个主按钮，底色跟着主题的 token 走', async ({ page }) => {
  const colors: string[] = []
  for (const theme of THEMES) {
    await open(page, theme)
    colors.push(await bg(section(page, 'button').getByRole('button', { name: 'primary', exact: true })))
  }
  expect(colors[0]).not.toBe(colors[1])
})

test('不带 ?theme= 是 Console；页头切到 Graphite，主按钮底色跟着变，地址带上 theme=graphite', async ({ page }) => {
  await page.goto('/ui-gallery.html#/button')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'console')
  const primary = section(page, 'button').getByRole('button', { name: 'primary', exact: true })
  const console = await bg(primary)
  await page.getByRole('group', { name: '主题' }).getByRole('button', { name: 'Graphite' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'graphite')
  await expect.poll(() => bg(primary)).not.toBe(console)
  await expect(page).toHaveURL(/theme=graphite/)
})

test('目录：按类分组；直接打开 #/<件名>；点链接换页、后退回上一页；没有的页写原因', async ({ page }) => {
  await page.goto('/ui-gallery.html')
  await expect(page).toHaveURL(/#\/button$/)
  const nav = page.getByRole('navigation', { name: '组件' })
  for (const group of GROUPS.filter((item) => PAGES.some((doc) => doc.group === item.id)))
    await expect(nav.getByRole('heading', { name: group.title })).toBeVisible()
  // 目录里每一页都有链接，当前页标 aria-current。
  for (const { id } of PAGES) await expect(nav.getByRole('link', { name: id, exact: true })).toBeVisible()
  await expect(nav.getByRole('link', { name: 'button', exact: true })).toHaveAttribute('aria-current', 'page')
  await show(page, 'slider')
  await expect(page).toHaveURL(/#\/slider$/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Slider 滑块')
  await expect(nav.getByRole('link', { name: 'slider', exact: true })).toHaveAttribute('aria-current', 'page')
  await page.goBack()
  await expect(page).toHaveURL(/#\/button$/)
  await expect(section(page, 'button')).toBeVisible()
  await page.goto('/ui-gallery.html#/nope')
  await expect(page.getByRole('alert')).toContainText('没有「nope」这一页')
})

test('每一页写着属性表、组成，有键盘操作的写键盘', async ({ page }) => {
  for (const doc of PAGES) {
    await page.goto(`/ui-gallery.html#/${doc.id}`)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(doc.title)
    await expect(page.getByRole('heading', { name: '属性' })).toBeVisible()
    await expect(page.getByRole('heading', { name: '组成' })).toBeVisible()
    await expect(page.getByRole('heading', { name: '键盘' })).toHaveCount(doc.keys.length > 0 ? 1 : 0)
  }
})

for (const theme of THEMES) {
  test(`覆盖页（${theme}）：目录里单列「总览」，五个归属的「已做 / 总数」与映射一致，每张卡一行、点名可见`, async ({
    page,
  }) => {
    await page.goto(`/ui-gallery.html?theme=${theme}#/coverage`)
    const nav = page.getByRole('navigation', { name: '组件' })
    await expect(nav.getByRole('heading', { name: '总览' })).toBeVisible()
    await expect(nav.getByRole('link', { name: 'coverage', exact: true })).toHaveAttribute('aria-current', 'page')
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('覆盖')
    const map = coverageMap as CoverageMap
    const summary = page.getByTestId('coverage-summary')
    for (const item of summarize(map))
      await expect(summary.locator(`tr[data-kind="${item.kind}"] [data-cell=ratio]`)).toHaveText(
        `${item.done} / ${item.total}`,
      )
    const total = Object.keys(map.cards).length
    await expect(page.locator('[data-card]')).toHaveCount(total)
    // 一张具体的卡：落点、状态、备注都写在行里；部分的卡写着缺什么。
    const row = page.locator('[data-card="DataGrid"]')
    await expect(row).toHaveAttribute('data-status', '部分')
    await expect(row).toContainText('DataGrid（计划）')
    await expect(row).toBeVisible()
    await page.getByRole('link', { name: 'button', exact: true }).click()
    await expect(section(page, 'button')).toBeVisible()
  })
}
