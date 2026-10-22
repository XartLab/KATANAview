// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  decodeWindowState,
  MAX_SAVED_WINDOWS,
  restoreBounds,
  serializeWindowState,
  windowUrl,
  workspaceIdFromUrl,
  type DisplayInfo,
  type SavedWindow,
} from './window-state.ts'

// 主屏 1920×1080（任务栏占下面 40），副屏在它右边 2560×1440（没有任务栏）。
const primary: DisplayInfo = {
  id: 1,
  bounds: { x: 0, y: 0, width: 1920, height: 1080 },
  workArea: { x: 0, y: 0, width: 1920, height: 1040 },
}
const secondary: DisplayInfo = {
  id: 2,
  bounds: { x: 1920, y: 0, width: 2560, height: 1440 },
  workArea: { x: 1920, y: 0, width: 2560, height: 1440 },
}

const onSecondary: SavedWindow = {
  workspaceId: 'ws-b',
  bounds: { x: 2120, y: 100, width: 1600, height: 1000 },
  display: secondary,
  maximized: false,
}

describe('窗口记录的读出与校验', () => {
  it('往返不变', () => {
    const state = { version: 1 as const, windows: [onSecondary, { ...onSecondary, workspaceId: null, display: null }] }
    expect(decodeWindowState(serializeWindowState(state))).toEqual(state)
  })

  it('读不出来、版本不对是 null；认不出的窗口记录丢掉，别的留着', () => {
    expect(decodeWindowState('not json')).toBeNull()
    expect(decodeWindowState('[]')).toBeNull()
    expect(decodeWindowState(JSON.stringify({ version: 2, windows: [] }))).toBeNull()
    const raw = JSON.stringify({
      version: 1,
      windows: [
        null,
        'x',
        { bounds: { x: 0, y: 0, width: 0, height: 100 } },
        { bounds: { x: 0, y: 0, width: 'a', height: 100 } },
        { bounds: { x: 1e9, y: 0, width: 100, height: 100 } },
        { bounds: { x: 10, y: 20, width: 800, height: 600 }, workspaceId: '../x', display: { id: 'a' } },
        { bounds: { x: 10.4, y: 20.6, width: 800.2, height: 600 }, workspaceId: 'ws-1', maximized: true },
      ],
    })
    expect(decodeWindowState(raw)?.windows).toEqual([
      { workspaceId: null, bounds: { x: 10, y: 20, width: 800, height: 600 }, display: null, maximized: false },
      { workspaceId: 'ws-1', bounds: { x: 10, y: 21, width: 800, height: 600 }, display: null, maximized: true },
    ])
  })

  it('最多恢复 16 个窗口', () => {
    const windows = Array.from({ length: 40 }, () => onSecondary)
    expect(decodeWindowState(JSON.stringify({ version: 1, windows }))?.windows).toHaveLength(MAX_SAVED_WINDOWS)
  })
})

describe('窗口的网址与工作区', () => {
  it('从哈希取工作区 id，形状不对是 null', () => {
    expect(workspaceIdFromUrl('katana://app/index.html#/w/ws-abc_1')).toBe('ws-abc_1')
    expect(workspaceIdFromUrl('http://127.0.0.1:5173/#/w/tab-1')).toBe('tab-1')
    expect(workspaceIdFromUrl('katana://app/index.html#/w/a/b')).toBe('a')
    for (const url of [
      'katana://app/index.html',
      'katana://app/index.html#/',
      'katana://app/#/w/',
      'x',
      'katana://app/#/w/a%20b',
    ])
      expect(workspaceIdFromUrl(url), url).toBeNull()
  })

  it('恢复的网址：起始网址加工作区哈希；没记工作区就是起始网址', () => {
    expect(windowUrl('katana://app/index.html', 'ws-1')).toBe('katana://app/index.html#/w/ws-1')
    expect(windowUrl('http://127.0.0.1:5173/', 'tab-1')).toBe('http://127.0.0.1:5173/#/w/tab-1')
    expect(windowUrl('katana://app/index.html', null)).toBe('katana://app/index.html')
  })
})

describe('按记录与现在的屏幕算窗口放哪', () => {
  it('记录里的屏幕还在：位置、大小原样', () => {
    expect(restoreBounds(onSecondary, [primary, secondary], primary)).toEqual({
      bounds: onSecondary.bounds,
      movedToPrimary: false,
    })
  })

  it('副屏拔掉了：落到主屏，偏移照旧，大小限制在主屏工作区内，整个在主屏上', () => {
    const restored = restoreBounds(onSecondary, [primary], primary)
    expect(restored.movedToPrimary).toBe(true)
    // 偏移（200, 100）搬到主屏的工作区上；1600×1000 在 1920×1040 里放得下，但 y 要让出任务栏：100 + 1000 > 1040，上移到 40。
    expect(restored.bounds).toEqual({ x: 200, y: 40, width: 1600, height: 1000 })
  })

  it('副屏比主屏大：窗口比主屏工作区还大，缩到主屏工作区那么大，落在左上角', () => {
    const big: SavedWindow = { ...onSecondary, bounds: { x: 1920, y: 0, width: 2400, height: 1300 } }
    expect(restoreBounds(big, [primary], primary).bounds).toEqual({ x: 0, y: 0, width: 1920, height: 1040 })
  })

  it('窗口在副屏的右下角：落到主屏后整个在主屏里', () => {
    const corner: SavedWindow = { ...onSecondary, bounds: { x: 3500, y: 700, width: 960, height: 700 } }
    const { bounds } = restoreBounds(corner, [primary], primary)
    expect(bounds).toEqual({ x: 960, y: 340, width: 960, height: 700 })
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(1920)
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(1040)
  })

  it('原来就在主屏：任务栏变高了也不压到任务栏', () => {
    const onPrimary: SavedWindow = {
      workspaceId: 'ws-a',
      bounds: { x: 100, y: 100, width: 1400, height: 940 },
      display: primary,
      maximized: false,
    }
    const taller = { ...primary, workArea: { x: 0, y: 0, width: 1920, height: 960 } }
    expect(restoreBounds(onPrimary, [taller, secondary], taller).bounds).toEqual({
      x: 100,
      y: 20,
      width: 1400,
      height: 940,
    })
  })

  it('副屏还在但换了位置（排到主屏左边）：跟着屏幕走，相对屏幕的位置不变', () => {
    const moved: DisplayInfo = {
      id: 2,
      bounds: { x: -2560, y: 0, width: 2560, height: 1440 },
      workArea: { x: -2560, y: 0, width: 2560, height: 1440 },
    }
    expect(restoreBounds(onSecondary, [primary, moved], primary)).toEqual({
      bounds: { x: -2560 + 200, y: 100, width: 1600, height: 1000 },
      movedToPrimary: false,
    })
  })

  it('屏幕 id 变了（重启后系统重新编号）但屏幕边界一样：认作同一块', () => {
    const renumbered = { ...secondary, id: 77 }
    expect(restoreBounds(onSecondary, [primary, renumbered], primary)).toEqual({
      bounds: onSecondary.bounds,
      movedToPrimary: false,
    })
  })

  it('副屏分辨率变小了：整个落进它现在的工作区', () => {
    const smaller: DisplayInfo = {
      id: 2,
      bounds: { x: 1920, y: 0, width: 1280, height: 720 },
      workArea: { x: 1920, y: 0, width: 1280, height: 720 },
    }
    expect(restoreBounds(onSecondary, [primary, smaller], primary)).toEqual({
      bounds: { x: 1920 + 0, y: 0, width: 1280, height: 720 },
      movedToPrimary: false,
    })
  })

  it('记录里没有屏幕信息：按重叠最多的屏幕放，一块都不重叠就落到主屏', () => {
    const noDisplay: SavedWindow = { ...onSecondary, display: null }
    expect(restoreBounds(noDisplay, [primary, secondary], primary)).toEqual({
      bounds: onSecondary.bounds,
      movedToPrimary: false,
    })
    const gone = restoreBounds(noDisplay, [primary], primary)
    expect(gone.movedToPrimary).toBe(true)
    expect(gone.bounds).toEqual({ x: 320, y: 40, width: 1600, height: 1000 })
  })

  it('最大化的标记不影响位置（由 main.ts 在开窗口后最大化）', () => {
    const maximized = { ...onSecondary, maximized: true }
    expect(restoreBounds(maximized, [primary, secondary], primary).bounds).toEqual(onSecondary.bounds)
  })
})
