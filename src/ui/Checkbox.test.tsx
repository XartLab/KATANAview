import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Checkbox } from './Checkbox'

describe('Checkbox 的名称', () => {
  it.each([false, true])('独立设置勾选在 disabled=%s 时也把名称给实际 checkbox', (disabled) => {
    const html = renderToStaticMarkup(<Checkbox label="显示强度条" checked disabled={disabled} onChange={() => {}} />)
    const control = html.match(/<[^>]+role="checkbox"[^>]*>/)?.[0]
    expect(control).toContain('aria-label="显示强度条"')
    expect(control).toContain('aria-checked="true"')
  })

  it('保留行内文字与点击标签的关联', () => {
    const html = renderToStaticMarkup(<Checkbox label="市场" checked={false} onChange={() => {}}>市场</Checkbox>)
    expect(html).toContain('aria-label="市场"')
    const inputId = html.match(/<input[^>]+id="([^"]+)"/)?.[1]
    expect(inputId).toBeTruthy()
    expect(html).toContain(`<label for="${inputId}">市场</label>`)
  })
})
