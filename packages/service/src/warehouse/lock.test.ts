// SPDX-License-Identifier: AGPL-3.0-only
// 仓库写入锁（lock.ts）：任一时刻至多一方持锁。
import { spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, open, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import type * as FsPromises from 'node:fs/promises'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { acquireLock, NoHardLinksError, type WarehouseLock } from './lock.ts'
import { openWarehouse } from './warehouse.ts'

/**
 * hold：下一次往打开的文件里写内容以前先等它（只管一次）；
 * noLink：当作文件系统不支持硬链接，link 报这个错；linuxOrder：目标已经在的时候先报 EEXIST（Linux 这样，Windows 不看目标直接报不支持）；
 * linkFails：接下来几次 link 到锁文件本身报的错；stuck：删名字对得上的文件时各报一次 EBUSY（Windows 上被杀毒、索引开着）。
 */
const fs = vi.hoisted(() => ({
  hold: undefined as Promise<void> | undefined,
  entered: false,
  noLink: null as string | null,
  linuxOrder: false,
  linkFails: [] as string[],
  stuck: [] as RegExp[],
}))
const failure = (code: string) => Object.assign(new Error(code), { code })
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof FsPromises>()
  return {
    ...real,
    link: async (...args: Parameters<typeof real.link>) => {
      if (fs.noLink && fs.linuxOrder && existsSync(args[1])) throw failure('EEXIST')
      if (fs.noLink) throw failure(fs.noLink)
      const code = String(args[1]).endsWith('.lock') ? fs.linkFails.shift() : undefined
      if (code) throw failure(code)
      return real.link(...args)
    },
    rm: async (...args: Parameters<typeof real.rm>) => {
      const index = fs.stuck.findIndex((name) => name.test(String(args[0])))
      if (index >= 0) {
        fs.stuck.splice(index, 1)
        throw failure('EBUSY')
      }
      return real.rm(...args)
    },
    open: async (...args: Parameters<typeof real.open>) => {
      const handle = await real.open(...args)
      const write = handle.writeFile.bind(handle)
      handle.writeFile = async (...data: Parameters<typeof write>) => {
        const hold = fs.hold
        fs.hold = undefined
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
  Object.assign(fs, { hold: undefined, entered: false, noLink: null, linuxOrder: false, linkFails: [], stuck: [] })
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const held = (locks: (WarehouseLock | null)[]) => locks.filter(Boolean).length
/** 移走某一份旧锁的权利锁：.lock 加那一份的编号。 */
const RIGHT = /\.lock\.[0-9a-f]{16}$/

const dead = () => spawnSync(process.execPath, ['-e', '']).pid!
const left = (path: string, pid: number) => writeFile(path, JSON.stringify({ pid, host: hostname(), startedAt: 0 }))

describe('两方同时从没有锁的目录启动', () => {
  it('一方停在写内容以前，另一方来抢，只有一方拿到', async () => {
    const path = join(dir, '.lock')
    let release = () => {}
    fs.hold = new Promise<void>((resolve) => (release = resolve))
    // 停在临时文件上，锁还不存在。
    const first = acquireLock(path)
    await vi.waitFor(() => expect(fs.entered).toBe(true))
    expect(await readFile(path, 'utf8').catch(() => null)).toBeNull()
    const second = acquireLock(path)
    await new Promise((resolve) => setTimeout(resolve, 100))
    release()
    const locks = await Promise.all([first, second])
    expect(held(locks)).toBe(1)
    for (const lock of locks) await lock?.release()
    expect(await readdir(dir)).toEqual([])
  })
})

describe('link 报错', () => {
  it('锁文件刚删还没删净（EPERM、EACCES、EBUSY）：这一次算没拿到、不抛，下一次拿得到', async () => {
    const path = join(dir, '.lock')
    for (const code of ['EPERM', 'EACCES', 'EBUSY']) {
      // 第一次建、看过没有锁以后再建一次，两次都碰上。
      fs.linkFails = [code, code]
      expect(await acquireLock(path), code).toBeNull()
      const lock = await acquireLock(path)
      expect(lock, code).not.toBeNull()
      await lock!.release()
      expect(await readdir(dir), code).toEqual([])
    }
  })

  it('别的错（磁盘坏了）：照原样抛，不说成不支持硬链接，不留文件', async () => {
    fs.linkFails = ['EIO']
    await expect(acquireLock(join(dir, '.lock'))).rejects.toThrow('EIO')
    expect(await readdir(dir)).toEqual([])
  })
})

describe('磁盘不支持硬链接', () => {
  it.each(['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EISDIR'])(
    'link 报 %s：拿不到锁，说明原因，不留文件',
    async (code) => {
      const path = join(dir, '.lock')
      fs.noLink = code
      const failed = await acquireLock(path).then(
        () => null,
        (error: unknown) => error,
      )
      expect(failed).toBeInstanceOf(NoHardLinksError)
      expect(String(failed)).toContain('不支持硬链接')
      expect(String(failed)).toContain(code)
      expect(await readdir(dir)).toEqual([])
    },
  )

  // 审查反例（#2374）：退回 wx 时，一方建好空锁还没写正文，另一方把它当旧的删掉，两方都拿到。
  it.each([
    ['刚建的空锁', async (path: string) => writeFile(path, '')],
    ['放了很久的空锁', async (path: string) => writeFile(path, '').then(() => age(path, 48))],
    ['已经退出的进程留下的锁', async (path: string) => left(path, dead())],
  ])('盘上有%s：两方来抢都拿不到，那把锁原样留着', async (_name, leave) => {
    const path = join(dir, '.lock')
    await leave(path)
    const before = await readFile(path, 'utf8')
    for (const linuxOrder of [false, true]) {
      Object.assign(fs, { noLink: 'EPERM', linuxOrder })
      const tries = Array.from({ length: 12 }, () => acquireLock(path).catch(() => null))
      expect(held(await Promise.all(tries))).toBe(0)
      expect(await readFile(path, 'utf8')).toBe(before)
      expect(await readdir(dir)).toEqual(['.lock'])
    }
  })

  it('仓库照只读打开（明确不支持硬链接 ENOTSUP）：读得到、写什么也不做，原因只记一次，不再每隔一会儿去试，不留文件', async () => {
    const root = join(dir, 'warehouse')
    await openWarehouse({ dir: root }).then((warehouse) => warehouse.close())
    const before = await readdir(root)
    fs.noLink = 'ENOTSUP'
    const logs: string[] = []
    const warehouse = await openWarehouse({ dir: root, takeOverMs: 5, log: (message) => logs.push(message) })
    try {
      expect(warehouse.readOnly).toBe(true)
      expect(warehouse.lockProblem).toBe('no_hard_links')
      expect(await warehouse.list()).toEqual([])
      await new Promise((resolve) => setTimeout(resolve, 60))
      expect(logs).toEqual([expect.stringContaining('不支持硬链接')])
      expect(await readdir(root)).toEqual(before)
    } finally {
      await warehouse.close()
    }
  })

  it('连续两次临时 EPERM：先只读记一次原因，恢复之后仍会重试并拿到写入锁（#3478）', async () => {
    const root = join(dir, 'warehouse')
    await openWarehouse({ dir: root }).then((warehouse) => warehouse.close())
    fs.noLink = 'EPERM'
    const logs: string[] = []
    const warehouse = await openWarehouse({ dir: root, takeOverMs: 5, log: (message) => logs.push(message) })
    try {
      expect(warehouse.readOnly).toBe(true)
      expect(warehouse.lockProblem).toBe('no_hard_links')
      fs.noLink = null
      await expect.poll(() => warehouse.readOnly).toBe(false)
      expect(warehouse.lockProblem).toBeUndefined()
      const empty = { schema: 'ohlcv-1d', instrument: 'X.TEST', source: 'test', records: [], from: 0n, to: 1n } as const
      expect((await warehouse.put(empty)).written).toBe(true)
      expect(logs.filter((message) => message.includes('不支持硬链接'))).toHaveLength(1)
    } finally {
      await warehouse.close()
    }
  })

  it('先是别的进程占着，它走了才发现不支持：记下原因，停在只读', async () => {
    const root = join(dir, 'warehouse')
    await mkdir(root)
    await left(join(root, '.lock'), process.ppid)
    Object.assign(fs, { noLink: 'EPERM', linuxOrder: true })
    const logs: string[] = []
    const warehouse = await openWarehouse({ dir: root, takeOverMs: 5, log: (message) => logs.push(message) })
    try {
      expect(warehouse.readOnly).toBe(true)
      expect(warehouse.lockProblem).toBeUndefined()
      expect(logs).toEqual([expect.stringContaining('被别的进程占着')])
      await rm(join(root, '.lock'))
      await expect.poll(() => warehouse.lockProblem).toBe('no_hard_links')
      await new Promise((resolve) => setTimeout(resolve, 60))
      expect(warehouse.readOnly).toBe(true)
      expect(logs.slice(1)).toEqual([expect.stringContaining('不支持硬链接')])
    } finally {
      await warehouse.close()
    }
  })
})

/** 把文件的修改时间拨到几小时以前。 */
const age = async (path: string, hours: number) => {
  const time = new Date(Date.now() - hours * 3_600_000)
  await utimes(path, time, time)
}

describe('旧版本用 wx 建的锁，正写到一半', () => {
  it('空的、写了半截的都当还没写完：试多少次都不接管，写的人写完照样是他的；他退出以后才接管', async () => {
    const path = join(dir, '.lock')
    const text = JSON.stringify({ pid: process.ppid, host: hostname(), startedAt: 0 })
    const writer = await open(path, 'wx')
    for (const part of ['', text.slice(0, 20)]) {
      await writer.write(part, 0)
      for (let tried = 0; tried < 12; tried++) expect(await acquireLock(path)).toBeNull()
      expect(await readFile(path, 'utf8')).toBe(part)
    }
    await writer.write(text, 0)
    await writer.close()
    expect(await acquireLock(path)).toBeNull()
    expect(await readFile(path, 'utf8')).toBe(text)
    await left(path, dead())
    const lock = await acquireLock(path)
    expect(lock).not.toBeNull()
    await lock!.release()
  })

  it('过了一天还是读不懂：是写到一半被杀的，接管', async () => {
    const path = join(dir, '.lock')
    await writeFile(path, '')
    await age(path, 23.9)
    expect(await acquireLock(path)).toBeNull()
    await age(path, 24.1)
    const lock = await acquireLock(path)
    expect(lock).not.toBeNull()
    await lock!.release()
    expect(await readdir(dir)).toEqual([])
  })
})

describe('接管留下的锁', () => {
  it('几方同时看到同一把旧锁：只有一方接管成功', async () => {
    const path = join(dir, '.lock')
    for (let round = 0; round < 20; round++) {
      await left(path, dead())
      const locks = await Promise.all([acquireLock(path), acquireLock(path), acquireLock(path)])
      expect(held(locks), `第 ${round} 轮`).toBe(1)
      for (const lock of locks) await lock?.release()
    }
  }, 60_000)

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
  it('旧锁移走以后清不掉权利锁：锁照样交到手里，放得掉、再抢得到，下一把旧锁也接管得了', async () => {
    const path = join(dir, '.lock')
    await left(path, dead())
    fs.stuck = [RIGHT]
    const lock = await acquireLock(path)
    expect(fs.stuck).toEqual([])
    expect(lock).not.toBeNull()
    expect(await acquireLock(path)).toBeNull()
    await lock!.release()
    await left(path, dead())
    const again = await acquireLock(path)
    expect(again).not.toBeNull()
    await again!.release()
    // 没清掉的那个只对早就没了的旧锁有用，进程退出时再删。
    expect(await readdir(dir)).toEqual([expect.stringMatching(RIGHT)])
  })

  it('仓库这样接管以后写得进去', async () => {
    const warehouse = join(dir, 'warehouse')
    await mkdir(warehouse)
    await left(join(warehouse, '.lock'), dead())
    fs.stuck = [RIGHT]
    const opened = await openWarehouse({ dir: warehouse })
    try {
      expect(fs.stuck).toEqual([])
      expect(opened.readOnly).toBe(false)
      const empty = { schema: 'ohlcv-1d', instrument: 'X.TEST', source: 'test', records: [], from: 0n, to: 1n } as const
      expect((await opened.put(empty)).written).toBe(true)
    } finally {
      await opened.close()
    }
  })

  it('旧锁一时删不掉（权利锁也没清掉）：这一次算没拿到、不抛，下一次拿得到', async () => {
    const path = join(dir, '.lock')
    await left(path, dead())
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
