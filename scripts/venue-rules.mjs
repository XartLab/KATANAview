#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// 从官方来源抓交易所的限速，生成 packages/service/src/exchanges/<交易所>/limits.generated.ts。
//   pnpm rules:venues            重新生成
//   pnpm rules:venues --check    只比对，官方变了就列出哪几条、退出码 1
// OKX：官方文档页每个接口的「Rate Limit」。币安：模拟和实盘各自 exchangeInfo 的 rateLimits；各接口的权重取 CCXT 的表（MIT）。
// 加一家交易所：在 VENUES 里加一个返回要写出的常量的函数。
import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const EXCHANGES = join(import.meta.dirname, '../packages/service/src/exchanges')
const OKX_DOC = 'https://www.okx.com/docs-v5/en/'
const CCXT = 'https://raw.githubusercontent.com/ccxt/ccxt/master/ts/src/binance.ts'

// 用 curl：它认系统的代理环境变量
function get(url) {
  const done = spawnSync('curl', ['-sSfL', '--compressed', '--max-time', '60', url], { maxBuffer: 1 << 28 })
  if (done.status !== 0) throw new Error(`${url}: ${done.stderr.toString()}`)
  return done.stdout.toString('utf8')
}
const sorted = (rows) => Object.fromEntries(Object.entries(rows).sort(([a], [b]) => (a < b ? -1 : 1)))

function okx() {
  const lines = get(OKX_DOC)
    .replace(/<(script|style)[\s\S]*?<\/\1>/g, '')
    .replace(/<br\s*\/?>|<\/(p|h\d|li|tr|pre|div|blockquote)>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replaceAll('&amp;', '&')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  const limits = {}
  lines.forEach((line, at) => {
    const route = /^(GET|POST)\s*(\/api\/v5\/(?:account|trade|market|public|rubik)\/[^\s?]+)$/.exec(line)
    if (!route || limits[`${route[1]} ${route[2]}`]) return
    // 「Rate Limit of lead trading contracts…」是带单合约的特例，不要
    const near = lines.slice(Math.max(0, at - 9), at)
    const rate = near.map((row) => /^Rate Limit\s*:\s*(\d+)\s+\w+ per (\d+) seconds?/i.exec(row)).findLast(Boolean)
    const rule = near.map((row) => /^Rate limit rule[^:]*:\s*(.+)/i.exec(row)?.[1]).findLast(Boolean)
    if (!rate || !rule) return
    limits[`${route[1]} ${route[2]}`] = {
      limit: Number(rate[1]),
      windowMs: Number(rate[2]) * 1000,
      per: /user/i.test(rule) ? 'user' : 'ip',
      ...(/instrument/i.test(rule) ? { each: 'instrument' } : {}),
    }
  })
  return { OKX_LIMITS: sorted(limits) }
}

function binance() {
  const unit = { SECOND: 1_000, MINUTE: 60_000, DAY: 86_400_000 }
  const read = (url) =>
    JSON.parse(get(url)).rateLimits.map((row) => ({
      type: row.rateLimitType,
      windowMs: row.intervalNum * unit[row.interval],
      limit: row.limit,
    }))
  const env = (spot, perp) => ({
    spot: read(`${spot}/api/v3/exchangeInfo?symbol=BTCUSDT`),
    perp: read(`${perp}/fapi/v1/exchangeInfo`),
  })
  // CCXT 里 1 点 = 现货 5 个权重（IP 每分钟 6000）、合约 1 个权重
  const sections = {
    public: ['/api/v3/', 5],
    private: ['/api/v3/', 5],
    fapiPublic: ['/fapi/v1/', 1],
    fapiPrivate: ['/fapi/v1/', 1],
    fapiPrivateV3: ['/fapi/v3/', 1],
  }
  const weights = {}
  let section
  let method
  for (const line of get(CCXT).split('\n')) {
    const open = /^\s+'(\w+)': \{\s*(\/\/.*)?$/.exec(line)
    if (open && /^(get|post|put|delete)$/.test(open[1])) method = open[1].toUpperCase()
    else if (open) section = sections[open[1]]
    const row = /^\s+'([\w/]+)': (?:\{ 'cost': ([\d.]+)(.*)|([\d.]+),)/.exec(line)
    if (!row || !section || !method) continue
    // 不带品种、一次取满的最贵：按最贵的记
    const more = [...(row[3] ?? '').matchAll(/'noSymbol': ([\d.]+)|\[ \d+, ([\d.]+) \]/g)].map((m) =>
      Number(m[1] ?? m[2]),
    )
    const route = `${method} ${section[0]}${row[1]}`
    weights[route] = Math.round(Math.max(Number(row[2] ?? row[4]), ...more) * section[1])
  }
  return {
    BINANCE_LIMITS: {
      demo: env('https://demo-api.binance.com', 'https://demo-fapi.binance.com'),
      live: env('https://api.binance.com', 'https://fapi.binance.com'),
    },
    BINANCE_WEIGHTS: sorted(weights),
  }
}

const VENUES = { okx, binance }
const check = process.argv.includes('--check')
/** 摊平成「路径 → 数」，好逐条比。 */
const flat = (value, path = '') =>
  value !== null && typeof value === 'object'
    ? Object.entries(value).flatMap(([key, item]) => flat(item, path === '' ? key : `${path} › ${key}`))
    : [[path, value]]
let changed = false
for (const [venue, load] of Object.entries(VENUES)) {
  const file = join(EXCHANGES, venue, 'limits.generated.ts')
  const data = load()
  if (check) {
    const before = new Map(flat({ ...(await import(pathToFileURL(file).href)) }))
    const after = new Map(flat(data))
    for (const path of new Set([...before.keys(), ...after.keys()])) {
      if (before.get(path) === after.get(path)) continue
      changed = true
      console.log(`${venue} ${path}：${before.get(path) ?? '没有'} → ${after.get(path) ?? '没有'}`)
    }
    continue
  }
  const consts = Object.entries(data).map(
    ([name, value]) => `export const ${name} = ${JSON.stringify(value)} as const\n`,
  )
  const head = [
    '// SPDX-License-Identifier: AGPL-3.0-only',
    '// 由 pnpm rules:venues 从官方来源生成（来源写在 scripts/venue-rules.mjs），不要手改。',
  ]
  writeFileSync(file, [...head, ...consts].join('\n'))
}
if (!check) spawnSync('pnpm exec vp fmt packages/service/src/exchanges', { stdio: 'inherit', shell: true })
else console.log(changed ? '官方规则变了：跑 pnpm rules:venues 更新，再跑测试' : '规则文件跟官方一致')
process.exitCode = changed ? 1 : 0
