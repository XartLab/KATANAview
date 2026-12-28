// SPDX-License-Identifier: AGPL-3.0-only
// 仓库写入锁（lock.ts）：任一时刻至多一方持锁。
import { spawn, spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import type * as FsPromises from 'node:fs/promises'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { acquireLock, type WarehouseLock } from './lock.ts'
import { openWarehouse } from './warehouse.ts'

/**
 * hold：下一次往打开的文件里写内容以前先等它（只管一次；不支持硬链接时只拦锁文件本身，不拦前面的临时文件）；
 * noLink：当作文件系统不支持硬链接；stuck：删名字对得上的文件时各报一次 EBUSY（Windows 上被杀毒、索引开着）。
 */
const fs = vi.hoisted(() => ({
  hold: undefined as Promise<void> | undefined,
  entered: false,
  noLink: false,
  busy: 0,
  stuck: [] as RegExp[],
}))
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof FsPromises>()
  return {
    ...real,
    link: async (...args: Parameters<typeof real.link>) => {
      if (fs.noLink) throw Object.assign(new Error('ENOTSUP'), { code: 'ENOTSUP' })
      return real.link(...args)
    },
    rm: async (...args: Parameters<typeof real.rm>) => {
      const index = fs.stuck.findIndex((name) => name.test(String(args[0])))
      if (index >= 0) {
        fs.stuck.splice(index, 1)
        throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' })
      }
      return real.rm(...args)
    },
    open: async (...args: Parameters<typeof real.open>) => {
      // busy：接下来几次打开锁文件本身报 EPERM（Windows 上刚删还没删净）。
      if (fs.busy > 0 && String(args[0]).endsWith('.lock')) {
        fs.busy--
        throw Object.assign(new Error('EPERM'), { code: 'EPERM' })
      }
      const handle = await real.open(...args)
      const write = handle.writeFile.bind(handle)
      handle.writeFile = async (...data: Parameters<typeof write>) => {
        const hold = fs.noLink && !String(args[0]).endsWith('.lock') ? undefined : fs.hold
        if (hold) fs.hold = undefined
        if (hold) fs.entered = true
        await hold
        return write(...data)
      }
      return handle
    },
  }
})

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'lock-'))
  Object.assign(fs, { hold: undefined, entered: false, noLink: false, busy: 0, stuck: [] })
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const held = (locks: (WarehouseLock | null)[]) => locks.filter(Boolean).length
/** 移走某一份旧锁的权利锁：.lock 加那一份的编号。 */
const RIGHT = /\.lock\.[0-9a-f]{16}$/

describe('两方同时从没有锁的目录启动', () => {
  it.each([
    ['硬链接占位', false],
    ['不支持硬链接、退回 wx 建好再写', true],
  ])('%s：一方停在写内容以前，另一方来抢，只有一方拿到', async (_name, noLink) => {
    const path = join(dir, '.lock')
    fs.noLink = noLink
    let release = () => {}
    fs.hold = new Promise<void>((resolve) => (release = resolve))
    // 支持硬链接时停在临时文件上，锁还不存在；不支持时停在空的锁文件上。
    const first = acquireLock(path)
    await vi.waitFor(() => expect(fs.entered).toBe(true))
    expect(await readFile(path, 'utf8').catch(() => null)).toBe(noLink ? '' : null)
    const second = acquireLock(path)
    await new Promise((resolve) => setTimeout(resolve, 100))
    release()
    const locks = await Promise.all([first, second])
    expect(held(locks)).toBe(1)
    for (const lock of locks) await lock?.release()
    expect(await readdir(dir)).toEqual([])
  })

  it('退回 wx 时停顿太久、锁被当成写了一半的接管走：写完发现不是自己的就不算拿到', async () => {
    const path = join(dir, '.lock')
    fs.noLink = true
    let release = () => {}
    fs.hold = new Promise<void>((resolve) => (release = resolve))
    const first = acquireLock(path)
    await vi.waitFor(() => expect(fs.entered).toBe(true))
    const second = await acquireLock(path)
    expect(second).not.toBeNull()
    release()
    expect(await first).toBeNull()
    await second!.release()
    expect(await readdir(dir)).toEqual([])
  })
})

describe('锁文件一时打不开', () => {
  it('刚删还没删净（EPERM）：这一次算没拿到、不抛，下一次拿得到', async () => {
    const path = join(dir, '.lock')
    // 第一次建、接管里再建一次，两次都碰上。
    Object.assign(fs, { noLink: true, busy: 2 })
    expect(await acquireLock(path)).toBeNull()
    const lock = await acquireLock(path)
    expect(lock).not.toBeNull()
    await lock!.release()
    expect(await readdir(dir)).toEqual([])
  })
})

describe('接管留下的锁', () => {
  const dead = () => spawnSync(process.execPath, ['-e', '']).pid!
  const left = (path: string, pid: number) => writeFile(path, JSON.stringify({ pid, host: hostname(), startedAt: 0 }))

  it('几方同时看到同一把旧锁：只有一方接管成功', async () => {
    const path = join(dir, '.lock')
    for (let round = 0; round < 20; round++) {
      await left(path, dead())
      const locks = await Promise.all([acquireLock(path), acquireLock(path), acquireLock(path)])
      expect(held(locks), `第 ${round} 轮`).toBe(1)
      for (const lock of locks) await lock?.release()
    }
  }, 60_000)

  it('一直读不懂的锁（写了一半就被杀）：等过以后接管', async () => {
    const path = join(dir, '.lock')
    await writeFile(path, '')
    const lock = await acquireLock(path)
    expect(lock).not.toBeNull()
    await lock!.release()
  })

  it('移走旧锁的人中途也被杀了：几方同时来，照样只有一方接管成功', async () => {
    const path = join(dir, '.lock')
    for (let round = 0; round < 10; round++) {
      await left(path, dead())
      // 旧锁删不掉、权利锁也删不掉：两份都留在盘上。再把权利锁改成一个已经退出的进程留下的。
      fs.stuck = [/\.lock$/, RIGHT]
      expect(await acquireLock(path)).toBeNull()
      const [right] = (await readdir(dir)).filter((name) => RIGHT.test(name))
      await left(join(dir, right!), dead())
      const locks = await Promise.all([acquireLock(path), acquireLock(path), acquireLock(path)])
      expect(held(locks), `第 ${round} 轮`).toBe(1)
      for (const lock of locks) await lock?.release()
      expect(await readdir(dir)).toEqual([])
    }
  }, 60_000)
})

describe('清理锁文件时报 EBUSY', () => {
  const dead = () => spawnSync(process.execPath, ['-e', '']).pid!
  const leave = (path: string) => writeFile(path, JSON.stringify({ pid: dead(), host: hostname(), startedAt: 0 }))

  it('旧锁移走以后清不掉权利锁：锁照样交到手里，放得掉、再抢得到，下一把旧锁也接管得了', async () => {
    const path = join(dir, '.lock')
    await leave(path)
    fs.stuck = [RIGHT]
    const lock = await acquireLock(path)
    expect(fs.stuck).toEqual([])
    expect(lock).not.toBeNull()
    expect(await acquireLock(path)).toBeNull()
    await lock!.release()
    await leave(path)
    const again = await acquireLock(path)
    expect(again).not.toBeNull()
    await again!.release()
    // 没清掉的那个只对早就没了的旧锁有用，进程退出时再删。
    expect(await readdir(dir)).toEqual([expect.stringMatching(RIGHT)])
  })

  it('仓库这样接管以后写得进去', async () => {
    const warehouse = join(dir, 'warehouse')
    await mkdir(warehouse)
    await leave(join(warehouse, '.lock'))
    fs.stuck = [RIGHT]
    const opened = await openWarehouse({ dir: warehouse })
    try {
      expect(fs.stuck).toEqual([])
      expect(opened.readOnly).toBe(false)
      expect(await opened.writeWhileLocked(async () => '写了')).toBe('写了')
    } finally {
      await opened.close()
    }
  })

  it('旧锁一时删不掉（权利锁也没清掉）：这一次算没拿到、不抛，下一次拿得到', async () => {
    const path = join(dir, '.lock')
    await leave(path)
    fs.stuck = [/\.lock$/, RIGHT]
    expect(await acquireLock(path)).toBeNull()
    expect(fs.stuck).toEqual([])
    const lock = await acquireLock(path)
    expect(lock).not.toBeNull()
    await lock!.release()
    expect(await readdir(dir)).toEqual([])
  })

  it('放锁时删不掉：报给调用方，本进程下一次抢得回来，不会剩一把谁也放不掉的活锁', async () => {
    const path = join(dir, '.lock')
    const lock = await acquireLock(path)
    fs.stuck = [/\.lock$/]
    await expect(lock!.release()).rejects.toThrow('EBUSY')
    const again = await acquireLock(path)
    expect(again).not.toBeNull()
    expect(await acquireLock(path)).toBeNull()
    await again!.release()
    expect(await readdir(dir)).toEqual([])
  })
})

describe('两个真实进程抢锁', () => {
  it('各抢几十次：任一时刻至多一方持锁', async () => {
    const script = join(dir, 'contend.mjs')
    // 拿到锁以后用 wx 占一个记号文件：占不上说明另一个进程这时也以为自己持锁。
    await writeFile(
      script,
      `import { writeFile, rm } from 'node:fs/promises'
import { acquireLock } from ${JSON.stringify(pathToFileURL(join(import.meta.dirname, 'lock.ts')).href)}
const [dir, start] = process.argv.slice(2)
while (Date.now() < Number(start)) {}
let got = 0, both = 0
const until = Date.now() + 30000
while (got < 40 && Date.now() < until) {
  const lock = await acquireLock(dir + '/.lock')
  if (!lock) { await new Promise((r) => setTimeout(r, Math.random() * 3)); continue }
  got++
  try { await writeFile(dir + '/holding', String(process.pid), { flag: 'wx' }) } catch { both++ }
  await new Promise((r) => setTimeout(r, Math.random() * 3))
  await rm(dir + '/holding', { force: true })
  await lock.release()
  await new Promise((r) => setTimeout(r, Math.random() * 3))
}
console.log(JSON.stringify({ got, both }))
`,
    )
    const start = String(Date.now() + 500)
    const run = () =>
      new Promise<{ got: number; both: number }>((resolve, reject) => {
        const child = spawn(process.execPath, [script, dir, start])
        let out = ''
        let err = ''
        child.stdout.on('data', (data) => (out += data))
        child.stderr.on('data', (data) => (err += data))
        child.on('close', (code) => (code === 0 ? resolve(JSON.parse(out)) : reject(new Error(err))))
      })
    const results = await Promise.all([run(), run()])
    expect(results.map((result) => result.both)).toEqual([0, 0])
    for (const result of results) expect(result.got).toBeGreaterThan(0)
  }, 90_000)
})
