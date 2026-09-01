import { describe, expect, it } from 'vitest'
import { formatVbtSourceLabel, VBT_FIXTURE_LABEL } from './vbt-client'

describe('VBT panel provenance labels', () => {
  it('identifies locally generated fallback data as synthetic fixture', () => {
    expect(formatVbtSourceLabel('fixture')).toBe(VBT_FIXTURE_LABEL)
    expect(formatVbtSourceLabel('fixture')).toContain('FIXTURE')
    expect(formatVbtSourceLabel('fixture')).not.toContain('LIVE')
  })

  it('keeps live engine provenance explicit when the service supplies it', () => {
    expect(formatVbtSourceLabel('vbt', 'binance')).toBe('引擎 vbt.pro · 币安')
    expect(formatVbtSourceLabel('vbt', 'synthetic')).toBe('引擎 vbt.pro · 合成')
  })
})
