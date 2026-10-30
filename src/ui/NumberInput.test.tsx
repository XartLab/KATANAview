// SPDX-License-Identifier: AGPL-3.0-only
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { NumberInput } from './NumberInput'

describe('NumberInput 的自动档（#1453）', () => {
  it('值等于哨兵时框里写 autoText，不露出 -1；别的值照常显示数', () => {
    const auto = renderToStaticMarkup(
      <NumberInput value={-1} min={-1} autoValue={-1} autoText="自动" label="数量小数位" onValue={() => {}} />,
    )
    expect(auto).toContain('value="自动"')
    expect(auto).toContain('aria-valuetext="自动"')
    expect(auto).not.toContain('value="-1"')
    const set = renderToStaticMarkup(
      <NumberInput value={3} min={-1} autoValue={-1} autoText="自动" label="数量小数位" onValue={() => {}} />,
    )
    expect(set).toContain('value="3"')
  })
})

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

  it('disabled 时输入框是 disabled 的，外框带 dis（灰掉）；不灰时没有', () => {
    const off = renderToStaticMarkup(<NumberInput value={50} label="磁吸范围" disabled onValue={() => {}} />)
    expect(off).toMatch(/<input[^>]* disabled/)
    expect(off).toContain('k-num dis')
    const on = renderToStaticMarkup(<NumberInput value={50} label="磁吸范围" onValue={() => {}} />)
    expect(on).not.toContain('disabled')
    expect(on).not.toContain('dis')
  })

  it('invalid 时输入框带 aria-invalid（不只靠红框），合法时没有这个属性（#472 U-03）', () => {
    const bad = renderToStaticMarkup(<NumberInput value={0} label="价格" invalid onValue={() => {}} />)
    expect(bad).toContain('aria-invalid="true"')
    expect(bad).toContain('k-num err')
    const ok = renderToStaticMarkup(<NumberInput value={1} label="价格" onValue={() => {}} />)
    expect(ok).not.toContain('aria-invalid')
  })
})
