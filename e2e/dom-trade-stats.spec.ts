// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { FIXED_TIME, openPanel, openSettingsTab, setTime } from './support'

// 市场深度的价差内、穿卖一、穿买一三列（#736）：经测试车道打开，在设置 › 列里打开三列，拨时间让模拟行情推一阵成交，
// 再读画出来的像素：三列各自的那一段里有字（没有成交的格子不写字，有字就是非零的数）。
// 行在 Worker 里画到转出去的画布上，页面读不了它的像素，所以截一张图，在页面里解码后按列头的横向范围数「墨点」。

test.use({ viewport: { width: 1400, height: 700 } })

const NEW_COLUMNS = ['价差内', '穿卖一', '穿买一'] as const

/** 每一列横向范围里与底色差得远的像素数（列头的范围就是行里那一列的范围）。 */
async function inkByColumn(page: Page, names: readonly string[]): Promise<Record<string, number>> {
  const rows = page.locator('.kc-dom-rows')
  const box = (await rows.boundingBox())!
  const spans = await Promise.all(
    names.map(async (name) => {
      const head = (await page.locator('.kc-dom-head > span', { hasText: new RegExp(`^${name}$`) }).boundingBox())!
      return { name, left: head.x - box.x, right: head.x - box.x + head.width }
    }),
  )
  // 截图按 CSS 像素出（scale: 'css'）：下面按列头的 CSS 坐标数像素，高缩放（dpr 1.75）下设备像素的图会错位到别的列。
  const png = (await rows.screenshot({ scale: 'css' })).toString('base64')
  return page.evaluate(
    async ({ data, spans }) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob())
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
      const g = canvas.getContext('2d')!
      g.drawImage(bitmap, 0, 0)
      const { data: pixels, width, height } = g.getImageData(0, 0, bitmap.width, bitmap.height)
      // 底色取左上角那个像素（买单列靠左的空白）。
      const back = [pixels[0]!, pixels[1]!, pixels[2]!]
      const far = (x: number, y: number) => {
        const at = (y * width + x) * 4
        return (
          Math.abs(pixels[at]! - back[0]!) +
            Math.abs(pixels[at + 1]! - back[1]!) +
            Math.abs(pixels[at + 2]! - back[2]!) >
          120
        )
      }
      // 买一那一行上下的横线横穿所有列：大半个宽度都着色的像素行不算字。
      const lines = new Set<number>()
      for (let y = 0; y < height; y += 1) {
        let count = 0
        for (let x = 0; x < width; x += 1) if (far(x, y)) count += 1
        if (count > width * 0.8) lines.add(y)
      }
      const out: Record<string, number> = {}
      for (const span of spans) {
        let ink = 0
        // 两边各让 3 像素，不数列边上的线。
        for (let y = 0; y < height; y += 1)
          if (!lines.has(y))
            for (let x = Math.ceil(span.left) + 3; x < Math.min(width, Math.floor(span.right) - 3); x += 1)
              if (far(x, y)) ink += 1
        out[span.name] = ink
      }
      return out
    },
    { data: png, spans },
  )
}

test('市场深度：设置 › 列里打开价差内、穿卖一、穿买一，推一阵成交后三列里都画出了数字', async ({ page }) => {
  await openPanel(page, { kind: 'dom', width: 1400, height: 700, toolbar: true, settingsWindow: true })
  const rows = page.locator('.kc-dom-rows')
  await expect(rows).toHaveAccessibleDescription(/买一 /, { timeout: 10_000 })
  await page.locator('.kc-tool[aria-label="设置"]').click()
  await openSettingsTab(page, '列')
  for (const name of NEW_COLUMNS) {
    const toggle = page.getByRole('checkbox', { name: `${name}显示` })
    await expect(toggle).not.toBeChecked()
    await toggle.click()
    await expect(toggle).toBeChecked()
  }
  // 设置窗浮在面板上会盖住下面量的像素：确定关掉它再数。
  await page.locator('.kc-setwin').getByRole('button', { name: '确定' }).click()
  await expect(page.locator('.kc-setwin')).toHaveCount(0)
  for (const name of NEW_COLUMNS) await expect(page.locator('.kc-dom-head > span', { hasText: name })).toBeVisible()
  // 刚打开、还没有成交时三列是空的：证明下面数到的字是之后推来的成交画的。
  const before = await inkByColumn(page, NEW_COLUMNS)
  for (const name of NEW_COLUMNS) expect(before[name], `${name}：还没推成交`).toBe(0)
  // 拨一分钟，一秒一步：模拟行情每一秒都有扫过卖一、买一和价差里的成交（packages/market/src/sim/trades.test.ts）。
  for (let second = 1; second <= 60; second += 1) await setTime(page, FIXED_TIME + second * 1000)
  await expect
    .poll(async () => Object.values(await inkByColumn(page, NEW_COLUMNS)).every((ink) => ink > 0), { timeout: 10_000 })
    .toBe(true)
})
