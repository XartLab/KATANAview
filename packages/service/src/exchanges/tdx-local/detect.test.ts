// SPDX-License-Identifier: AGPL-3.0-only
// 没填路径时自己找通达信（#2499）。候选的「盘」全是临时目录，不碰本机。
import type { IncomingMessage } from 'node:http'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { autoOrder } from '../ashare/routing.ts'
import { createTdxLocalAdmin } from './admin.ts'
import { createDetector, defaultRoots, isFresh } from './detect.ts'
import { createTdxLocal } from './index.ts'
import { createSettings } from './settings.ts'
import { dayRecord, writeRecords } from './test-support.ts'

/** 2024-10-23 周三 20:00（北京）：应有的最近交易日就是当天。 */
const NOW = Date.parse('2024-10-23T12:00:00Z')
const folders: string[] = []
afterEach(async () => {
  for (const folder of folders.splice(0)) await rm(folder, { recursive: true, force: true })
})

async function drive(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), 'tdx-detect-'))
  folders.push(folder)
  return folder
}

/** 在 install 下造一个 vipdoc，上证指数最后一根是 date。 */
async function install(root: string, name: string, date: number) {
  const vipdoc = join(root, name, 'vipdoc')
  await writeRecords(vipdoc, 'sh/lday/sh000001.day', [dayRecord(date, [300000, 300000, 300000, 300000], 1, 1)])
  return vipdoc
}

const detector = (...roots: string[]) => createDetector({ roots: () => roots, now: () => NOW })

describe('认哪些', () => {
  it('目录在但空着的不选', async () => {
    const root = await drive()
    for (const kind of ['lday', 'minline', 'fzline'])
      await mkdir(join(root, 'new_tdx64', 'vipdoc', 'sh', kind), { recursive: true })
    expect(await detector(root)()).toBeNull()
  })

  it('落后 5 个交易日以内算不旧，6 个就旧了', async () => {
    expect(isFresh('2024-10-16', NOW)).toBe(true)
    expect(isFresh('2024-10-15', NOW)).toBe(false)
    const root = await drive()
    await install(root, 'new_tdx', 20241015)
    expect(await detector(root)()).toBeNull()
  })

  it('多个可用取数据最新的', async () => {
    const [first, second] = [await drive(), await drive()]
    await install(first, 'new_tdx', 20241021)
    const newest = await install(second, 'zd_zsone', 20241023)
    await install(second, 'TdxW', 20241022)
    expect(await detector(first, second)()).toEqual({ path: newest, through: '2024-10-23' })
  })

  it('只看盘根与 Program Files 下一层、名字对得上的', async () => {
    const root = await drive()
    await install(root, 'stocks', 20241023)
    await install(join(root, 'deep'), 'new_tdx', 20241023)
    expect(await detector(root)()).toBeNull()
    const inside = await install(join(root, 'Program Files'), 'new_tdx', 20241022)
    expect((await detector(root)())?.path).toBe(inside)
  })

  it('一个盘一直不回应：到点不等它，别的照找；它没回来之前不再问', async () => {
    const hang = vi.fn(() => new Promise<never>(() => {}))
    const find = createDetector({
      roots: () => ['hung', 'ok'],
      timeoutMs: 10,
      scan: (root) => (root === 'hung' ? hang() : Promise.resolve([{ path: 'ok', through: '2024-10-23' }])),
    })
    expect((await find())?.path).toBe('ok')
    expect((await find())?.path).toBe('ok')
    expect(hang).toHaveBeenCalledTimes(1)
  })

  it('环境变量换掉默认的盘：空串是哪儿都不找', () => {
    expect(defaultRoots({ KATANA_TDX_ROOTS: '' }, 'win32')).toEqual([])
    expect(defaultRoots({}, 'win32')[0]).toBe('C:\\')
    expect(defaultRoots({}, 'linux')).toEqual([])
  })
})

async function service(root: string, stored: string | null = null) {
  const data = await drive()
  const settings = createSettings({ dataDir: data })
  if (stored) await settings.save(stored)
  let tick = () => {}
  let period = 0
  const tdx = createTdxLocal({
    stored: settings.path,
    detect: detector(root),
    now: () => NOW,
    every: (ms, run) => {
      period = ms
      tick = run
    },
  })
  const admin = createTdxLocalAdmin(tdx, settings)
  const call = async (method: string) =>
    (await admin({ method } as IncomingMessage, '/tdx-local', 'ui'))!.body as Record<string, unknown>
  return { tdx, call, settings, data, tick: () => tick(), period: () => period }
}

describe('没填路径时', () => {
  it('启动不等查找：查找卡着，现状照样立刻回来', async () => {
    const tdx = createTdxLocal({ stored: () => null, detect: () => new Promise(() => {}), every: () => {} })
    expect(await tdx.refresh()).toEqual({ state: 'not_configured', path: null })
  })

  it('找到的能用，状态写明是自动找到的、数据到哪天，不写进 tdx-local.json', async () => {
    const root = await drive()
    const vipdoc = await install(root, 'new_tdx', 20241022)
    const { tdx, call, data } = await service(root)
    await tdx.rescan()
    expect(await call('GET')).toEqual({
      path: null,
      detected: vipdoc,
      state: 'ready',
      origin: 'auto',
      through: '2024-10-22',
    })
    await expect(readFile(join(data, 'tdx-local.json'), 'utf8')).rejects.toThrow('ENOENT')
  })

  it('填过的照旧用填的；清掉后回到自动识别', async () => {
    const root = await drive()
    const found = await install(root, 'new_tdx', 20241022)
    const mine = await install(await drive(), 'mine', 20240102)
    const { tdx, call } = await service(root, mine)
    await tdx.rescan()
    expect(await call('GET')).toEqual({ path: mine, state: 'ready', origin: 'user', through: '2024-01-02' })
    await call('DELETE')
    await vi.waitFor(async () => expect(await call('GET')).toMatchObject({ origin: 'auto', detected: found }))
  })

  it('启动时问一次现状就会开始找', async () => {
    const root = await drive()
    await install(root, 'new_tdx', 20241022)
    const { tdx } = await service(root)
    await tdx.refresh()
    await vi.waitFor(() => expect(tdx.status()).toMatchObject({ state: 'ready', origin: 'auto' }))
  })

  it('找到过以后用户另填了路径，用填的；清掉就马上重找', async () => {
    const root = await drive()
    const { tdx, call, settings } = await service(root)
    await tdx.rescan()
    const mine = await install(await drive(), 'mine', 20240102)
    await settings.save(mine)
    const found = await install(root, 'new_tdx', 20241022)
    expect(await call('GET')).toMatchObject({ origin: 'user', path: mine })
    await call('DELETE')
    await vi.waitFor(async () => expect(await call('GET')).toMatchObject({ origin: 'auto', detected: found }))
    await settings.save(mine)
    expect(await call('GET')).toMatchObject({ origin: 'user', path: mine })
  })

  it('每 10 分钟重找一次；数据中途没了就退出自动', async () => {
    const root = await drive()
    const { tdx, tick, period } = await service(root)
    await tdx.rescan()
    expect(period()).toBe(600_000)
    expect(tdx.status().state).toBe('not_configured')
    await install(root, 'new_tdx', 20241022)
    tick()
    await vi.waitFor(() => expect(tdx.status().state).toBe('ready'))
    await rm(join(root, 'new_tdx'), { recursive: true })
    expect((await tdx.refresh()).state).toBe('not_configured')
  })

  it('自动选用只当 K 线的备用，品种目录不换到它', async () => {
    const root = await drive()
    await install(root, 'new_tdx', 20241022)
    const { tdx } = await service(root)
    await tdx.rescan()
    expect(autoOrder([tdx.provider], {}, 'bars.daily')).toEqual([tdx.provider])
    expect(autoOrder([tdx.provider], {}, 'bars.minute')).toEqual([tdx.provider])
    expect(autoOrder([tdx.provider], {}, 'directory')).toEqual([])
    expect(tdx.provider.offline!.through('600519.XSHG', 'D')).toBe('2024-10-22')
  })
})
