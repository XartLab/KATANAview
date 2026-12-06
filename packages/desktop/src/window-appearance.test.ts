// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { parseWindowAppearance } from './window-appearance.ts'

describe('界面传给外壳的主题', () => {
  it('深浅只认 light / dark，底色只认 #rrggbb；别的一律不收', () => {
    expect(parseWindowAppearance({ scheme: 'light', background: '#e8e5dd' })).toEqual({
      scheme: 'light',
      background: '#e8e5dd',
    })
    expect(parseWindowAppearance({ scheme: 'dark', background: '#000000' })).toEqual({
      scheme: 'dark',
      background: '#000000',
    })
    for (const value of [
      null,
      'light',
      { scheme: 'system', background: '#000000' },
      { scheme: 'light', background: 'red' },
      { scheme: 'light', background: '#fff' },
      { scheme: 'light', background: 'url(x)' },
      { scheme: 'dark' },
    ])
      expect(parseWindowAppearance(value), JSON.stringify(value)).toBeNull()
  })
})
