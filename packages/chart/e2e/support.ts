// SPDX-License-Identifier: AGPL-3.0-only
import type { Page } from '@playwright/test'
import type { ChartOptions, DeepPartial } from '../src'
import type { HeatHarness } from './harness/heatmap'
import type { Harness } from './harness/main'

declare global {
  interface Window {
    harness: Harness
    heat: HeatHarness
  }
}

/** 打开测试台并挂一张图。 */
export async function open(page: Page, options: DeepPartial<ChartOptions> = {}, setup: { spacing?: number } = {}) {
  await page.goto('/')
  await page.evaluate(async (json) => {
    const { options, setup } = JSON.parse(json)
    await window.harness.mount(options, setup)
  }, JSON.stringify({ options, setup }))
}

/** 在图表中央派发一次滚轮事件（可带 ctrlKey，模拟触控板捏合）。 */
export async function wheel(
  page: Page,
  init: { deltaX?: number; deltaY?: number; deltaMode?: number; ctrlKey?: boolean },
) {
  await page.evaluate((init) => {
    const target = document.querySelectorAll('canvas')[1]
    const rect = target.getBoundingClientRect()
    target.dispatchEvent(
      new WheelEvent('wheel', {
        clientX: rect.left + rect.width / 2,
        clientY: rect.top + rect.height / 2,
        bubbles: true,
        cancelable: true,
        ...init,
      }),
    )
  }, init)
}

export const range = (page: Page) => page.evaluate(() => window.harness.range!)
export const span = (r: { from: number; to: number }) => r.to - r.from
