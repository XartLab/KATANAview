// SPDX-License-Identifier: AGPL-3.0-only
// 无界面确定性截图核心：每次截取在独立浏览器上下文中用固定虚拟时间打开目标面板与状态，
// 等待字体加载与两帧渲染稳定后截取零容差 PNG，供 pnpm shot 与 e2e/reproducible-screenshot.spec.ts 共用。
import { expect, type Browser } from '@playwright/test'
import { openPanel, setTime } from '../support'
import { installWorst } from '../sweep/worst-data'
import {
  sha256Hex,
  verifyIdenticalCaptures,
  type IdenticalCheckResult,
  type ShotCapture,
  type ShotPlan,
} from './plan'

export async function captureDeterministicPanel(
  browser: Browser,
  plan: ShotPlan,
  run: number,
): Promise<ShotCapture> {
  const context = await browser.newContext({
    viewport: { width: plan.width + 40, height: plan.height + 80 },
    deviceScaleFactor: plan.dpr,
    timezoneId: 'UTC',
    locale: 'zh-CN',
  })
  try {
    const page = await context.newPage()
    if (plan.state === 'empty' || plan.state === 'one' || plan.state === 'long') {
      await page.addInitScript(installWorst, plan.state)
    }
    await openPanel(page, {
      kind: plan.kind,
      symbol: plan.symbol,
      settings: plan.settings,
      time: plan.time,
      width: plan.width,
      height: plan.height,
      toolbar: plan.toolbar,
      linked: plan.state !== 'disconnected',
    })
    if (plan.advanceMs > 0) {
      await setTime(page, plan.time + plan.advanceMs)
    }

    const pane = page.locator('#pane')
    await expect(pane).toBeVisible()
    await page.waitForFunction(() => {
      const root = document.querySelector<HTMLElement>('#pane')
      if (!root) return false
      const rect = root.getBoundingClientRect()
      if (rect.width < 1 || rect.height < 1) return false
      if (root.querySelector('[aria-busy="true"]')) return false
      const hasContent = root.innerText.trim().length > 0 || root.querySelector('canvas, svg') !== null
      return hasContent && document.fonts.status === 'loaded'
    })
    await page.evaluate(async () => {
      await document.fonts.ready
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => resolve())
        })
      })
    })

    const target = plan.fullPage ? page : pane
    const raw = await target.screenshot({ animations: 'disabled', caret: 'hide' })
    const bytes = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
    return {
      run,
      bytes,
      sha256: sha256Hex(bytes),
      byteLength: bytes.byteLength,
    }
  } finally {
    await context.close()
  }
}

export async function runDeterministicShot(
  browser: Browser,
  plan: ShotPlan,
): Promise<{ captures: ShotCapture[]; check: IdenticalCheckResult | null }> {
  const captures: ShotCapture[] = []
  for (let run = 1; run <= plan.repeat; run += 1) {
    captures.push(await captureDeterministicPanel(browser, plan, run))
  }
  const check = plan.verifyIdentical ? verifyIdenticalCaptures(captures) : null
  return { captures, check }
}
