// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it, vi } from 'vite-plus/test'
import { BOOK_COLORS } from './book-defaults'
import { DESK_CHART_COLORS, followPalette } from './follow-palette'

const applied = vi.hoisted(() => ({ palette: false }))
vi.mock('../../../styles/appearance', () => ({ paletteApplied: () => applied.palette }))

it('选了扩展配色，出厂写死的颜色跟着配色走，改过的颜色留着', () => {
  const settings = { ...DESK_CHART_COLORS, downBody: '#123456', bidColor: BOOK_COLORS.bid, askColor: '#654321' }
  expect(followPalette(settings)).toEqual(settings)
  applied.palette = true
  expect(followPalette(settings)).toEqual({
    background: '',
    upBody: '',
    downBody: '#123456',
    bidColor: '',
    askColor: '#654321',
  })
})
