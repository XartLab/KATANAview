// SPDX-License-Identifier: AGPL-3.0-only
// pnpm verify map [--unverified] [--json]：功能地图与对齐表对一遍，回答「对齐表里写『有』的功能，真的能用吗」——
//   功能地图（.claude/skills/verify-katanaview/features/*.md）每条的文首 frontmatter：id、entry（入口）、journey（e2e/journeys/ 下对应的旅程文件，没有写 none）、
//   parity（挂着对齐表的哪几行，写成 文件名:行号，如 fupanba:Z07）。
//   对齐表（docs/parity/*.md）状态是「有」的行，挂在「有可跑旅程」的功能上的算已验证，其余标「未验证」。
// 「可跑」= 旅程文件在仓库里存在。只读，目标 10 秒内；挂的行号在对齐表里找不到、旅程文件不存在，退出码 1。
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fmtSeconds, mark, parseArgs, ROOT } from './common.mjs'

const FEATURES = join(ROOT, '.claude', 'skills', 'verify-katanaview', 'features')
const PARITY = join(ROOT, 'docs', 'parity')
const STATUS = ['有', '部分', '没有', '等后端', '不做']

/** 文首 frontmatter（--- 包起来的 key: value，值可以是 [a, b] 的行内数组）。没有就返回 null。 */
export function parseFrontmatter(text) {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(text)
  if (!match) return null
  const out = {}
  for (const line of match[1].split('\n')) {
    const pair = /^([\w-]+):\s*(.*)$/.exec(line)
    if (!pair) continue
    const value = pair[2].trim()
    out[pair[1]] = value.startsWith('[')
      ? value
          .slice(1, value.lastIndexOf(']'))
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean)
      : value
  }
  return out
}

/** 对齐表里的功能行：[{ key: 'fupanba:Z07', status: '有', name }]；格式同 scripts/parity/verify.py（7 列，状态在第 4 列，「统计」一节不算）。 */
export function parseParityRows(file, text) {
  const rows = []
  let section = ''
  for (const line of text.split('\n')) {
    const heading = /^#{2,3} (.*)/.exec(line)
    if (heading) section = heading[1].trim()
    if (section === '统计' || !line.startsWith('| ')) continue
    const cols = line
      .trim()
      .split(/(?<!\\)\|/)
      .slice(1, -1)
      .map((col) => col.trim())
    if (cols.length === 7 && STATUS.includes(cols[3]))
      rows.push({ key: `${file}:${cols[0]}`, status: cols[3], name: cols[1] })
  }
  return rows
}

export function loadFeatures() {
  return readdirSync(FEATURES)
    .filter((name) => name.endsWith('.md') && name !== 'README.md')
    .sort()
    .map((name) => {
      const meta = parseFrontmatter(readFileSync(join(FEATURES, name), 'utf8'))
      return { file: name, meta }
    })
}

export function loadParity() {
  return readdirSync(PARITY)
    .filter((name) => name.endsWith('.md') && name !== 'README.md')
    .sort()
    .flatMap((name) => parseParityRows(name.replace(/\.md$/, ''), readFileSync(join(PARITY, name), 'utf8')))
}

/** 纯函数：算出报告。journeyExists 可注入（单测用）。 */
export function buildReport({ features, rows, journeyExists = (path) => existsSync(join(ROOT, path)) }) {
  const problems = []
  const byKey = new Map(rows.map((row) => [row.key, row]))
  const verified = new Map()
  const listed = features.map(({ file, meta }) => {
    if (!meta?.id) {
      problems.push(`${file}：文首没有 frontmatter（id、entry、journey、parity）`)
      return { file, id: file, journey: 'none', runnable: false, parity: [] }
    }
    const journey = meta.journey ?? 'none'
    const runnable = journey !== 'none' && journeyExists(journey)
    if (journey !== 'none' && !runnable) problems.push(`${meta.id}：journey ${journey} 不存在`)
    const parity = meta.parity ?? []
    for (const key of parity) {
      const row = byKey.get(key)
      if (!row) problems.push(`${meta.id}：parity ${key} 在对齐表里找不到`)
      else if (row.status !== '有')
        problems.push(`${meta.id}：parity ${key} 的状态是「${row.status}」，只有「有」的行才挂`)
      else if (runnable) verified.set(key, meta.id)
    }
    return { file, id: meta.id, entry: meta.entry, journey, runnable, parity }
  })
  const yes = rows.filter((row) => row.status === '有')
  const perFile = {}
  for (const row of yes) {
    const file = row.key.split(':')[0]
    perFile[file] ??= { yes: 0, verified: 0 }
    perFile[file].yes += 1
    if (verified.has(row.key)) perFile[file].verified += 1
  }
  return {
    features: listed,
    withJourney: listed.filter((f) => f.runnable).length,
    yes: yes.length,
    verified: [...verified.keys()],
    unverified: yes.filter((row) => !verified.has(row.key)).map((row) => row.key),
    perFile,
    problems,
  }
}

export async function map(argv) {
  const { flags } = parseArgs(argv)
  const started = Date.now()
  const report = buildReport({ features: loadFeatures(), rows: loadParity() })
  if (flags.json) {
    console.log(JSON.stringify(report, null, 2))
    return report.problems.length === 0 ? 0 : 1
  }
  console.log(`功能地图：${report.features.length} 条，有可跑旅程 ${report.withJourney} 条`)
  for (const f of report.features) {
    console.log(
      `  ${f.runnable ? mark.ok : mark.warn} ${f.id.padEnd(18)} 旅程 ${f.journey.padEnd(44)} 挂对齐表 ${f.parity.length} 行`,
    )
  }
  console.log('\n对齐表状态是「有」的行：')
  for (const [file, { yes, verified }] of Object.entries(report.perFile)) {
    console.log(
      `  ${file.padEnd(12)} 共 ${String(yes).padStart(3)} 行，有旅程 ${String(verified).padStart(3)}，未验证 ${String(yes - verified).padStart(3)}`,
    )
  }
  console.log(
    `  合计         共 ${String(report.yes).padStart(3)} 行，有旅程 ${String(report.verified.length).padStart(3)}（${report.verified.join('、') || '无'}），未验证 ${report.unverified.length}`,
  )
  if (flags.unverified) console.log(`\n未验证的行：\n${report.unverified.join('\n')}`)
  else console.log('\n--unverified 列出未验证的行。')
  for (const problem of report.problems) console.log(`${mark.fail} ${problem}`)
  console.log(`\nmap：${report.problems.length} 个问题，用时 ${fmtSeconds(Date.now() - started)}`)
  return report.problems.length === 0 ? 0 : 1
}
