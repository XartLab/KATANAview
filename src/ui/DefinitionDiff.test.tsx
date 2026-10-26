// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../i18n/i18n'
import { DefinitionDiff } from './DefinitionDiff'
import { diffCounts, diffRows, foldItems } from './definition-diff-model'

const render = (props: Parameters<typeof DefinitionDiff>[0]) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <DefinitionDiff {...props} />
    </I18nProvider>,
  )
const textOf = (html: string) => html.replace(/<[^>]*>/g, '')

afterEach(async () => {
  await activateLocale('zh-CN')
})

const numbered = (count: number, changed: readonly number[] = []) =>
  Array.from({ length: count }, (_, i) => (changed.includes(i) ? `changed ${i}` : `line ${i}`)).join('\n')
const folds = (before: string, after: string) =>
  foldItems(diffRows(before, after)).flatMap((item) => (item.type === 'fold' ? [item] : []))

describe('diffRows 三种 hunk', () => {
  it('新增：只有新增行，计数 +2 −0，只带新文本的行号', () => {
    const rows = diffRows('a\nb', 'a\nb\nc\nd')
    expect(rows.map((r) => [r.kind, r.text, r.oldNo, r.newNo])).toEqual([
      ['ctx', 'a', 1, 1],
      ['ctx', 'b', 2, 2],
      ['add', 'c', undefined, 3],
      ['add', 'd', undefined, 4],
    ])
    expect(diffCounts(rows)).toEqual({ added: 2, removed: 0 })
  })

  it('删除：只有删除行，计数 +0 −1，只带旧文本的行号', () => {
    const rows = diffRows('a\nb\nc', 'a\nc')
    expect(rows.map((r) => [r.kind, r.text, r.oldNo, r.newNo])).toEqual([
      ['ctx', 'a', 1, 1],
      ['del', 'b', 2, undefined],
      ['ctx', 'c', 3, 2],
    ])
    expect(diffCounts(rows)).toEqual({ added: 0, removed: 1 })
  })

  it('修改：同一行改了是先删后增，计数 +1 −1，后面的行号错开', () => {
    const rows = diffRows('a\nold\nc', 'a\nnew\nc')
    expect(rows.map((r) => [r.kind, r.text, r.oldNo, r.newNo])).toEqual([
      ['ctx', 'a', 1, 1],
      ['del', 'old', 2, undefined],
      ['add', 'new', undefined, 2],
      ['ctx', 'c', 3, 3],
    ])
    expect(diffCounts(rows)).toEqual({ added: 1, removed: 1 })
  })

  it('一样的两份没有改动行；末尾有没有换行、回车换行都不算差异', () => {
    expect(diffCounts(diffRows('a\nb', 'a\nb'))).toEqual({ added: 0, removed: 0 })
    expect(diffCounts(diffRows('a\nb', 'a\nb\n'))).toEqual({ added: 0, removed: 0 })
    expect(diffCounts(diffRows('a\r\nb', 'a\nb'))).toEqual({ added: 0, removed: 0 })
  })

  it('一份是空的：全是新增，或全是删除', () => {
    expect(diffCounts(diffRows('', 'x\ny'))).toEqual({ added: 2, removed: 0 })
    expect(diffCounts(diffRows('x\ny', ''))).toEqual({ added: 0, removed: 2 })
  })
})

describe('折叠未变化的段', () => {
  it('两边合起来 400 行：全显示；401 行：开始折', () => {
    // 改 1 行 = 删 1 + 增 1，所以 n 行的文本差异是 n + 1 个显示行。
    expect(diffRows(numbered(399), numbered(399, [200])).length).toBe(400)
    expect(folds(numbered(399), numbered(399, [200]))).toEqual([])
    expect(diffRows(numbered(400), numbered(400, [200])).length).toBe(401)
    expect(folds(numbered(400), numbered(400, [200]))).not.toEqual([])
  })

  it('一段未变化：留上 3 行、下 3 行，中间折成「展开 N 行」', () => {
    // 第 200 行改了；前面 200 行、后面 199 行未变化。
    const rows = diffRows(numbered(400), numbered(400, [200]))
    const items = foldItems(rows)
    const shownCtx = items.filter((item) => item.type === 'row' && item.row.kind === 'ctx')
    expect(shownCtx.length).toBe(12) // 变化行前后两段，各上 3 行、下 3 行
    expect(folds(numbered(400), numbered(400, [200])).map((f) => f.count)).toEqual([200 - 6, 199 - 6])
    // 折起来的紧挨着变化行：变化行上面是 3 行上下文。
    const firstChange = items.findIndex((item) => item.type === 'row' && item.row.kind === 'del')
    expect(items.slice(firstChange - 4, firstChange).map((item) => item.type)).toEqual(['fold', 'row', 'row', 'row'])
  })

  it('段长 7 行不折，8 行折成 2 行', () => {
    // 变化行在 10 和 18：中间 11..17 是 7 行；变化行在 100 和 109：中间 101..108 是 8 行。
    const before = numbered(420)
    const after = numbered(420, [10, 18, 100, 109])
    const result = folds(before, after)
    expect(result.some((f) => f.from === 15 && f.count === 1)).toBe(false)
    // 8 行的那一段：隐藏 101+3 .. 108-3，共 2 行。
    expect(result.some((f) => f.count === 2)).toBe(true)
    expect(result.filter((f) => f.count <= 2)).toHaveLength(1)
    // 7 行的那一段 7 行全在。
    const shown = foldItems(diffRows(before, after)).flatMap((item) => (item.type === 'row' ? [item.row.text] : []))
    for (let i = 11; i <= 17; i++) expect(shown).toContain(`line ${i}`)
  })

  it('展开：对应的段全部显示，别的段仍折着', () => {
    const rows = diffRows(numbered(400), numbered(400, [200]))
    const [first] = foldItems(rows).flatMap((item) => (item.type === 'fold' ? [item] : []))
    const opened = foldItems(rows, new Set([first.from]))
    expect(opened.filter((item) => item.type === 'fold')).toHaveLength(1)
    expect(opened.filter((item) => item.type === 'row')).toHaveLength(
      foldItems(rows).filter((i) => i.type === 'row').length + first.count,
    )
  })
})

describe('DefinitionDiff 渲染', () => {
  it('JSON 对象先 stringify（缩进 2、键序原样），头部是名字和 +N −M', () => {
    const html = render({
      name: 'place_order.json',
      before: { name: 'place_order', limit: 10, side: 'buy' },
      after: { name: 'place_order', limit: 20, side: 'buy' },
    })
    expect(textOf(html)).toContain('place_order.json')
    expect(html).toContain('<span class="k-ddiff-added">+1</span>')
    expect(html).toContain('<span class="k-ddiff-removed">−1</span>')
    expect(html).toContain('aria-label="新增 1 行，删除 1 行"')
    expect(html).toContain('<td class="k-ddiff-code">  &quot;limit&quot;: 10,</td>')
    expect(html).toContain('<td class="k-ddiff-code">  &quot;limit&quot;: 20,</td>')
    expect(html.indexOf('&quot;limit&quot;: 10')).toBeLessThan(html.indexOf('&quot;limit&quot;: 20'))
  })

  it('三类行各有 class，装订线写 − 和 +，旧、新行号各一列', () => {
    const html = render({ name: 's.ks', before: 'a\nold\nc', after: 'a\nnew\nc', language: 'katana-script' })
    expect(html).toContain('<tr class="k-ddiff-row ctx">')
    expect(html).toContain(
      '<tr class="k-ddiff-row del"><td class="k-ddiff-bar"></td><td class="k-ddiff-no">2</td><td class="k-ddiff-no"></td><td class="k-ddiff-sign">−</td>',
    )
    expect(html).toContain(
      '<tr class="k-ddiff-row add"><td class="k-ddiff-bar"></td><td class="k-ddiff-no"></td><td class="k-ddiff-no">2</td><td class="k-ddiff-sign">+</td>',
    )
    expect(html).toContain('data-language="katana-script"')
  })

  it('超过 400 行时出「展开 N 行」按钮，不超过就没有', () => {
    expect(render({ name: 'x', before: numbered(400), after: numbered(400, [200]) })).toContain('展开 194 行')
    expect(render({ name: 'x', before: numbered(399), after: numbered(399, [200]) })).not.toContain('k-ddiff-expand')
  })

  it('英文界面的展开文案', async () => {
    await activateLocale('en')
    expect(textOf(render({ name: 'x', before: numbered(400), after: numbered(400, [200]) }))).toContain(
      'Expand 194 lines',
    )
  })
})
