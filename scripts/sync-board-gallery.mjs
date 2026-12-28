// SPDX-License-Identifier: AGPL-3.0-only
// 库的 gallery 不在发布包里。按应用锁定的 git 对象同步，不能从另一个工作树里拿未提交的用例。
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { readCurrent } from './bump-katanaui.mjs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const checkout = process.argv[2]
if (!checkout) throw new Error('用法：node scripts/sync-board-gallery.mjs <KatanaUI git checkout>')
const { commit: sha } = readCurrent({
  pkg: readFileSync(join(root, 'package.json'), 'utf8'),
  lock: readFileSync(join(root, 'pnpm-lock.yaml'), 'utf8'),
})
if (!sha) throw new Error('请先核对 @katana-ui/react 对应的 KatanaUI 提交')
const target = join(root, 'design/account-board/gallery')
const examples = [
  'patterns/order-to-confirmation.tsx',
  'patterns/position-monitoring.tsx',
  'patterns/types.ts',
  'patterns/trading-sim.ts',
  'usage/OrderTicketUsage.tsx',
  'usage/OrdersTableUsage.tsx',
  'usage/PositionsTableUsage.tsx',
  'usage/AccountEquityUsage.tsx',
  'usage/TickerTapeUsage.tsx',
  'usage/SystemMonitorUsage.tsx',
  'usage/StrategyReportUsage.tsx',
  'usage/TraceWaterfallUsage.tsx',
]
const files = examples.map((path) => {
  const input = execFileSync('git', ['-C', checkout, 'show', sha + ':packages/react/gallery/' + path], {
    encoding: 'utf8',
  })
  const code = input
    .replaceAll("from '../../src/blocks'", "from '@katana-ui/react/blocks'")
    .replaceAll("from '../../src/quotes'", "from '@katana-ui/react/quotes'")
    .replaceAll("from '../../src/index'", "from '@katana-ui/react'")
  // 白板盘口和原例共用同一份输入。只补导出，不改原件树或交易逻辑。
  if (path === 'patterns/order-to-confirmation.tsx') {
    return [path, code + '\nexport { MARKET, BOOK_BIDS, BOOK_ASKS, BOOK_LABELS, TICKET_LABELS }\n']
  }
  // 只挂载有数据的画板，直接使用原例的输入、格式化和交互文案。
  if (path === 'usage/SystemMonitorUsage.tsx') {
    return [
      path,
      code + '\nexport { MON_LINKS, MON_STRATEGIES, MON_EVENTS, MON_KINDS, MON_NOW, MON_LABELS, MON_METRICS }\n',
    ]
  }
  if (path === 'usage/StrategyReportUsage.tsx') {
    return [path, code + '\nexport { CAPITAL, benchmark, PROPERTIES, FORMAT, LABELS }\n']
  }
  return [path, code]
})
for (const [path, code] of files) {
  const dest = join(target, path)
  mkdirSync(dirname(dest), { recursive: true })
  writeFileSync(dest, code)
}
writeFileSync(join(target, 'revision.json'), JSON.stringify({ commit: sha }, null, 2) + '\n')
