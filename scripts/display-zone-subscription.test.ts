// SPDX-License-Identifier: AGPL-3.0-only
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vite-plus/test'

// 显示时区变了，已经开着的面板里的时间文字要跟着重画（决策记录 0023）：时间格式化函数只读 displayZone() 的当前值，
// 不会触发渲染，组件得自己用 useDisplayZone() 订阅。单测里挂不了组件，这里按源码结构查：
// 直接调 time/format 的 React 组件文件必须引入 useDisplayZone；经视图函数间接写时间的组件列在 INDIRECT 里。

const SRC = fileURLToPath(new URL('../src/', import.meta.url))

// 不自己订阅的文件和理由。
const EXEMPT: Record<string, string> = {
  'panels/ledger-tables/trades-columns.tsx': '列定义，只被 DataTable 渲染，DataTable 订阅',
  'panels/ledger-tables/orders-columns.tsx': '列定义，只被 DataTable 渲染，DataTable 订阅',
  'panels/ledger-tables/NavBenchmark.tsx':
    '时区是 prop，两个调用方都订阅了（日志的净值页 AccountNav 用 useDisplayZone，回放概览 OverviewPage 用 useReplayZone，它内部订阅 useDisplayZone），显示时区一变就传新的 zone 进来重渲染',
  'shell/AlertToasts.tsx': '提示条的文字在告警触发那一刻定下，之后不改',
  'analysis/adapters/ReminderListView.tsx': '时区由 reminder-catalog 订阅后经 zone 传入',
  'panels/bid-ask-tape/BidAskBody.tsx': '只在导出时取文件名里的时刻',
  'panels/chart/LiveChart.tsx': '只在导出时取文件名里的时刻',
  'panels/chart/news/NewsRail.tsx': '时区经 useChartZone 取，它内部订阅 useDisplayZone',
  'panels/news/NewsCopyTool.tsx': '只在点导出时取文件名里的时刻',
}

// 自己不 import time/format，但经视图函数把时间写进界面的组件。
const INDIRECT = [
  'panels/alerts/AlertsBody.tsx',
  'panels/loss-limits/LossLimitsBody.tsx',
  'panels/loss-limits/AccountSection.tsx',
  'panels/kit/table/DataTable.tsx',
]

const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    return entry.isDirectory() ? walk(path) : [path]
  })

const files = walk(SRC)
  .filter((path) => path.endsWith('.tsx') && !path.endsWith('.test.tsx'))
  .map((path) => ({ name: relative(SRC, path).replaceAll('\\', '/'), text: readFileSync(path, 'utf8') }))

const subscribes = (text: string) => /\buseDisplayZone\(/.test(text)

describe('写时间的组件订阅显示时区', () => {
  it('直接调时间格式化函数的组件文件都订阅了', () => {
    const missing = files
      .filter(({ name, text }) => /from '(?:\.\.?\/)+time\/format'/.test(text) && !(name in EXEMPT))
      .filter(({ text }) => !subscribes(text))
      .map(({ name }) => name)
    expect(missing).toEqual([])
  })

  it('经视图函数间接写时间的组件也订阅了', () => {
    const missing = INDIRECT.filter((name) => !subscribes(files.find((file) => file.name === name)?.text ?? ''))
    expect(missing).toEqual([])
  })
})
