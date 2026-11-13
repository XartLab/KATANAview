// SPDX-License-Identifier: AGPL-3.0-only
import type { Page } from '@playwright/test'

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
