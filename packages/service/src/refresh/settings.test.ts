// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import {
  applyPatch,
  createRefreshStore,
  DEFAULT_REFRESH,
  parseRefreshPatch,
  pollingOf,
  RefreshError,
  SECONDS_MAX,
  SECONDS_MIN,
} from './settings.ts'

const directories: string[] = []
const fileIn = () => {
  const directory = mkdtempSync(join(tmpdir(), 'katana-refresh-'))
  directories.push(directory)
  return join(directory, 'refresh-settings.json')
}
afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true })
})

describe('行情刷新设置', () => {
  it('默认值同改之前写死的：行情 5 秒、分钟线 10 秒、开关全开', () => {
    const store = createRefreshStore()
    expect(store.get()).toEqual(DEFAULT_REFRESH)
    expect(store.get()).toMatchObject({ quoteSeconds: 5, barSeconds: 10, realtime: true })
    expect(Object.values(store.get().panels).every(Boolean)).toBe(true)
    expect(store.state().persistent).toBe(false)
  })

  it('间隔只收 3–60 的整数；多余的项、不是布尔的开关都不认', () => {
    for (const bad of [
      { quoteSeconds: SECONDS_MIN - 1 },
      { quoteSeconds: SECONDS_MAX + 1 },
      { barSeconds: 5.5 },
      { barSeconds: '5' },
      { realtime: 'yes' },
      { panels: { nope: true } },
      { compress: { weekly: true } },
      { other: 1 },
    ])
      expect(parseRefreshPatch(bad), JSON.stringify(bad)).toMatchObject({ ok: false })
    expect(parseRefreshPatch({ quoteSeconds: SECONDS_MIN, barSeconds: SECONDS_MAX })).toMatchObject({ ok: true })
    expect(parseRefreshPatch({})).toMatchObject({ ok: true })
  })

  it('一次修改只改写了的项，嵌套的开关也只改写了的', () => {
    const next = applyPatch(DEFAULT_REFRESH, { panels: { news: false }, compress: { daily: false }, quoteSeconds: 20 })
    expect(next.panels).toEqual({ ...DEFAULT_REFRESH.panels, news: false })
    expect(next.compress).toEqual({ intraday: true, daily: false })
    expect(next.quoteSeconds).toBe(20)
    expect(next.barSeconds).toBe(10)
  })

  it('存盘、重开还在；值没变不通知', () => {
    const file = fileIn()
    const first = createRefreshStore({ file })
    const changed = vi.fn()
    first.onChange(changed)
    first.update({ quoteSeconds: 12, panels: { all: false } })
    first.update({ quoteSeconds: 12 })
    expect(changed).toHaveBeenCalledTimes(1)
    expect(first.state().persistent).toBe(true)
    const second = createRefreshStore({ file })
    expect(second.get().quoteSeconds).toBe(12)
    expect(second.get().panels.all).toBe(false)
    expect(second.get().barSeconds).toBe(10)
  })

  it('文件读不懂就回默认并记日志，不拦启动', () => {
    const file = fileIn()
    const log = vi.fn()
    writeFileSync(file, '{"quoteSeconds":1}')
    expect(createRefreshStore({ file, log }).get()).toEqual(DEFAULT_REFRESH)
    writeFileSync(file, 'not json')
    expect(createRefreshStore({ file, log }).get()).toEqual(DEFAULT_REFRESH)
    expect(log).toHaveBeenCalledTimes(2)
  })

  it('写盘失败抛 RefreshError，内存里的设置不变也不通知', () => {
    const file = fileIn()
    const store = createRefreshStore({ file: join(file, 'nested', 'refresh-settings.json'), log: () => {} })
    writeFileSync(file, 'a file where a directory should be')
    const changed = vi.fn()
    store.onChange(changed)
    expect(() => store.update({ quoteSeconds: 9 })).toThrow(RefreshError)
    expect(store.get().quoteSeconds).toBe(5)
    expect(changed).not.toHaveBeenCalled()
  })

  it('轮询的人读到的是毫秒，设置变了会通知', () => {
    const store = createRefreshStore()
    const polling = pollingOf(store)
    const changed = vi.fn()
    const stop = polling.onChange(changed)
    expect([polling.quoteMs(), polling.barMs(), polling.enabled()]).toEqual([5000, 10_000, true])
    store.update({ quoteSeconds: 30, realtime: false })
    expect([polling.quoteMs(), polling.enabled()]).toEqual([30_000, false])
    expect(changed).toHaveBeenCalledTimes(1)
    stop()
    store.update({ realtime: true })
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it('落盘的文件没有别的东西，也读得回', () => {
    const file = fileIn()
    createRefreshStore({ file }).update({ compress: { intraday: false } })
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ compress: { intraday: false, daily: true } })
  })
})
