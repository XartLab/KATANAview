// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vite-plus/test'

// 看板一格的叠放（第 98 轮审查：全部数据集取不到时 05、06 两格的「未接到数据」铭牌被表头挡住）。
// 铭牌（.kc-board-idle，z-index 1）盖在格子正文上；正文里的表格表头是 sticky、z-index 2（KatanaUI 的 DataGrid）。
// 正文不自成一层时，表头跟铭牌在同一个叠放上下文里比 z-index，表头赢。正文自成一层（isolation: isolate），
// 里面的 z-index 怎么写都只在正文里比，铭牌永远在上面。

const rules = (file: string) =>
  [
    ...readFileSync(file, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .matchAll(/([^{}]+)\{([^{}]*)\}/g),
  ].map(([, selector, body]) => ({ selector: selector!.trim().replace(/\s+/g, ' '), body: body! }))

describe('看板一格的叠放', () => {
  it('格子正文自成一层：里面的 sticky 表头盖不过整格的铭牌', () => {
    const body = rules('src/styles/board.css').filter((rule) => rule.selector === '.kc-board-tile-body')
    expect(body.some((rule) => /(^|[;\s])isolation:\s*isolate/.test(rule.body))).toBe(true)
  })
})

// 分析工具的根（.kc-an-view）与组件根之间隔着 A2UI 的宿主元素（a2ui-react-*，display: contents，A2UI 0.15 起，#2470）。
// 写成「.kc-an-view > 组件根」的选择器选不中任何东西（第 98 轮：报头那排数的「不换行」因此落空，窄格子里折成几行、被裁），
// 要写成「.kc-an-view > * > 组件根」。
describe('分析工具根下的选择器隔着宿主元素', () => {
  it('没有「.kc-an-view > 组件根」这种选不中的写法', () => {
    const files = ['src/styles/board.css', 'src/styles/analysis.css', 'src/styles/board-rotation.css']
    const offenders = files.flatMap((file) =>
      rules(file)
        .flatMap((rule) => rule.selector.split(','))
        .filter((selector) => /\.kc-an-view\s*>\s*(?!\*)[.\w]/.test(selector))
        .map((selector) => `${file}: ${selector.trim()}`),
    )
    expect(offenders).toEqual([])
  })
})
