// SPDX-License-Identifier: AGPL-3.0-only
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'

// 通用数据表（DataTable.tsx）的 .kc-dt-* 类名钩子与 DataGrid（.k-grid-*）共处同一个元素上（#3880）。
// 按需加载的样式表（例如切去别的 A 股工作区后才注入的 day-tape.css）一旦撞上这些类名，就会在 <head> 里晚于 data-grid.css 生效，
// 把表头的 display: grid 覆写成 flex、把横向滚动覆写成 hidden，导致表头与数据列错位且切回标签也不会恢复。

const STYLES_DIR = join(import.meta.dirname, '../../../styles')
const DATA_TABLE_HOOKS = [
  'kc-dt',
  'kc-dt-grid',
  'kc-dt-scroll',
  'kc-dt-inner',
  'kc-dt-head',
  'kc-dt-col',
  'kc-dt-rows',
  'kc-dt-row',
  'kc-dt-cell',
  'kc-dt-foot',
] as const

const stripComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')

function rulesOf(css: string): { selector: string; body: string }[] {
  const clean = stripComments(css)
  const out: { selector: string; body: string }[] = []
  const stack: string[] = []
  let buf = ''
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i]
    if (ch === '{') {
      stack.push(buf.trim())
      buf = ''
    } else if (ch === '}') {
      const selector = stack.pop() ?? ''
      if (selector && !selector.startsWith('@')) out.push({ selector, body: buf })
      buf = ''
    } else {
      buf += ch
    }
  }
  return out
}

describe('DataTable 样式钩子隔离（#3880）', () => {
  it('day-tape.css 不与 DataTable 的 .kc-dt* 钩子类名冲突', () => {
    const css = stripComments(readFileSync(join(STYLES_DIR, 'day-tape.css'), 'utf8'))
    for (const hook of DATA_TABLE_HOOKS) {
      expect(css, `day-tape.css 不应定义 .${hook}`).not.toMatch(new RegExp(`\\.${hook}(?![\\w-])`))
    }
  })

  it('应用样式表不覆写 DataTable 表头/行的 display 或禁掉滚动容器横向滚动', () => {
    const files = readdirSync(STYLES_DIR).filter((name) => name.endsWith('.css'))
    const violations: string[] = []
    for (const file of files) {
      const css = readFileSync(join(STYLES_DIR, file), 'utf8')
      for (const { selector, body } of rulesOf(css)) {
        const targetsHeadOrRow = /\.(?:kc-dt-head|k-grid-head|kc-dt-row|k-grid-row)(?![\w-])/.test(selector)
        if (targetsHeadOrRow && /(?:^|;)\s*display\s*:/i.test(body)) {
          violations.push(`${file}: ${selector} 覆写了 display`)
        }
        const targetsScroll = /\.(?:kc-dt-scroll|k-grid-scroll)(?![\w-])/.test(selector)
        if (targetsScroll && /(?:^|;)\s*overflow(?:-x)?\s*:\s*hidden\b/i.test(body)) {
          violations.push(`${file}: ${selector} 禁掉了横向滚动`)
        }
      }
    }
    expect(violations).toEqual([])
  })
})
