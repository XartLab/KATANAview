// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it, vi } from 'vite-plus/test'
import { resolveSettings } from '../kit/config'
import type { PanelContext } from '../kit/types'
import { specFor } from '../registry'
import { domMenu } from './dom-views'

it('独立 DOM 默认不允许点价，只有单源主动选择才能打开交易条', () => {
  const dispatch = vi.fn()
  const settings = resolveSettings(specFor('dom'), {})
  expect(settings.tradeBar).toBe(false)
  const ctx = { dispatch, settings } as unknown as PanelContext
  const blocked = domMenu(ctx, true)[0]
  const toggle = domMenu(ctx, false)[0]
  if (blocked.type !== 'item' || toggle.type !== 'item') throw new Error('缺少交易条入口')
  expect(blocked.disabled).toBe(true)
  blocked.onSelect()
  expect(dispatch).not.toHaveBeenCalled()
  toggle.onSelect()
  expect(dispatch).toHaveBeenCalledWith({ type: 'set', key: 'tradeBar', value: true })
})
