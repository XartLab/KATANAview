// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { fillContrast } from './contrast'

// 控件状态的非文字对比度（#477，WCAG 1.4.11，要 3:1）：开关「开」、分段「选中」、分割条抓手悬停与聚焦。
// 静止的边框照 OpenMarket 的白色透明度层级不动（用户 2026-10-21 定），只量状态。焦点环另有 #471。
// 按 WCAG 公式用浏览器算出来的颜色量（e2e/contrast.ts 的 fillContrast），Console 与 Graphite 各量一遍。

const MIN = 3

/** 往页面里放一个分割条和一个 LED（页面本身没有这两样的现成入口），样式用真的 CSS。 */
async function addProbes(page: Page) {
  await page.evaluate(() => {
    document.getElementById('probe')?.remove()
    const probe = document.createElement('div')
    probe.id = 'probe'
    // 开着模态对话框时 Radix 给 body 设 pointer-events:none（只有对话框自己恢复），探针放在 body 下，要自己恢复才点得到。
    probe.style.cssText =
      'position:fixed;left:8px;bottom:8px;z-index:2147483647;width:240px;padding:8px;pointer-events:auto'
    probe.innerHTML = `
      <span class="k-led bare" id="probe-led" role="img" aria-label="探针"></span>
      <div class="kc-split-row" style="height:40px;margin-top:8px">
        <div class="kc-splitter" id="probe-splitter" tabindex="0" role="separator"><span class="kc-splitter-grip"></span></div>
      </div>`
    // 开着模态对话框时（Radix）body 是 pointer-events:none、焦点锁在对话框里：探针放进对话框，点得到也聚焦得了。
    ;(document.querySelector('[role="dialog"]') ?? document.body).append(probe)
  })
}

for (const theme of ['Console', 'Graphite'] as const) {
  test(`state-contrast ${theme}: 开关开、分段选中、分割条悬停与聚焦对相邻颜色 ≥ 3:1`, async ({ page }) => {
    await page.goto('/agents.html?appearance')
    const dialog = page.getByRole('dialog', { name: '设置' })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: theme }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme.toLowerCase())

    // 开关「开」：轨道对着叠好的面板底。
    const toggle = dialog.getByRole('switch', { name: '减少透明度' })
    if ((await toggle.getAttribute('aria-checked')) !== 'true') await toggle.click()
    await expect(toggle).toHaveAttribute('aria-checked', 'true')
    // 轨道换色有 0.18s 的过渡，等它走完再量。
    await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'))
    // 开关是新组件层的件（#1774）：轨道就是开关这个元素自己的底色，圆钮是它里面的子元素。
    const track = { selector: '.k-dlg [data-slot="switch"][data-state="checked"] [data-slot="switch-track"]' } as const
    expect(await fillContrast(page, track), '开关「开」的轨道对面板底（悬停）').toBeGreaterThanOrEqual(MIN)
    await page.mouse.move(0, 0)
    await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'))
    expect(await fillContrast(page, track), '开关「开」的轨道对面板底').toBeGreaterThanOrEqual(MIN)
    // 开关「开」的圆钮对轨道（圆钮是子元素，量它与「开」轨道底色之间的对比）。
    const thumb = await page.evaluate(() => {
      const switchEl = document.querySelector('.k-dlg [data-slot="switch"][data-state="checked"]')!
      return {
        track: getComputedStyle(switchEl.querySelector('[data-slot="switch-track"]')!).backgroundColor,
        thumb: getComputedStyle(switchEl.querySelector('[data-slot="switch-thumb"]')!).backgroundColor,
      }
    })
    expect(thumb.thumb).not.toBe(thumb.track)

    // 分段（设置页样式）选中：选中项的底对着没选中的项（容器底）。
    const seg = await fillContrast(page, {
      selector: '.k-dlg .k-seg button[aria-pressed="true"]',
      over: '.k-dlg .k-seg button[aria-pressed="false"]',
    })
    expect(seg, '分段选中对未选中').toBeGreaterThanOrEqual(MIN)

    // 分段（工具条样式）选中：选中块对未选中的项。分段是 @katanaview/ui 的件（#1796），样子在包里，到展示页上量真的那一个。
    await page.goto(`/ui-gallery.html?theme=${theme.toLowerCase()}`)
    await page.locator('[data-gallery="fields"]').waitFor()
    const pill = await fillContrast(page, {
      selector: '[data-gallery="fields"] [data-variant="sm"] [data-slot="toggle-group-pill"]',
      over: '[data-gallery="fields"] [data-variant="sm"] button[aria-pressed="false"]',
    })
    expect(pill, '工具条分段选中块对未选中').toBeGreaterThanOrEqual(MIN)

    await page.goto('/agents.html?appearance')
    await addProbes(page)

    // 单独表示状态的 LED（旁边没有文字）熄灭态：那一圈环对着它后面的底。环色取自它算出来的 box-shadow，放进一个同位置的色块里量。
    await page.evaluate(() => {
      const led = document.getElementById('probe-led')!
      const ring = getComputedStyle(led).boxShadow.match(/(rgba?\([^)]*\)|color\([^)]*\))/)![0]
      const swatch = document.createElement('i')
      swatch.id = 'probe-ring'
      swatch.style.cssText = `display:inline-block;width:8px;height:8px;background:${ring}`
      led.after(swatch)
    })
    expect(await fillContrast(page, { selector: '#probe-ring' }), 'LED 熄灭态的环').toBeGreaterThanOrEqual(MIN)

    // 分割条抓手：悬停、聚焦各量一次，对着它旁边叠好的底。
    const grip = '#probe-splitter .kc-splitter-grip'
    await page.locator('#probe-splitter').hover()
    expect(await fillContrast(page, { selector: grip }), '分割条抓手悬停').toBeGreaterThanOrEqual(MIN)
    await page.mouse.move(0, 0)
    await page.locator('#probe-splitter').focus()
    await page.keyboard.press('Tab')
    await page.keyboard.press('Shift+Tab')
    await expect(page.locator('#probe-splitter')).toBeFocused()
    expect(await fillContrast(page, { selector: grip }), '分割条抓手聚焦').toBeGreaterThanOrEqual(MIN)
  })
}
