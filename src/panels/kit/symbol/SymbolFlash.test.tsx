// SPDX-License-Identifier: AGPL-3.0-only
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { SymbolFlash } from './SymbolFlash'

describe('联动换品种的闪烁（SymbolFlash）', () => {
  it('没换过品种（0 次）不画；换过就画，带上组字母给颜色用', () => {
    expect(renderToStaticMarkup(<SymbolFlash count={0} group="A" />)).toBe('')
    const html = renderToStaticMarkup(<SymbolFlash count={1} group="B" />)
    expect(html).toContain('kc-symbol-flash')
    expect(html).toContain('data-group="B"')
  })
})
