// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { FIXED_TIME, openPanel, setTime } from './support'

// 市场深度的轮廓清空、恢复、重置与价格列的最新成交标记（#738）：经测试车道推一阵成交，读画出来的像素。
// 行在 Worker 里画到转出去的画布上，页面读不了它的像素，所以截一张图，在页面里解码后数。
// 成交列只画直方（flowDisplay: bar）：没有成交的格子什么都不画，不写「-」，墨点数就是直方画了多少。
// 不拨时间就没有新行情，清空前后、恢复后的数据只差这几个命令，所以恢复后的直方应当跟清空前一模一样。

test.use({ viewport: { width: 1200, height: 600 } })

type Shot = { flow: number; marks: number[] }

/** 主动买、主动卖两列的墨点数，与价格列左边标记位每一行中间那个像素的颜色。 */
async function shot(page: Page): Promise<Shot> {
  const rows = page.locator('.kc-dom-rows')
  const box = (await rows.boundingBox())!
  const span = async (name: string) => {
    const head = (await page.locator('.kc-dom-head > span', { hasText: new RegExp(`^${name}$`) }).boundingBox())!
    return { left: head.x - box.x, right: head.x - box.x + head.width }
  }
  const flows = [await span('主动买'), await span('主动卖')]
  const price = await span('价格')
  // 截图按 CSS 像素出（scale: 'css'）：下面按列头的 CSS 坐标数像素，高缩放（dpr 1.75）下设备像素的图会错位到别的列。
  const png = (await rows.screenshot({ scale: 'css' })).toString('base64')
  return page.evaluate(
    async ({ data, flows, price }) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob())
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
      const g = canvas.getContext('2d')!
      g.drawImage(bitmap, 0, 0)
      const { data: pixels, width, height } = g.getImageData(0, 0, bitmap.width, bitmap.height)
      const at = (x: number, y: number) => {
        const i = (y * width + x) * 4
        return [pixels[i]!, pixels[i + 1]!, pixels[i + 2]!]
      }
      // 底色取出现最多的颜色：面板有焦点时四周有一圈焦点框，角上的像素不是底色。
      const tally = new Map<number, number>()
      for (let i = 0; i < pixels.length; i += 4) {
        const key = (pixels[i]! << 16) | (pixels[i + 1]! << 8) | pixels[i + 2]!
        tally.set(key, (tally.get(key) ?? 0) + 1)
      }
      const common = [...tally].reduce((a, b) => (b[1] > a[1] ? b : a))[0]
      const back = [(common >> 16) & 255, (common >> 8) & 255, common & 255]
      const far = (x: number, y: number) => at(x, y).reduce((sum, v, i) => sum + Math.abs(v - back[i]!), 0) > 60
      // 买一那一行上下的横线横穿所有列：大半个宽度都着色的像素行不算。
      const lines = new Set<number>()
      for (let y = 0; y < height; y += 1) {
        let count = 0
        for (let x = 0; x < width; x += 1) if (far(x, y)) count += 1
        if (count > width * 0.8) lines.add(y)
      }
      let flow = 0
      for (const span of flows)
        for (let y = 0; y < height; y += 1)
          if (!lines.has(y))
            for (let x = Math.ceil(span.left) + 3; x < Math.min(width, Math.floor(span.right) - 3); x += 1)
              if (far(x, y)) flow += 1
      // 标记是价格列左边 1–4 像素的竖条；每一行（20 像素高）取中间那个像素，记成一个数好比较。
      const marks: number[] = []
      for (let y = 10; y < height; y += 20) {
        const [r, gr, b] = at(Math.ceil(price.left) + 2, y)
        marks.push((r! << 16) | (gr! << 8) | b!)
      }
      return { flow, marks }
    },
    { data: png, flows, price },
  )
}

/** 跟上下两行颜色都不一样的那些行（最新成交标记所在的行）。 */
const marked = (marks: number[]) =>
  marks.flatMap((color, row) =>
    row > 0 && row < marks.length - 1 && color !== marks[row - 1] && color !== marks[row + 1] ? [row] : [],
  )

test('市场深度：推成交后清空、恢复，恢复后的直方跟清空前一样；重置后恢复不回来；最新成交那一档有标记', async ({
  page,
}) => {
  await openPanel(page, { kind: 'dom', width: 1200, height: 600, toolbar: true, settings: { flowDisplay: 'bar' } })
  const rows = page.locator('.kc-dom-rows')
  await expect(rows).toHaveAccessibleDescription(/买一 /, { timeout: 10_000 })
  const panel = page.locator('.kc-dom')

  // 还没有成交：直方是空的，价格列没有标记。
  const empty = await shot(page)
  expect(empty.flow).toBe(0)
  expect(marked(empty.marks)).toEqual([])

  // 拨半分钟，一秒一步：模拟行情每一秒都有成交。
  for (let second = 1; second <= 30; second += 1) await setTime(page, FIXED_TIME + second * 1000)
  await expect.poll(async () => (await shot(page)).flow, { timeout: 10_000 }).toBeGreaterThan(0)
  // 画面停稳了再记：Worker 按调度器的节奏画，连着两次一样才算。
  let before = await shot(page)
  await expect
    .poll(async () => {
      const next = await shot(page)
      const same = next.flow === before.flow
      before = next
      return same
    })
    .toBe(true)
  expect(marked(before.marks)).toHaveLength(1)

  // 工具条的「清空成交」（#1841 把它从内容区右键挪到了工具条）：直方没了，最新成交标记也没了。
  await page.getByRole('button', { name: '清空成交' }).click()
  await expect.poll(async () => (await shot(page)).flow).toBe(0)
  expect(marked((await shot(page)).marks)).toEqual([])

  // 热键 R 恢复：直方回来，跟清空前一模一样（这段时间没有新成交）。
  await panel.focus()
  await page.keyboard.press('r')
  await expect.poll(async () => (await shot(page)).flow).toBe(before.flow)

  // 右键菜单里也有恢复与重置。重置（Alt+R）清空并丢掉恢复点：再按 R 也回不来。
  await panel.click({ button: 'right', position: { x: 600, y: 300 } })
  await expect(page.getByRole('menuitem', { name: /^恢复主动买卖/ })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: /^重置轮廓/ })).toBeVisible()
  await page.keyboard.press('Escape')
  await panel.focus()
  await page.keyboard.press('Alt+r')
  await expect.poll(async () => (await shot(page)).flow).toBe(0)
  await page.keyboard.press('r')
  // 给 Worker 一拍画的时间，再确认还是空的。
  // browser-practice-allow fixed-wait: 证明按 r 之后画图 Worker 有时间画也仍是空的（负向断言），没有「没发生」的状态可等
  await page.waitForTimeout(300)
  expect((await shot(page)).flow).toBe(0)
})
