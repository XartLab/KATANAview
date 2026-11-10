// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vite-plus/test'
import { changedPrefs, PREF_FIELDS, readPrefs, restorePrefs } from './pref-fields'
import type { PanelHost, Prefs } from './host'
import { KEEP_VISIBLE, clampOffset } from './settings-drag'
import type { FieldSpec } from './types'

// 设置窗的两个小零件（#1745）：拖标题栏的夹取、全局设置的读与还原。

describe('clampOffset：拖窗夹在屏内', () => {
  const start = { left: 290, top: 50, width: 920 }
  const view = { width: 1500, height: 800 }
  const base = { x: 0, y: 0 }

  it('范围内原样跟着走', () => {
    expect(clampOffset({ x: 60, y: 40 }, base, start, view)).toEqual({ x: 60, y: 40 })
  })

  it('往左拖到头，窗右边缘留 KEEP_VISIBLE；往右拖到头，窗左边缘留 KEEP_VISIBLE', () => {
    expect(clampOffset({ x: -5000, y: 0 }, base, start, view).x).toBe(KEEP_VISIBLE - start.width - start.left)
    expect(clampOffset({ x: 5000, y: 0 }, base, start, view).x).toBe(view.width - KEEP_VISIBLE - start.left)
  })

  it('标题栏不出上沿，往下最多留 KEEP_VISIBLE', () => {
    expect(clampOffset({ x: 0, y: -5000 }, base, start, view).y).toBe(-start.top)
    expect(clampOffset({ x: 0, y: 5000 }, base, start, view).y).toBe(view.height - KEEP_VISIBLE - start.top)
  })

  it('已经有偏移时按增量算', () => {
    expect(clampOffset({ x: 130, y: 90 }, { x: 100, y: 50 }, { ...start, left: 390, top: 100 }, view)).toEqual({
      x: 130,
      y: 90,
    })
  })
})

describe('pref-fields：全局设置读与还原', () => {
  const prefs = { oneTap: false, alertPrefs: { onlyActive: true, autoHide: true } } as unknown as Prefs
  const fields = [
    { key: 'a', pref: 'alertOnlyActive' },
    { key: 'b', pref: 'oneTap' },
    { key: 'c' },
  ] as unknown as FieldSpec[]

  it('只读设置项里登记了 pref 的那几项', () => {
    expect(readPrefs(fields, prefs)).toEqual({ alertOnlyActive: true, oneTap: false })
    expect(Object.keys(PREF_FIELDS).sort()).toEqual(['alertAutoHide', 'alertOnlyActive', 'oneTap'])
  })

  it('改了几项数几项；还原只写改过的', () => {
    const before = { alertOnlyActive: true, oneTap: false }
    const now = { alertOnlyActive: false, oneTap: false }
    expect(changedPrefs(before, now)).toBe(1)
    const host = { setOneTap: vi.fn(), setAlertPrefs: vi.fn() } as unknown as PanelHost
    expect(restorePrefs(host, before, now)).toBe(1)
    expect(host.setAlertPrefs).toHaveBeenCalledWith({ onlyActive: true })
    expect(host.setOneTap).not.toHaveBeenCalled()
  })
})
