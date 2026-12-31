// SPDX-License-Identifier: AGPL-3.0-only
import { writeFileSync } from 'node:fs'
import { expect, test } from 'vite-plus/test'
import { CATALOG_ITEMS } from './catalog'
import { isBuilt } from './registry'

// 面板巡检（pnpm sweep:panels）要一份「有哪些面板」：目录要过翻译宏才读得到，所以借单测的环境写出来。
test('目录里已实装的面板都有名字', () => {
  const built = CATALOG_ITEMS.filter((item) => isBuilt(item.kind)).map((item) => ({
    kind: item.kind,
    tool: item.tool ?? null,
    name: item.name,
    markets: item.markets ?? null,
  }))
  expect(built.filter((item) => !item.name)).toEqual([])
  if (process.env.SWEEP_ITEMS) writeFileSync(process.env.SWEEP_ITEMS, JSON.stringify(built))
})
