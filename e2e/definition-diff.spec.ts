// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'

// 差异视图（#1070）：在真浏览器里看用户看到的——删除行与新增行的底色不同、左侧条真的画出来（宽度非零、取像素），
// 头部的 +N −M 对，折叠的段点开后多出行。测试页 e2e/harness/definition-diff.tsx 只画夹具。

const rgb = (color: string) => color.match(/\d+(\.\d+)?/g)!.map(Number)

test.describe('DefinitionDiff', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/definition-diff.html')
    await page.getByTestId('tool').locator('.k-ddiff-row.del').first().waitFor()
  })

  test('改两行的定义：+2 −2，删除行与新增行底色不同，左条画出来了', async ({ page }) => {
    const tool = page.getByTestId('tool')
    await expect(tool.locator('.k-ddiff-count')).toHaveText('+2−2')
    await expect(tool.locator('.k-ddiff-row.del')).toHaveCount(2)
    await expect(tool.locator('.k-ddiff-row.add')).toHaveCount(2)

    const style = (selector: string) =>
      tool
        .locator(selector)
        .first()
        .evaluate((el) => {
          // 底色在格子上（钉住的格子要不透明），取代码格的计算色。
          const row = getComputedStyle(el.querySelector('.k-ddiff-code')!)
          const bar = el.querySelector('.k-ddiff-bar')!
          const barStyle = getComputedStyle(bar)
          return {
            background: row.backgroundColor,
            barWidth: bar.getBoundingClientRect().width,
            barBackground: barStyle.backgroundImage !== 'none' ? barStyle.backgroundImage : barStyle.backgroundColor,
          }
        })
    const del = await style('.k-ddiff-row.del')
    const add = await style('.k-ddiff-row.add')
    expect(del.background).not.toBe(add.background)
    // 删除行偏红、新增行偏绿（console 主题：#5a2b2b 与 #2a4a30）。
    const [dr, , db] = rgb(del.background)
    const [ar, ag] = rgb(add.background)
    expect(dr).toBeGreaterThan(db)
    expect(ag).toBeGreaterThan(ar)
    expect(del.barWidth).toBeGreaterThanOrEqual(3)
    expect(add.barWidth).toBeGreaterThanOrEqual(3)
    expect(del.barBackground).toContain('repeating-linear-gradient')
    expect(add.barBackground).not.toContain('gradient')
  })

  test('删除行的左条是点阵（4 实 2 空），新增行的左条是实心：按像素数', async ({ page }) => {
    const tool = page.getByTestId('tool')
    const column = (kind: 'del' | 'add') => tool.locator(`.k-ddiff-row.${kind} .k-ddiff-bar`).first().screenshot()
    // 取条（3px 宽、24px 高）中间那一列：把 PNG 交给浏览器解出来，逐个像素看有没有上色。
    const painted = async (png: Buffer) =>
      page.evaluate(async (base64) => {
        const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob())
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
        const ctx = canvas.getContext('2d')!
        ctx.drawImage(bitmap, 0, 0)
        const data = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data
        const rows: boolean[] = []
        for (let y = 0; y < bitmap.height; y++) {
          const at = (y * bitmap.width + 1) * 4
          const [r, g, b] = [data[at], data[at + 1], data[at + 2]]
          // 行的底色是暗红 / 暗绿（最亮的通道不到 0x60）；条是饱和的红 / 绿（最亮的通道在 0xa0 以上）。
          rows.push(Math.max(r, g, b) > 0xa0)
        }
        return rows
      }, png.toString('base64'))
    const delRows = await painted(await column('del'))
    const addRows = await painted(await column('add'))
    expect(addRows.every(Boolean)).toBe(true)
    expect(delRows.some(Boolean)).toBe(true)
    expect(delRows.some((on) => !on)).toBe(true)
    // 4 实 2 空：任何连续的实心段不超过 4 个 CSS 像素（截图是设备像素，按设备像素比折算，边缘多容 1）。
    const dpr = await page.evaluate(() => devicePixelRatio)
    let longest = 0
    let run = 0
    for (const on of delRows) {
      run = on ? run + 1 : 0
      longest = Math.max(longest, run)
    }
    expect(longest).toBeLessThanOrEqual(Math.ceil(4 * dpr) + 1)
  })

  test('长脚本：折出两段，点「展开」后那一段的行出现，另一段仍折着', async ({ page }) => {
    const script = page.getByTestId('script')
    const buttons = script.locator('.k-ddiff-expand')
    await expect(script.locator('.k-ddiff-count')).toHaveText('+1−1')
    await expect(buttons).toHaveCount(2)
    await expect(buttons.first()).toBeVisible()
    await expect(buttons.first()).toHaveText('展开 244 行')
    const before = await script.locator('.k-ddiff-row').count()
    await buttons.first().click()
    await expect(buttons).toHaveCount(1)
    expect(await script.locator('.k-ddiff-row').count()).toBe(before + 244)
    await expect(script.locator('.k-ddiff-code', { hasText: 'step(100)' })).toBeVisible()
  })

  test('头部计数钉在可见区右边；长行横向滚动能看到末尾，底色跟着整行', async ({ page }) => {
    const tool = page.getByTestId('tool')
    const viewport = page.viewportSize()!
    const figure = (await tool.locator('.k-ddiff').first().boundingBox())!
    expect(figure.x + figure.width).toBeLessThanOrEqual(viewport.width)
    const counter = tool.locator('.k-ddiff-count').first()
    const count = (await counter.boundingBox())!
    expect(count.width).toBeGreaterThan(0)
    expect(count.x).toBeGreaterThanOrEqual(0)
    expect(count.x + count.width).toBeLessThanOrEqual(figure.x + figure.width)
    // 长描述那一行比差异区宽：差异区能横向滚；滚到底后行末的字在差异区可见范围内；头部计数不动。
    const scroller = tool.locator('.k-ddiff-scroll').first()
    expect(await scroller.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeGreaterThan(0)
    await scroller.evaluate((el) => el.scrollTo({ left: el.scrollWidth }))
    const tail = (await tool.locator('.k-ddiff-code', { hasText: 'trade lock is on' }).boundingBox())!
    const area = (await scroller.boundingBox())!
    expect(tail.x + tail.width).toBeLessThanOrEqual(area.x + area.width + 1)
    expect(tail.x + tail.width).toBeGreaterThan(area.x)
    const rowBox = (await tool.locator('.k-ddiff-row.add').first().boundingBox())!
    expect(rowBox.x + rowBox.width).toBeGreaterThanOrEqual(area.x + area.width - 1)
    expect(await counter.boundingBox()).toEqual(count)
  })

  test('滚到末尾后：行号、装订线和左条仍钉在左边，删除行左条仍是点阵、新增行仍是实心', async ({ page }) => {
    const tool = page.getByTestId('tool')
    const scroller = tool.locator('.k-ddiff-scroll').first()
    await scroller.evaluate((el) => el.scrollTo({ left: el.scrollWidth }))
    const area = (await scroller.boundingBox())!
    for (const selector of ['.k-ddiff-row.del', '.k-ddiff-row.add']) {
      const row = tool.locator(selector).first()
      for (const cell of ['.k-ddiff-bar', '.k-ddiff-no >> nth=0', '.k-ddiff-no >> nth=1', '.k-ddiff-sign']) {
        const box = (await row.locator(cell).boundingBox())!
        expect(box.width).toBeGreaterThan(0)
        expect(box.x).toBeGreaterThanOrEqual(area.x - 0.5)
        expect(box.x + box.width).toBeLessThanOrEqual(area.x + 3 + 40 + 40 + 20 + 0.5)
      }
    }
    // 左条的像素：删除行有实有空，新增行满格（同未滚动时的判法）。
    const bar = async (kind: 'del' | 'add') => {
      const png = await tool.locator(`.k-ddiff-row.${kind} .k-ddiff-bar`).first().screenshot()
      return page.evaluate(async (base64) => {
        const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob())
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
        const ctx = canvas.getContext('2d')!
        ctx.drawImage(bitmap, 0, 0)
        const data = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data
        const rows: boolean[] = []
        for (let y = 0; y < bitmap.height; y++) {
          const at = (y * bitmap.width + 1) * 4
          rows.push(Math.max(data[at], data[at + 1], data[at + 2]) > 0xa0)
        }
        return rows
      }, png.toString('base64'))
    }
    expect((await bar('add')).every(Boolean)).toBe(true)
    const del = await bar('del')
    expect(del.some(Boolean)).toBe(true)
    expect(del.some((on) => !on)).toBe(true)
    // 行号文字没被滚走的代码盖住：行号格在最上层，取它中心点的元素就是它自己。
    await tool.scrollIntoViewIfNeeded()
    const number = (await tool.locator('.k-ddiff-row.del .k-ddiff-no').first().boundingBox())!
    const topmost = await page.evaluate(
      ([x, y]) => document.elementFromPoint(x, y)?.className,
      [number.x + number.width / 2, number.y + number.height / 2],
    )
    expect(topmost).toBe('k-ddiff-no')
    // 折叠行的内容钉在可见区左边：长脚本那一块滚到末尾后，「展开」按钮仍在它的差异区内。
    const script = page.getByTestId('script')
    const scriptScroller = script.locator('.k-ddiff-scroll').first()
    expect(await scriptScroller.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeGreaterThan(0)
    await scriptScroller.evaluate((el) => el.scrollTo({ left: el.scrollWidth }))
    const expand = (await script.locator('.k-ddiff-expand-label').first().boundingBox())!
    const scriptArea = (await scriptScroller.boundingBox())!
    expect(expand.width).toBeGreaterThan(0)
    expect(expand.x).toBeGreaterThanOrEqual(scriptArea.x - 0.5)
    expect(expand.x + expand.width).toBeLessThanOrEqual(scriptArea.x + scriptArea.width + 0.5)
    await expect(script.locator('.k-ddiff-expand').first()).toBeVisible()
    // 整行仍是按钮：点最右侧（不在文字上）也能展开。
    await scriptScroller.evaluate((el) => el.scrollTo({ left: 0 }))
    const buttons = script.locator('.k-ddiff-expand')
    const before = await buttons.count()
    // page.mouse 用视口坐标：脚本块在页面下方，先滚进视口再量、再点。
    await script.scrollIntoViewIfNeeded()
    const target = (await buttons.first().boundingBox())!
    const foldArea = (await scriptScroller.boundingBox())!
    expect(target.y).toBeGreaterThanOrEqual(0)
    expect(target.y + target.height).toBeLessThanOrEqual(page.viewportSize()!.height)
    // 量：折叠按钮至少铺满差异区的可见宽度（差异区能横向滚时，按钮跟格子一样跨整张表，比可见宽度更宽；不能缩成内容宽）。
    const measured = await scriptScroller.evaluate((el) => ({
      visible: el.clientWidth,
      table: el.scrollWidth,
      button: el.querySelector('.k-ddiff-expand')!.getBoundingClientRect().width,
    }))
    console.log('折叠按钮宽度', JSON.stringify(measured))
    expect(measured.button).toBeGreaterThanOrEqual(measured.visible - 1)
    expect(Math.abs(measured.button - measured.table)).toBeLessThanOrEqual(1)
    // 点之前先看落点是什么元素：失败时能看出点击落在哪里。
    const hit = await page.evaluate(
      ([x, y]) => (document.elementFromPoint(x, y) as HTMLElement | null)?.className,
      [foldArea.x + foldArea.width - 4, target.y + target.height / 2],
    )
    console.log('点击落点', JSON.stringify(hit))
    await page.mouse.click(foldArea.x + foldArea.width - 4, target.y + target.height / 2)
    await expect(buttons).toHaveCount(before - 1)
    await scriptScroller.evaluate((el) => el.scrollTo({ left: el.scrollWidth }))
  })
  test('代码字体：等宽 13px、行高 24px、字重 400（走排版档，不写字面数字）', async ({ page }) => {
    const style = await page
      .getByTestId('tool')
      .locator('.k-ddiff-table')
      .first()
      .evaluate((el) => {
        const cs = getComputedStyle(el)
        return { size: cs.fontSize, line: cs.lineHeight, weight: cs.fontWeight, family: cs.fontFamily }
      })
    expect(style.size).toBe('13px')
    expect(style.line).toBe('24px')
    expect(style.weight).toBe('400')
    expect(style.family).toContain('JetBrains Mono')
  })

  test('钉住的格子之间没有缝：滚到末尾后，格子边界处没有滚走的字漏出来', async ({ page }) => {
    const script = page.getByTestId('script')
    const scriptScroller = script.locator('.k-ddiff-scroll').first()
    await script.scrollIntoViewIfNeeded()
    await scriptScroller.evaluate((el) => el.scrollTo({ left: el.scrollWidth }))
    // 钉住的格子之间没有缝：小数设备像素比下边界落在半个像素上，滚走的字会从缝里漏出来。
    // 取脚本块新增行（那一行有一长段注释，滚到末尾时字正好在钉住的格子底下）最左 103 css 像素的截图，格子边界（43、83）两侧各 1.5 css 像素的竖条里，除了行底色什么都不该有（那里没有字）。
    const addRow = script.locator('.k-ddiff-row.add').first()
    const dpr = await page.evaluate(() => devicePixelRatio)
    // 行的框已随滚动移出可见区，不能直接截它：截差异区的可见部分，再按新增行的纵向位置取那一条。
    const rowTop = (await addRow.boundingBox())!.y - (await scriptScroller.boundingBox())!.y
    const strip = await scriptScroller.screenshot()
    const stray = await page.evaluate(
      async ([base64, ratio, top]) => {
        const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob())
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
        const ctx = canvas.getContext('2d')!
        ctx.drawImage(bitmap, 0, 0)
        const data = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data
        const at = (x: number, y: number) => [
          data[(y * bitmap.width + x) * 4],
          data[(y * bitmap.width + x) * 4 + 1],
          data[(y * bitmap.width + x) * 4 + 2],
        ]
        const base = at(Math.round(20 * ratio), Math.round((top + 2) * ratio))
        let count = 0
        for (const edge of [43, 83]) {
          for (let x = Math.floor((edge - 1.5) * ratio); x <= Math.ceil((edge + 1.5) * ratio); x++) {
            for (let y = Math.ceil((top + 2) * ratio); y < Math.floor((top + 22) * ratio); y++) {
              const pixel = at(x, y)
              if (Math.abs(pixel[0] - base[0]) + Math.abs(pixel[1] - base[1]) + Math.abs(pixel[2] - base[2]) > 12)
                count++
            }
          }
        }
        return count
      },
      [strip.toString('base64'), dpr, rowTop] as const,
    )
    console.log('缝处异常像素', stray, 'dpr', dpr)
    expect(stray).toBe(0)
  })
})
