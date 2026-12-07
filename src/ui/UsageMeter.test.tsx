// SPDX-License-Identifier: AGPL-3.0-only
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { UsageMeter, usageTone } from './UsageMeter'

describe('UsageMeter 用量条', () => {
  it('三档：有被拒的是 over，到 80% 是 near，其余 normal；上限是 0 不算 near', () => {
    expect(usageTone(0, 120)).toBe('normal')
    expect(usageTone(95, 120)).toBe('normal')
    expect(usageTone(96, 120)).toBe('near')
    expect(usageTone(3, 120, true)).toBe('over')
    expect(usageTone(5, 0)).toBe('normal')
  })

  it('role=meter 带读得出的文字；填充按比例，超过上限画满不溢出', () => {
    const html = renderToStaticMarkup(
      <UsageMeter value={30} max={120} label="claude-code 近一分钟用量" valueText="30 / 120" tone="normal" />,
    )
    expect(html).toContain('role="meter"')
    expect(html).toContain('aria-valuetext="30 / 120"')
    expect(html).toContain('aria-valuemax="120"')
    expect(html).toContain('class="k-usage-meter is-normal"')
    expect(html).toContain('width:25%')
    const over = renderToStaticMarkup(<UsageMeter value={150} max={120} label="x" valueText="150 / 120" tone="over" />)
    expect(over).toContain('width:100%')
    expect(over).toContain('aria-valuenow="120"')
    expect(over).toContain('is-over')
  })
})
