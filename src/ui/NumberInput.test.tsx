// SPDX-License-Identifier: AGPL-3.0-only
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { NumberInput } from './NumberInput'

describe('NumberInput 的结构', () => {
  it('只有一个数字框：spinbutton，带当前值、范围与「值 + 单位」，没有 −/+ 按钮和滑块', () => {
    const html = renderToStaticMarkup(
      <NumberInput value={8} min={0} max={40} unit="px" label="窗格内边距" onValue={() => {}} />,
    )
    expect(html).toContain('role="spinbutton"')
    expect(html).toContain('aria-label="窗格内边距"')
    expect(html).toContain('aria-valuenow="8"')
    expect(html).toContain('aria-valuemin="0"')
    expect(html).toContain('aria-valuemax="40"')
    expect(html).toContain('aria-valuetext="8 px"')
    expect(html).toContain('>px<')
    expect(html).not.toContain('<button')
    expect(html).not.toContain('role="slider"')
  })

  it('invalid 时输入框带 aria-invalid（不只靠红框），合法时没有这个属性（#472 U-03）', () => {
    const bad = renderToStaticMarkup(<NumberInput value={0} label="价格" invalid onValue={() => {}} />)
    expect(bad).toContain('aria-invalid="true"')
    expect(bad).toContain('k-num err')
    const ok = renderToStaticMarkup(<NumberInput value={1} label="价格" onValue={() => {}} />)
    expect(ok).not.toContain('aria-invalid')
  })
})
