// SPDX-License-Identifier: AGPL-3.0-only
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vite-plus/test'

// 今日盈亏单一出口守卫（#3755）：全产品只在 packages/ledger/src/portfolio/daily-pnl.ts 里算今日盈亏。
// 除显式登记的白名单外，任何产品文件不得读取 day_roll 日初快照，也不得拿权益做减法。

const REPO = fileURLToPath(new URL('../', import.meta.url))
const CANONICAL = 'packages/ledger/src/portfolio/daily-pnl.ts'
const ROOTS = ['src', 'packages/ledger/src', 'packages/execution/src', 'packages/service/src']

/** 允许写（或声明类型）day_roll 快照的文件；读取 / 比较 day_roll 快照仍只许 CANONICAL。 */
const DAY_ROLL_WRITE_ALLOWLIST = new Set<string>([
  CANONICAL,
  'packages/ledger/src/types.ts',
  'packages/execution/src/gateway.ts',
  'packages/execution/src/venue-reports.ts',
])

/** 经审阅的非今日盈亏权益减法白名单（净值曲线 TWR、回撤、市值、现货可用、回测总收益）。 */
const EQUITY_SUBTRACTION_ALLOWLIST = new Set<string>([
  // 回测里每条走法、每一版代码的盈亏曲线：权益减起始资金，跟今日盈亏无关。
  'src/panels/chart/indicators/path-fan.ts',
  'src/panels/kit/version-curves.ts',
  CANONICAL,
  // 脚本历史版本的回测曲线（权益减本金），不是账户的今日盈亏。
  'src/panels/editor/version-curves.ts',
  'packages/ledger/src/portfolio/performance.ts',
  'packages/ledger/src/journal-stats.ts',
  'packages/execution/src/gateway.ts',
  'packages/execution/src/venue-exits.ts',
  'src/panels/backtest/BacktestBody.tsx',
  'src/panels/backtest/export-model.ts',
  'src/panels/backtest/launch-record.ts',
  'src/panels/backtest/proof-model.ts',
  'src/panels/ledger-tables/account-strip.ts',
  'src/panels/run-center/strategy/returns-curve.ts',
])

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    return entry.isDirectory() ? walk(path) : [path]
  })
}

const stripComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')

const stripStrings = (text: string) => text.replace(/'([^'\\]|\\.)*'/g, "''").replace(/"([^"\\]|\\.)*"/g, '""')

const DAY_ROLL_ANY = /['"]day_roll['"]/
const DAY_ROLL_READ =
  /(?:===|!==|==|!=)\s*['"]day_roll['"]|['"]day_roll['"]\s*(?:===|!==|==|!=)|\.includes\(\s*['"]day_roll['"]\s*\)/

const EQUITY_SUBTRACTION_PATTERNS: readonly RegExp[] = [
  /\b\w*equity\w*\b[^\n;]*\.(?:minus|sub)\s*\(/i,
  /\.(?:minus|sub)\s*\([^)\n]*\b\w*equity\w*\b/i,
  /\b\w*equity\w*\b\s*(?:\)\s*)?-\s*(?![=>])/i,
  /(?<![-<])\s-\s*(?:Number\s*\(\s*|parseFloat\s*\(\s*)?[a-zA-Z0-9_$.]*equity\w*\b/i,
]

const FORBIDDEN_DECLARATIONS: readonly { label: string; pattern: RegExp }[] = [
  { label: '重复定义 dailyPnl 函数', pattern: /\bfunction\s+dailyPnl\b|\b(?:export\s+)?const\s+dailyPnl\s*=/ },
  {
    label: '重复定义 computeDailyPnl 函数',
    pattern: /\bfunction\s+computeDailyPnl\b|\b(?:export\s+)?const\s+computeDailyPnl\s*=/,
  },
]

export function findSecondDailyPnl(file: string, text: string): string[] {
  if (file === CANONICAL) return []
  const bare = stripComments(text)
  const code = stripStrings(bare)
  const hits: string[] = []
  for (const { label, pattern } of FORBIDDEN_DECLARATIONS) {
    if (pattern.test(code)) hits.push(`${file}: ${label}`)
  }
  if (DAY_ROLL_READ.test(bare)) {
    hits.push(`${file}: 越权读取 day_roll 日初快照`)
  } else if (!DAY_ROLL_WRITE_ALLOWLIST.has(file) && DAY_ROLL_ANY.test(bare)) {
    hits.push(`${file}: 未登记文件引用 day_roll 快照`)
  }
  if (!EQUITY_SUBTRACTION_ALLOWLIST.has(file) && EQUITY_SUBTRACTION_PATTERNS.some((pattern) => pattern.test(code))) {
    hits.push(`${file}: 未登记文件用权益做减法`)
  }
  return hits
}

const productFiles = ROOTS.flatMap((root) => walk(join(REPO, root)))
  .filter((path) => /\.tsx?$/.test(path) && !/\.(test|spec)\.tsx?$/.test(path))
  .map((path) => ({ file: relative(REPO, path).replaceAll('\\', '/'), text: readFileSync(path, 'utf8') }))

describe('今日盈亏全产品只有一处计算（#3755）', () => {
  it('唯一算法文件存在且导出 computeDailyPnl', () => {
    const canonical = productFiles.find((item) => item.file === CANONICAL)
    expect(canonical).toBeDefined()
    expect(canonical!.text).toMatch(/export\s+function\s+computeDailyPnl\b/)
  })

  it('旧算法 dailyPnl 已从 packages/execution/src/risk/metrics.ts 删除', () => {
    const metrics = productFiles.find((item) => item.file === 'packages/execution/src/risk/metrics.ts')
    expect(metrics).toBeDefined()
    expect(stripComments(metrics!.text)).not.toMatch(/\bfunction\s+dailyPnl\b/)
  })

  it('除白名单外，产品代码里不存在第二套今日盈亏算法、越权读取 day_roll 或权益减法', () => {
    const violations = productFiles.flatMap(({ file, text }) => findSecondDailyPnl(file, text))
    expect(violations).toEqual([])
  })

  it('扫描本身能抓出各种改名后的第二套今日盈亏算法（正面证明）', () => {
    expect(findSecondDailyPnl('src/foo.ts', 'export function dailyPnl() { return 0 }')).toEqual([
      'src/foo.ts: 重复定义 dailyPnl 函数',
    ])
    expect(findSecondDailyPnl('packages/execution/src/bar.ts', 'const computeDailyPnl = () => 0')).toEqual([
      'packages/execution/src/bar.ts: 重复定义 computeDailyPnl 函数',
    ])
    expect(
      findSecondDailyPnl('src/shell/agents/handover-model.ts', 'const d = dec(a.equity).minus(dec(b.equity))'),
    ).toEqual(['src/shell/agents/handover-model.ts: 未登记文件用权益做减法'])
    expect(
      findSecondDailyPnl('src/panels/today/TodayBody.tsx', 'const pnl = Number(equity) - Number(dayStart)'),
    ).toEqual(['src/panels/today/TodayBody.tsx: 未登记文件用权益做减法'])
    expect(findSecondDailyPnl('src/panels/today/TodayBody.tsx', 'const pnl = current - prev.equity')).toEqual([
      'src/panels/today/TodayBody.tsx: 未登记文件用权益做减法',
    ])
    expect(
      findSecondDailyPnl('src/panels/today/TodayBody.tsx', "const base = snaps.find((s) => s.reason === 'day_roll')"),
    ).toEqual(['src/panels/today/TodayBody.tsx: 越权读取 day_roll 日初快照'])
    expect(
      findSecondDailyPnl(
        'packages/execution/src/gateway.ts',
        "const base = snaps.find((s) => s.reason === 'day_roll')",
      ),
    ).toEqual(['packages/execution/src/gateway.ts: 越权读取 day_roll 日初快照'])
    expect(
      findSecondDailyPnl(CANONICAL, 'export function computeDailyPnl() { return dec(a.equity).minus(dec(b.equity)) }'),
    ).toEqual([])
  })
})
