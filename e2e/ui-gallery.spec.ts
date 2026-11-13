// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator, type Page } from '@playwright/test'

// @katanaview/ui 的展示页（packages/ui/gallery，测试台的 /ui-gallery.html，#1838）：在真浏览器里看用户看到的。
// 每个件在 Console 与 Graphite 两个主题下各跑一遍：看得见、有尺寸；悬停与按下底色真的变；勾选与开关点了翻转；
// 菜单键盘 ↓ Enter 选中、子菜单 → 开 ← 关、位置对；对话框 Esc 关、焦点回到触发处；Tailwind 的类压得过旧样式；入场动效是我们的。
//（#1777 的 components-gallery.spec.ts 里基础件与动效的断言并到这里；任务清单样板没有搬，它的断言一并去掉。）

test.use({ viewport: { width: 1100, height: 1500 } })

const THEMES = ['console', 'graphite'] as const

const open = async (page: Page, theme: (typeof THEMES)[number]) => {
  await page.goto(`/ui-gallery.html?theme=${theme}`)
  await page.locator('[data-gallery="button"]').waitFor()
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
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
const settled = (page: Page) =>
  page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'))

for (const theme of THEMES) {
  test.describe(`组件框架展示页 · ${theme}`, () => {
    test('每个件都看得见、有尺寸，页上没有报错', async ({ page }) => {
      const errors: string[] = []
      page.on('pageerror', (error) => errors.push(error.message))
      page.on('console', (message) => message.type() === 'error' && errors.push(message.text()))
      await open(page, theme)
      for (const id of ['button', 'checkbox-switch', 'overlays', 'tabs-accordion']) {
        const box = await section(page, id).boundingBox()
        expect(box?.width, `${id} 的宽`).toBeGreaterThan(200)
        expect(box?.height, `${id} 的高`).toBeGreaterThan(40)
      }
      // 每个能点的件：按钮、勾选、开关、触发器、页签、折叠标题，逐个量尺寸。
      const controls = page.locator(
        '[data-slot="button"], [data-slot="checkbox"], [data-slot="switch"], [data-slot="dropdown-menu-trigger"], [data-slot="tabs-trigger"], [data-slot="accordion-trigger"]',
      )
      const count = await controls.count()
      expect(count).toBeGreaterThan(25)
      for (let index = 0; index < count; index++) {
        const box = await controls.nth(index).boundingBox()
        expect(box && box.width > 0 && box.height > 0, `第 ${index} 个控件有尺寸`).toBe(true)
      }
      // 提示默认开着：里面有字、有底色。
      const tip = page.locator('[data-slot="tooltip-content"]')
      await expect(tip).toBeVisible()
      expect(await bg(tip)).not.toBe('rgba(0, 0, 0, 0)')
      expect(errors).toEqual([])
    })

    test('按钮：Tailwind 的类压得过旧样式；悬停和按下底色各变一次；禁用的不响应', async ({ page }) => {
      await open(page, theme)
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
      await open(page, theme)
      const boxes = section(page, 'checkbox-switch')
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

      const toggle = boxes.getByRole('switch', { name: '关', exact: true })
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
      await open(page, theme)
      const trigger = section(page, 'overlays').getByRole('button', { name: '菜单', exact: true })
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

    test('对话框：升起、居中；Esc 关；焦点回到触发处', async ({ page }) => {
      await open(page, theme)
      const trigger = section(page, 'overlays').getByRole('button', { name: '对话框', exact: true })
      await trigger.click()
      const dialog = page.getByRole('dialog', { name: '恢复默认布局' })
      await expect(dialog).toBeVisible()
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

    test('弹层与提示：入场用我们的弹簧动画，从触发处长出来，放完是清楚的原大小', async ({ page }) => {
      await open(page, theme)
      await section(page, 'overlays').getByRole('button', { name: '弹层', exact: true }).click()
      const popover = page.locator('[data-slot="popover-content"]')
      await expect(popover).toBeVisible()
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
      await open(page, theme)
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
      expect(await font(section(page, 'tabs-accordion').getByRole('tab', { name: '成交额榜', exact: true }))).toEqual([
        '12px',
        '500',
      ])
      expect(await font(page.locator('[data-slot="tooltip-content"]'))).toEqual(['12px', '400'])
      const trigger = section(page, 'overlays').getByRole('button', { name: '菜单', exact: true })
      await trigger.click()
      expect(await font(page.getByRole('menuitem', { name: '编辑布局' }))).toEqual(['13px', '400'])
      expect(await font(page.locator('[data-slot="dropdown-menu-label"]'))).toEqual(['10px', '600'])
      expect(await font(page.locator('[data-slot="dropdown-menu-shortcut"]'))).toEqual(['11px', '500'])
      await page.keyboard.press('Escape')
      await section(page, 'overlays').getByRole('button', { name: '对话框', exact: true }).click()
      expect(await font(page.locator('[data-slot="dialog-title"]'))).toEqual(['15px', '600'])
    })

    test('子菜单悬停延迟：悬停不到 100ms 不开，超过 100ms 开（Radix 默认）', async ({ page }) => {
      await open(page, theme)
      await section(page, 'overlays').getByRole('button', { name: '菜单', exact: true }).click()
      const parent = page.locator('[data-slot="dropdown-menu-sub-trigger"]')
      const box = (await parent.boundingBox())!
      const sub = page.getByRole('menuitem', { name: '导出为图片' })
      // 进到「更多」后马上离开（路过）：不开。
      await page.mouse.move(box.x + 10, box.y + 5)
      await page.waitForTimeout(40)
      await page.mouse.move(box.x + 10, box.y - 60)
      await page.waitForTimeout(250)
      await expect(sub).toHaveCount(0)
      // 停住：过 100ms 开。
      await page.mouse.move(box.x + 10, box.y + 5)
      await page.waitForTimeout(40)
      await expect(sub).toHaveCount(0)
      await expect(sub).toBeVisible({ timeout: 1000 })
    })

    test('页签与折叠：点页签换内容，底块滑到它底下；折叠标题点了收起展开', async ({ page }) => {
      await open(page, theme)
      const nav = section(page, 'tabs-accordion')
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
      const head = nav.getByRole('button', { name: '数据从哪来' })
      await expect(head).toHaveAttribute('aria-expanded', 'true')
      await head.click()
      await expect(head).toHaveAttribute('aria-expanded', 'false')
      await expect(nav.getByText('A 股公开数据连接')).toBeHidden()
      await head.click()
      await expect(nav.getByText('A 股公开数据连接')).toBeVisible()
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

test('不带 ?theme= 时并排放两个主题', async ({ page }) => {
  await page.goto('/ui-gallery.html')
  const frames = page.locator('iframe')
  await expect(frames).toHaveCount(2)
  for (const name of THEMES) {
    const frame = page.frameLocator(`iframe[title="${name}"]`)
    await expect(frame.locator('[data-gallery="button"]')).toBeVisible()
  }
})
