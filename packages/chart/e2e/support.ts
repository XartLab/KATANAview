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

// 以下两个与 e2e/settle.ts 同内容：图表包要能单独成仓库，不从面板的 e2e/ 引入。
/**
 * 等浏览器再画 n 帧（requestAnimationFrame）。用在「刚做完一个操作，要让这一拍的渲染与事件处理先走完再读」的地方，
 * 代替固定毫秒数：慢机器上帧慢，等的时间跟着变长，快机器上不白等。
 */
export function waitFrames(page: Page, n = 1) {
  return page.evaluate(
    (count) =>
      new Promise<void>((done) => {
        let left = count
        const step = () => (--left <= 0 ? done() : requestAnimationFrame(step))
        requestAnimationFrame(step)
      }),
    n,
  )
}

/**
 * 读值连续 `same` 次一样（每两次之间隔 `every` 帧）才算停稳，返回停稳后的值；`limit` 次读完还在变就抛错。
 * 用来等动画（弹簧、缓动、颜色渐变）走完再量。默认隔 4 帧（约 66 ms）读一次、连着 3 次一样。
 */
export async function stable<T>(
  page: Page,
  read: () => Promise<T>,
  {
    same = 3,
    every = 4,
    limit = 150,
    equal = (a, b) => JSON.stringify(a) === JSON.stringify(b),
  }: { same?: number; every?: number; limit?: number; equal?: (a: T, b: T) => boolean } = {},
): Promise<T> {
  let last = await read()
  let count = 0
  for (let i = 0; i < limit; i += 1) {
    await waitFrames(page, every)
    const now = await read()
    count = equal(now, last) ? count + 1 : 0
    last = now
    if (count >= same) return now
  }
  throw new Error(`读到的值 ${limit} 次后还在变：${JSON.stringify(last)}`)
}
