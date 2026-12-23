// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { EXAMPLE_SCRIPTS } from '../src/analysis/script/examples'
import { openPanel } from './support'

// 回测交易列表点一笔看 K 线（#2852，TSP 对齐表 B10）。行情是测试车道里的模拟 A 股：ST 模拟主板 004997（涨跌幅 5%）上跑示例
// 「打板 · 涨停次日」（同 research-ashare.spec.ts），出两笔已平的多单（02-26 进的那一笔是亏的）。
// 测的是用户看得见的：点一行出弹层，头部读数与 A 股标注；画布上持有区间的底色（像素）；← → 切交易跟表格排序走、到头停住并提示；
// Esc 关上后焦点回到交易列表；「在图表里打开」把同组的图摆到这一段。

const LIMIT_UP = EXAMPLE_SCRIPTS.find((example) => example.id === 'limit-up')!.script
const ST = '004997.XSHE'

/**
 * 弹层里那张图的主画布上，持有区间底色那一横条（离绘图区顶边 12px，K 线自动缩放留了上边距，那里只有底色）：
 * 返回比最左边那一列（区间外的背景）淡淡偏向 --pnl-down 的列数（CSS 像素）。持有区间亏了，底色是淡跌色。
 */
const bandColumns = (page: Page) =>
  page.evaluate(() => {
    const probe = document.createElement('canvas').getContext('2d')!
    probe.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--pnl-down').trim() || '#ff5a5a'
    const hex = probe.fillStyle as string
    const down = [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16))
    const host = document.querySelector<HTMLElement>('.kc-trade-kline-chart')!
    let best = 0
    for (const canvas of host.querySelectorAll('canvas')) {
      const scale = canvas.width / canvas.clientWidth
      if (!(scale > 0)) continue
      const y = Math.round(12 * scale)
      const row = canvas.getContext('2d')!.getImageData(0, y, canvas.width, 1).data
      const background = [row[0], row[1], row[2]]
      let hits = 0
      for (let x = 0; x < canvas.width; x += 1) {
        const pixel = [row[x * 4], row[x * 4 + 1], row[x * 4 + 2]]
        const moved = pixel.map((value, channel) => value - background[channel]!)
        const target = down.map((value, channel) => value - background[channel]!)
        const size = (list: number[]) => Math.hypot(...list)
        // 淡淡地往跌色那边挪：方向跟「跌色 − 背景」一致（夹角余弦 > 0.97，灰字、别的颜色不算），挪的量在 3 到跌色全量的四成之间
        // （整根 K 线的实体是全量，不算；底色的不透明度是 0.1）。
        const cosine =
          moved.reduce((sum, value, channel) => sum + value * target[channel]!, 0) / (size(moved) * size(target) || 1)
        if (cosine > 0.97 && size(moved) >= 3 && size(moved) <= 0.4 * size(target)) hits += 1
      }
      best = Math.max(best, hits / scale)
    }
    return best
  })

test('backtest-trade-kline', async ({ page }) => {
  test.setTimeout(120_000)
  await page.setViewportSize({ width: 1100, height: 1100 })
  await openPanel(page, {
    kind: 'chart',
    symbol: ST,
    width: 1060,
    height: 420,
    group: 'A',
    settings: { timeframe: 'D' },
    layers: [{ id: 'l1', ref: 'script', hidden: false, script: LIMIT_UP, params: { limit: 5 } }],
    peer: { kind: 'backtest', symbol: null },
  })
  const report = page.locator('#pane2')
  await expect(report.locator('[data-metric="tradeCount"]')).toBeVisible({ timeout: 60_000 })
  await report.getByRole('button', { name: '交易列表' }).click()
  const grid = report.getByRole('grid', { name: '交易列表' })
  const rows = grid.locator('[data-row]')
  await expect.poll(() => rows.count()).toBeGreaterThanOrEqual(2)

  // 日线回测：进出场列只写交易日（不写 08:00 这类钟点），信号名不占时间列。
  await expect(rows.first()).toHaveText(/^\d+多\d{4}-\d{2}-\d{2}\d+\.\d+\d{4}-\d{2}-\d{2}\d+\.\d+/)
  await expect(rows.first()).not.toContainText(':')

  // 点第一行：弹层出来，头部写方向、开平价、持有、收益、MFE / MAE；A 股约束开着，标出 T+1。
  await rows.first().click()
  const dialog = page.getByRole('dialog', { name: '第 1 笔交易' })
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('1 / ')
  const head = dialog.getByRole('definition')
  await expect(head.first()).toHaveText('多')
  await expect(head.nth(1)).toHaveText(/^\d+\.\d+ → \d+\.\d+$/)
  await expect(head.nth(2)).toHaveText(/^(\d+ 根|不足 1 根) · \d+ 个交易日$/)
  await expect(head.nth(4)).toHaveText(/^\+\d+\.\d{2}%$/)
  await expect(head.nth(5)).toHaveText(/^(-\d+\.\d{2}%|—|0\.00%)$/)
  // 第二行：进场写信号名；出场是平这一笔自己的信号，不另写括号。
  // 打板示例的信号是我们内置的固定标识（脚本里写 Limit-up），中文界面写译名「涨停次日」，不混英文（#3028 评审）。
  await expect(dialog.locator('.kc-trade-kline-when')).toHaveText(
    /^进场 \d{4}-\d{2}-\d{2}（信号：涨停次日） → 出场 \d{4}-\d{2}-\d{2}$/,
  )
  await expect(dialog.getByRole('list', { name: 'A 股标注' })).toContainText('买入的当天不能卖')
  // 画布上：持有区间整段底色（亏了是淡跌色），至少一根柱宽。
  await expect.poll(() => bandColumns(page), { message: '持有区间的底色' }).toBeGreaterThanOrEqual(3)

  // ← → 切交易：顺序跟表格一样；到头停住，底栏写「已经是最后一笔」，不绕回第一笔。
  // 切的时候对话框不上下跳：第 1 笔有「前面只有 N 根」一行、第 2 笔没有，高度与底栏按钮的位置都不变。
  // 量之前等入场动画放完（放的时候对话框带着 scale）。
  const settled = () => page.waitForFunction(() => document.getAnimations().every((one) => one.playState !== 'running'))
  const footAt = async () =>
    (await page
      .getByRole('dialog')
      .getByRole('button', { name: /下一笔/ })
      .boundingBox())!.y
  await settled()
  const first = { foot: await footAt(), box: (await page.getByRole('dialog').boundingBox())!.height }
  await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('dialog', { name: /第 \d+ 笔交易/ })).toContainText('2 / ')
  await settled()
  await expect
    .poll(async () => (await page.getByRole('dialog').boundingBox())!.height, { message: '切交易时对话框高度不变' })
    .toBe(first.box)
  await expect.poll(footAt, { message: '切交易时底栏按钮不挪' }).toBe(first.foot)
  const total = Number((await page.getByRole('dialog').textContent())!.match(/2 \/ (\d+)/)![1])
  for (let index = 2; index < total; index += 1) await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('dialog').getByRole('status')).toHaveText('已经是最后一笔')
  await expect(page.getByRole('dialog')).toContainText(`${total} / ${total}`)
  await page.keyboard.press('ArrowLeft')
  await expect(page.getByRole('dialog')).toContainText(`${total - 1} / ${total}`)

  // Esc 关上：焦点回到交易列表。
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(grid).toBeFocused()

  // 按净盈亏倒序：弹层的第一笔就是表上第一行那一笔。
  await grid
    .getByRole('columnheader', { name: /净盈亏/ })
    .getByRole('button')
    .click()
  await grid
    .getByRole('columnheader', { name: /净盈亏/ })
    .getByRole('button')
    .click()
  // 键盘走：回到表上第一行（Home）按 Enter 打开。表上排第一的那一行是 aria-rowindex 2（表头是 1）。
  await grid.focus()
  await page.keyboard.press('Home')
  const top = grid.locator('[data-row][aria-rowindex="2"]')
  const firstId = await top.getAttribute('data-row')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog', { name: `第 ${Number(firstId) + 1} 笔交易` })).toContainText(`1 / ${total}`)

  // 在图表里打开：同组的图摆到这一笔的进场到出场，弹层关上。
  const before = await page.evaluate(() => window.panelHarness.chart()!.visibleTimeRange())
  await page.getByRole('dialog').getByRole('button', { name: '在图表里打开' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  const shown = await page.evaluate(() => ({ range: window.panelHarness.chart()!.visibleTimeRange() }))
  expect(shown.range, '图上有可见范围').not.toBeNull()
  // 可见范围换了：摆到了那一笔（原来是最新的那一段）。
  await expect.poll(() => page.evaluate(() => window.panelHarness.chart()!.visibleTimeRange())).not.toEqual(before)
})
