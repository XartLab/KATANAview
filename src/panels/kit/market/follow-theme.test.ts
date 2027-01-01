// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import { followTheme } from './follow-theme'

it('旧出厂写死的颜色按跟主题走，自己改过的照旧', () => {
  expect(followTheme({ upBody: '#dbdbdb', downBody: '#123456', bidColor: '#de8567', askColor: '#654321' })).toEqual({
    upBody: '',
    downBody: '#123456',
    bidColor: '',
    askColor: '#654321',
  })
})
