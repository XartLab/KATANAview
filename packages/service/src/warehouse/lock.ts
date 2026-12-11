// SPDX-License-Identifier: AGPL-3.0-only
import { randomBytes } from 'node:crypto'
import { closeSync, fsyncSync, openSync, readFileSync, renameSync, rmSync, unlinkSync, writeSync } from 'node:fs'
import { open, readFile, rename, rm } from 'node:fs/promises'
import { hostname } from 'node:os'

// 写入方的进程锁（#1621 第 4 节、决策记录 0045）：仓库只允许一个写入方，就是服务进程；不靠文件系统保证多写入方
// （字节层面 O_APPEND 在 Linux 上实测不交错，但两个写入方会一起回补同一段缺口、合并的 rename 会吃掉别人刚追加的帧，那些 O_APPEND 保证不了）。
// 做法：warehouse/.lock 用 'wx' 创建（所有平台上都是原子的），里面写 pid、主机名、启动时间。已存在时：
// - 同一台机器上那个 pid 已经不在了（process.kill(pid, 0) 报 ESRCH）= 上次被杀留下的，接管；
// - pid 还活着、或主机名不同（数据目录放在网络盘上，没法判断）= 被占着，拿不到锁，调用方只读。
// 已知的缝：pid 被系统重用给别的进程时会把死锁当活锁（要手动删 .lock，日志里写了路径）；两个进程在同一毫秒级的窗口里同时接管同一把死锁，
// 做了「改名后复核内容」的缓解，没有彻底消除（单机桌面应用，同一数据目录同时起两个服务本来就不是常态）。
// 进程退出时（含 SIGINT 之外的正常退出）同步删锁；SIGKILL 删不了，靠上面的 pid 检查接管。

export type WarehouseLock = { release(): Promise<void> }

type LockBody = { pid: number; host: string; startedAt: number }

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // EPERM：进程在，只是不属于我们
    return (error as NodeJS.ErrnoException).code !== 'ESRCH'
  }
}

function parse(text: string): LockBody | null {
  try {
    const body = JSON.parse(text) as Partial<LockBody>
    return typeof body.pid === 'number' && typeof body.host === 'string' ? (body as LockBody) : null
  } catch {
    return null
  }
}

async function create(path: string): Promise<boolean> {
  const body: LockBody = { pid: process.pid, host: hostname(), startedAt: Date.now() }
  try {
    const handle = await open(path, 'wx', 0o600)
    try {
      await handle.writeFile(JSON.stringify(body))
      await handle.sync()
    } finally {
      await handle.close()
    }
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false
    throw error
  }
}

/** 拿锁；被别的活进程占着返回 null。 */
export async function acquireLock(path: string, log?: (message: string) => void): Promise<WarehouseLock | null> {
  if (!(await create(path))) {
    const text = await readFile(path, 'utf8').catch(() => '')
    const held = parse(text)
    // 读不懂的锁文件（写了一半就被杀）也当死锁
    const stale = held === null || (held.host === hostname() && !alive(held.pid))
    if (!stale) return null
    log?.(`仓库的写入锁是上次留下的（pid ${held?.pid ?? '不明'}），接管：${path}`)
    const moved = `${path}.stale-${randomBytes(4).toString('hex')}`
    try {
      await rename(path, moved)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    // 复核：改名搬走的是不是我们判断过的那把；不是（别人刚接管了）就放回去，当被占着
    const movedText = await readFile(moved, 'utf8').catch(() => null)
    if (movedText !== null && movedText !== text) {
      await rename(moved, path).catch(() => {})
      return null
    }
    await rm(moved, { force: true })
    if (!(await create(path))) return null
  }
  const dropSync = () => {
    try {
      if (parse(readFileSync(path, 'utf8'))?.pid === process.pid) unlinkSync(path)
    } catch {
      // 已经没了
    }
  }
  process.once('exit', dropSync)
  return {
    async release() {
      process.removeListener('exit', dropSync)
      const held = parse(await readFile(path, 'utf8').catch(() => ''))
      if (held?.pid === process.pid) await rm(path, { force: true })
    },
  }
}

/**
 * 同一把锁的同步版（给启动时必须同步建好的东西用，如 billing/meter.ts）：规矩与已知的缝都与上面一样，拿不到返回 null。
 */
export function acquireLockSync(path: string, log?: (message: string) => void): { release(): void } | null {
  const createSync = (): boolean => {
    const body: LockBody = { pid: process.pid, host: hostname(), startedAt: Date.now() }
    try {
      const fd = openSync(path, 'wx', 0o600)
      try {
        writeSync(fd, JSON.stringify(body))
        fsyncSync(fd)
      } finally {
        closeSync(fd)
      }
      return true
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false
      throw error
    }
  }
  const readText = (file: string) => {
    try {
      return readFileSync(file, 'utf8')
    } catch {
      return null
    }
  }
  if (!createSync()) {
    const text = readText(path) ?? ''
    const held = parse(text)
    const stale = held === null || (held.host === hostname() && !alive(held.pid))
    if (!stale) return null
    log?.(`写入锁是上次留下的（pid ${held?.pid ?? '不明'}），接管：${path}`)
    const moved = `${path}.stale-${randomBytes(4).toString('hex')}`
    try {
      renameSync(path, moved)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    const movedText = readText(moved)
    if (movedText !== null && movedText !== text) {
      try {
        renameSync(moved, path)
      } catch {
        // 放不回去就算了：对方的锁已经没了
      }
      return null
    }
    rmSync(moved, { force: true })
    if (!createSync()) return null
  }
  const dropSync = () => {
    try {
      if (parse(readFileSync(path, 'utf8'))?.pid === process.pid) unlinkSync(path)
    } catch {
      // 已经没了
    }
  }
  process.once('exit', dropSync)
  return {
    release() {
      process.removeListener('exit', dropSync)
      dropSync()
    },
  }
}
