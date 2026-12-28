// SPDX-License-Identifier: AGPL-3.0-only
import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vite-plus/test'

interface Entry {
  text: string
  refs: string
}

function entries(): Entry[] {
  const out: Entry[] = []
  for (const path of readdirSync('src', { recursive: true, encoding: 'utf8' })) {
    if (!/(^|[\\/])locales[\\/]zh-CN\.po$/.test(path)) continue
    for (const block of readFileSync(`src/${path}`, 'utf8').split('\n\n')) {
      const id = /^msgid ((?:"[^\n]*"\n?)+)/m.exec(block)?.[1]
      if (!id) continue
      const text = [...id.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]).join('')
      if (text) out.push({ text, refs: [...block.matchAll(/^#: (.+)$/gm)].map((m) => m[1]).join(' ') })
    }
  }
  return out
}

// 给 Agent 读的校验报错与工具说明，要写全；界面文案不在此列
const FOR_AGENT =
  /analysis\/(script\/)?definition\.ts|-tools\.ts|\/tools\.ts|transform-steps|brief-request|fin-brief\/request|alice-sim|connections\/agent\//

// 依据：2026-12-20 全量 12155 条里超过 120 字的界面文案只剩这几条（格式说明、公式），再长的口径放 docs/user
const LIMIT = 120
const OVER_LIMIT_BUDGET = 6

describe('界面文案', () => {
  const all = entries()

  it('不写来源与 issue 号：照 TradingView / ATAS、#1234', () => {
    const bad = all.filter((e) =>
      /照 ?(TradingView|ATAS|TSP)|(TradingView|ATAS) 的|tick-stock-panel|#\d{3,}/.test(e.text),
    )
    expect(bad.map((e) => e.text.slice(0, 40))).toEqual([])
  })

  it(`界面文案不超过 ${LIMIT} 字，超出的只许减少`, () => {
    const long = all.filter((e) => e.text.length > LIMIT && !FOR_AGENT.test(e.refs))
    expect(long.map((e) => `${e.text.length} ${e.text.slice(0, 30)}`).slice(0, 12)).toHaveLength(
      Math.min(long.length, OVER_LIMIT_BUDGET),
    )
    expect(long.length).toBeLessThanOrEqual(OVER_LIMIT_BUDGET)
  })
})
