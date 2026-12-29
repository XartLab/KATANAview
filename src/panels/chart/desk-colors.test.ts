// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it, vi } from 'vite-plus/test'
import { DESK_CHART_COLORS, followPalette } from './desk-colors'

const applied = vi.hoisted(() => ({ palette: false }))
vi.mock('../../styles/appearance', () => ({ paletteApplied: () => applied.palette }))

it('选了扩展配色，交易台图表的首屏颜色跟着配色走，改过的颜色留着', () => {
  const settings = { ...DESK_CHART_COLORS, downBody: '#123456' }
  expect(followPalette(settings)).toEqual(settings)
  applied.palette = true
  expect(followPalette(settings)).toEqual({ background: '', upBody: '', downBody: '#123456' })
})
