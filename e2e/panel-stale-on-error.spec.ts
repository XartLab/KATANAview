// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { FIXED_TIME, SIM1, openPanel, setDatasetFault, setTime } from './support'

// 一格坏了只坏一格（决策记录 0037「增强，不替换」第二条，#661）：数据集这一次取不到（服务回「上游格式变了」），那一格留着上一次取到的结果，
// 顶上写「停在 03:00 · 原因」；同一时刻旁边的图表照常往前走。恢复以后停住的说明消失、数换成新的。
// 面板渲染时抛错同理：这一格留着出错前最后一次的画面，旁边的面板不受影响。

const FAULT = { code: 'format_changed', text: '上游返回的格式变了' }
const STOPPED = '停在 03:00 · 上游返回的格式变了，5 秒后重试'

// 一个工具里三个东西：涨跌排行表、涨幅第一的读数（都来自那个会坏的数据集），和一个不依赖它的读数（SIM1 的最新价）。
const moversTool = {
  title: 'Movers',
  components: [
    { id: 'root', component: 'Column', children: ['table', 'top', 'price'] },
    {
      id: 'table',
      component: 'Table',
      rows: { '@call': 'query', args: { dataset: 'sim.movers', params: { count: 3 } } },
    },
    {
      id: 'top',
      component: 'Readout',
      label: '涨幅第一',
      format: 'percent',
      value: {
        '@call': 'field',
        args: {
          table: { '@call': 'query', args: { dataset: 'sim.movers', params: { count: 3 } } },
          column: 'changePercent',
        },
      },
    },
    {
      id: 'price',
      component: 'Readout',
      label: '最新价',
      format: 'price',
      value: { '@call': 'quote', args: { symbol: SIM1, field: 'last' } },
    },
  ],
}

const readout = (page: Page, label: string) =>
  page.locator('#pane .kc-an-readout').filter({ hasText: label }).locator('.kc-an-readout-value')
const lastBar = (page: Page) =>
  page.evaluate(() => {
    const bar = window.panelHarness.chart('harness2')?.mainSeries().bars().at(-1)
    return bar ? JSON.stringify([bar.time, bar.close]) : null
  })

test('panel-stale-on-error-dataset', async ({ page }) => {
  await openPanel(page, {
    kind: 'analysis',
    symbol: SIM1,
    width: 560,
    height: 320,
    settings: { definition: JSON.stringify(moversTool) },
    peer: { kind: 'chart', symbol: SIM1 },
  })
  await page.waitForFunction(
    () => (window.panelHarness.chart('harness2')?.mainSeries().bars().length ?? 0) > 0,
    undefined,
    {
      timeout: 20_000,
    },
  )
  const rows = page.locator('#pane .kc-an-table tbody tr')
  await expect(rows).toHaveCount(3)
  await expect(readout(page, '涨幅第一')).toHaveText(/^[+−]\d+\.\d\d%$/)
  const tableBefore = await rows.allTextContents()
  const topBefore = await readout(page, '涨幅第一').textContent()
  const priceBefore = await readout(page, '最新价').textContent()
  const barBefore = await lastBar(page)
  await expect(page.locator('#pane .kc-stale-note')).toHaveCount(0)

  // 数据集坏了、时间往前走：下一次重取失败。
  await setDatasetFault(page, FAULT)
  await setTime(page, FIXED_TIME + 120_000)

  // 表留着上一次的结果，顶上写停在什么时候和原因；涨幅第一的读数留着旧值、只在它自己下面写原因。
  const note = page.locator('#pane .kc-an-table-wrap .kc-stale-note')
  await expect(note).toHaveText(STOPPED, { timeout: 15_000 })
  await expect(rows).toHaveText(tableBefore)
  await expect(readout(page, '涨幅第一')).toHaveText(topBefore!)
  await expect(
    page.locator('#pane .kc-an-readout').filter({ hasText: '涨幅第一' }).locator('.kc-stale-note'),
  ).toHaveText(STOPPED)
  // 不依赖它的读数没有说明，数跟着行情走；旁边的图表照常更新。
  await expect(
    page.locator('#pane .kc-an-readout').filter({ hasText: '最新价' }).locator('.kc-stale-note'),
  ).toHaveCount(0)
  await expect(readout(page, '最新价')).not.toHaveText(priceBefore!)
  await expect.poll(() => lastBar(page)).not.toBe(barBefore)
  await expect(page.locator('#pane2 .kc-panel-state')).toHaveCount(0)

  // 恢复：说明消失，表换成新的一次。
  await setDatasetFault(page, null)
  await expect(page.locator('#pane .kc-stale-note')).toHaveCount(0, { timeout: 15_000 })
  await expect(rows).toHaveCount(3)
  await expect(readout(page, '涨幅第一')).not.toHaveText(topBefore!)
})

test('panel-stale-on-error-render', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await openPanel(page, { kind: 'smartTape', width: 480, height: 280, peer: { kind: 'chart', symbol: SIM1 } })
  const status = page.locator('#pane .kc-canvas-table-status')
  await expect(status).toContainText('笔/秒')
  await page.waitForFunction(
    () => (window.panelHarness.chart('harness2')?.mainSeries().bars().length ?? 0) > 0,
    undefined,
    {
      timeout: 20_000,
    },
  )
  const statusBefore = await status.textContent()
  const barBefore = await lastBar(page)

  // 这一个面板渲染时开始抛错（另一个不抛）：留着出错前最后的画面，顶上写停在什么时候和原因，不是空白。
  await page.evaluate(() => {
    Object.assign(window, { harnessCrash: ['harness'] })
    window.panelHarness.settings({ retry: 1 })
  })
  const note = page.locator('#pane .kc-stale > .kc-stale-note')
  await expect(note).toHaveText('停在 03:00 · 测试台让面板抛的错重新加载')
  await expect(page.locator('#pane .kc-stale-frame .kc-canvas-table-status')).toHaveText(statusBefore!)
  await expect(page.locator('#pane .kc-panel-state')).toHaveCount(0)
  expect(errors).toEqual([])

  // 旁边的面板照常往前走。
  await setTime(page, FIXED_TIME + 120_000)
  await expect.poll(() => lastBar(page)).not.toBe(barBefore)
  await expect(page.locator('#pane2 .kc-stale')).toHaveCount(0)

  // 不再抛以后点「重新加载」：面板回来。
  await page.evaluate(() => {
    Object.assign(window, { harnessCrash: false })
  })
  await note.getByRole('button', { name: '重新加载' }).click()
  await expect(page.locator('#pane .kc-stale')).toHaveCount(0)
  await expect(status).toContainText('笔/秒')
})
