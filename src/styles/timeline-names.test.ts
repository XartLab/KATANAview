// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { expect, it } from 'vite-plus/test'

const names = (path: string) =>
  new Set(readFileSync(new URL(path, import.meta.url), 'utf8').match(/\.kc-tl-[a-z-]+/g) ?? [])

// 两处样式都用 kc-tl- 开头、又都是全局的：撞了名，打开过运行中心之后，题材龙头的刻度会全叠到左上角。
it('运行中心的时间线与「题材龙头」不用同一个类名', () => {
  const run = names('../panels/run-center/timeline/timeline.css')
  const lanes = names('./theme-lanes.css')
  expect(run.size).toBeGreaterThan(0)
  expect([...run].filter((name) => lanes.has(name))).toEqual([])
})
