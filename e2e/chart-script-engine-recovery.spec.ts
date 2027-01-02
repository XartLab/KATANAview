// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './support'

// 脚本 Worker 引擎加载失败与恢复（#2605）：
// 1. 正常情况下经图表指标库入口加示例脚本，图例有数值输出；
// 2. 两个脚本请求都已发到同一 Worker 后，对真实引擎模块请求注入一次拒绝，两图层都在图例显示「脚本引擎加载失败」；
// 3. 解除故障后，在同一页经图层入口加入另一份有效脚本，新建 Worker 并输出数值。

const ENGINE_MODULE = /\/assets\/engine\d*-[^/]*\.js(?:\?|$)|\/packages\/script\/src\/engine\.ts(?:\?|$)/

const legendRow = (page: Page, title: string) => page.locator('.kc-legend-row').filter({ hasText: title })

async function openChart(page: Page) {
  await page.setViewportSize({ width: 1240, height: 800 })
  await openPanel(page, { kind: 'chart', width: 1100, height: 700, toolbar: true })
  // 等本地模拟行情的 K 线就位，图例已有价格读数。
  await expect(page.locator('.kc-legend').first()).toContainText(/\d+\.\d+/, { timeout: 20_000 })
}

async function addExampleScripts(page: Page, names: readonly string[]) {
  await page
    .getByRole('button', { name: /^指标( \d+)?$/ })
    .first()
    .click()
  const dialog = page.getByRole('dialog', { name: '指标' })
  for (const name of names) {
    await dialog.getByRole('textbox', { name: '搜索指标' }).fill(name)
    // 「十字星」内置指标里也有一个，要的是示例那一栏的脚本。
    await dialog
      .getByRole('listbox', { name: /^(示例|策略)$/ })
      .getByRole('option', { name, exact: true })
      .click()
  }
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
}

test.describe('脚本 Worker 引擎加载失败后可恢复（#2605）', () => {
  test.describe.configure({ timeout: 120_000 })

  test('正常情况下经图表入口加入有效脚本能产出数值输出', async ({ page }) => {
    await openChart(page)
    await addExampleScripts(page, ['均线交叉（策略）'])
    const row = legendRow(page, 'MA Cross')
    await expect(row).toHaveCount(1)
    await expect(row.locator('.kc-legend-note')).toHaveCount(0)
    await expect(row.locator('.kc-legend-kv').first()).toHaveText(/\d/, { timeout: 60_000 })
  })

  test('两请求提交后引擎模块加载拒绝：两图层都报加载失败，解除故障后同页新脚本恢复输出', async ({ page, context }) => {
    // 只计数发给脚本 Worker 的 run 请求，不改 Worker 或消息行为，用来在两请求都提交后再触发模块加载拒绝。
    await page.addInitScript(() => {
      const original = Worker.prototype.postMessage
      let runs = 0
      Worker.prototype.postMessage = function (
        this: Worker,
        message: unknown,
        transferOrOptions?: Transferable[] | StructuredSerializeOptions,
      ) {
        if (typeof message === 'object' && message !== null && (message as { type?: unknown }).type === 'run') {
          runs += 1
          ;(window as unknown as { __scriptRuns?: number }).__scriptRuns = runs
        }
        if (transferOrOptions === undefined) {
          original.call(this, message)
        } else if (Array.isArray(transferOrOptions)) {
          original.call(this, message, { transfer: transferOrOptions })
        } else {
          original.call(this, message, transferOrOptions)
        }
      }
    })

    await openChart(page)

    let engineRequests = 0
    let failNext = true
    let releaseBlocked: (() => void) | null = null
    const blocked = new Promise<void>((resolve) => {
      releaseBlocked = resolve
    })

    await context.route(ENGINE_MODULE, async (route) => {
      engineRequests += 1
      if (failNext) {
        failNext = false
        await blocked
        await route.abort('failed')
        return
      }
      await route.continue()
    })

    await addExampleScripts(page, ['吞没形态', '十字星'])

    const postedRuns = () => page.evaluate(() => (window as unknown as { __scriptRuns?: number }).__scriptRuns ?? 0)
    await expect.poll(() => engineRequests, { timeout: 20_000 }).toBe(1)
    await expect.poll(postedRuns, { timeout: 20_000 }).toBeGreaterThanOrEqual(2)

    releaseBlocked!()

    const engulfingNote = legendRow(page, 'Engulfing').locator('.kc-legend-note')
    const dojiNote = legendRow(page, 'Doji').locator('.kc-legend-note')
    await expect(engulfingNote).toHaveText('脚本引擎加载失败', { timeout: 20_000 })
    await expect(dojiNote).toHaveText('脚本引擎加载失败', { timeout: 20_000 })

    await addExampleScripts(page, ['均线交叉（策略）'])
    await expect.poll(() => engineRequests, { timeout: 20_000 }).toBe(2)

    const recovered = legendRow(page, 'MA Cross')
    await expect(recovered).toHaveCount(1)
    await expect(recovered.locator('.kc-legend-note')).toHaveCount(0)
    await expect(recovered.locator('.kc-legend-kv').first()).toHaveText(/\d/, { timeout: 60_000 })
  })
})
