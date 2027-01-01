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
      const field = (name: string) =>
        [...(new RegExp(`^${name} ((?:"[^\\n]*"\\n?)+)`, 'm').exec(block)?.[1] ?? '').matchAll(/"((?:[^"\\]|\\.)*)"/g)]
          .map((m) => m[1])
          .join('')
      // 数屏幕上看得到的字：id 可能只是编号（study.x.input.y）。空 id 是文件头。
      const text = field('msgid') && (field('msgstr') || field('msgid'))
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

// 用户 2026-12-31：「话术乱七八糟，写了很多废话，跟正常产品完全不一样。」说明最多一句、30 字以内；存量只许变少。
// 按看得见的字数算：变量和 plural 的写法不算字。
const SHORT = 30
const OVER_SHORT_BUDGET = 1088
const visible = (text: string) =>
  text.replace(/\{\w+, plural, (?:one \{[^{}]*\} )?other \{([^{}]*)\}\}/g, '$1').replace(/\{\w+\}|<\/?\d+\/?>|\\n/g, '')

describe('界面文案', () => {
  const all = entries()

  it('不写来源、内部号与排期：照 TradingView / ATAS、#1234、决策记录 0006、下一张票', () => {
    // packages/execution 走单独审查，那里剩的一条另改
    const bad = all.filter(
      (e) =>
        /照 ?(TradingView|ATAS|TSP)|(TradingView|ATAS) 的|tick-stock-panel|#\d{3,}|决策记录 ?\d|下一张票|待核对）/.test(
          e.text,
        ) && !e.refs.startsWith('packages/execution/'),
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

  it(`说明不超过 ${SHORT} 字，超出的只许减少`, () => {
    const long = all.filter((e) => visible(e.text).length > SHORT && !FOR_AGENT.test(e.refs))
    expect(
      long.length,
      `超过 ${SHORT} 字的文案有 ${long.length} 条，上限 ${OVER_SHORT_BUDGET}：新文案写短，只留用户据此会改变操作的那一句；减少了就把上限调低`,
    ).toBeLessThanOrEqual(OVER_SHORT_BUDGET)
  })
})
