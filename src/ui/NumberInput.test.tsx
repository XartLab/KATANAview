import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { NumberInput } from './NumberInput'

describe('NumberInput 的结构', () => {
  it('只有一个数字框（文本框，读屏器按名字找）：带单位，没有 −/+ 按钮和滑块', () => {
    const html = renderToStaticMarkup(
      <NumberInput value={8} min={0} max={40} unit="px" label="窗格内边距" onValue={() => {}} />,
    )
    expect(html).toContain('aria-label="窗格内边距"')
    expect(html).toContain('>px<')
    expect(html).not.toContain('<button')
    expect(html).not.toContain('role="slider"')
  })
})
