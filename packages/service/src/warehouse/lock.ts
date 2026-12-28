// SPDX-License-Identifier: AGPL-3.0-only
import { randomBytes } from 'node:crypto'
import { readFileSync, unlinkSync } from 'node:fs'
import { link, open, readFile, rename, rm, stat } from 'node:fs/promises'
import { hostname } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { tryParseJsonRecord } from '../safe-json.ts'

// 写入方的进程锁（#1621 第 4 节、决策记录 0045）：仓库只允许一个写入方，就是服务进程；不靠文件系统保证多写入方
// （字节层面 O_APPEND 在 Linux 上实测不交错，但两个写入方会一起回补同一段缺口、合并的 rename 会吃掉别人刚追加的帧，那些 O_APPEND 保证不了）。
// 做法：warehouse/.lock 里面写 pid、主机名、启动时间。要么不存在、要么内容完整：先写同目录的唯一临时文件并 fsync，再用 link
// 原子占位（目标在就失败）；不支持硬链接的文件系统退回 'wx' 建好再写，那时别人可能读到半个，所以读不懂的锁先等一等再判。已存在时：
// - 同一台机器上那个 pid 已经不在了（process.kill(pid, 0) 报 ESRCH）= 上次被杀留下的，接管；等了一阵仍读不懂的同样处理；
// - pid 还活着、或主机名不同（数据目录放在网络盘上，没法判断）= 被占着，拿不到锁，调用方只读。
// 接管旧锁要先占住 .lock.takeover（同样的占法）：同一时刻只有一个进程在移走旧锁，不会把别人刚建的新锁当旧的。
// 已知的缝：pid 被系统重用给别的进程时会把死锁当活锁（要手动删 .lock，日志里写了路径）；接管到一半被杀、留下的 takeover 文件又被
// 两个进程同时清理时靠「改名后复核」缓解；不支持硬链接的文件系统上，建锁的进程停顿超过等待时间会被当旧锁。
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
  const body = tryParseJsonRecord(text) as Partial<LockBody> | null
  if (!body) return null
  return typeof body.pid === 'number' && typeof body.host === 'string' ? (body as LockBody) : null
}

/** 读不懂的锁最多再读几次、隔多久（毫秒）：只有退回 'wx' 写法时才会读到半个。 */
const READ_TRIES = 10
const READ_WAIT = 50

async function writeNew(path: string, text: string): Promise<void> {
  const handle = await open(path, 'wx', 0o600)
  try {
    await handle.writeFile(text)
    await handle.sync()
  } finally {
    await handle.close()
  }
}

const exists = (error: unknown) => (error as NodeJS.ErrnoException).code === 'EEXIST'
/** Windows 上别人刚删、还没删净的文件，打开会报这几个，过一会儿就好。真的没权限在建临时文件那一步就抛出来了。 */
const busy = (error: unknown) => ['EPERM', 'EACCES', 'EBUSY'].includes((error as NodeJS.ErrnoException).code ?? '')

/** 建一个内容完整的锁文件；已经有了返回 false。 */
async function create(path: string): Promise<boolean> {
  const body: LockBody = { pid: process.pid, host: hostname(), startedAt: Date.now() }
  const text = JSON.stringify(body)
  const temporary = `${path}.${process.pid}.${randomBytes(6).toString('hex')}.new`
  await writeNew(temporary, text)
  try {
    await link(temporary, path)
    return true
  } catch (error) {
    if (exists(error)) return false
  } finally {
    await rm(temporary, { force: true }).catch(() => {})
  }
  // link 不行（文件系统不支持硬链接）：直接 'wx' 建；真是别的错（权限等）这里照样抛。
  try {
    await writeNew(path, text)
    return true
  } catch (error) {
    if (exists(error) || busy(error)) return false
    throw error
  }
}

/** 读到的一把锁：内容，和认得出「还是不是这一份」的标记。 */
type Seen = { body: LockBody | null; identity: string }

async function identityOf(path: string): Promise<string | null> {
  try {
    const { ino, mtimeMs } = await stat(path)
    return `${ino}/${mtimeMs}/${await readFile(path, 'utf8')}`
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

/** 读锁文件；没有是 null。读不懂的等写的人写完，等够了仍读不懂就照读不懂交出去。 */
async function read(path: string): Promise<Seen | null> {
  for (let tried = 1; ; tried++) {
    let identity: string | null
    try {
      identity = await identityOf(path)
    } catch (error) {
      if (!busy(error) || tried >= READ_TRIES) throw error
      await delay(READ_WAIT)
      continue
    }
    if (identity === null) return null
    const body = parse(identity.slice(identity.indexOf('/', identity.indexOf('/') + 1) + 1))
    if (body || tried >= READ_TRIES) return { body, identity }
    await delay(READ_WAIT)
  }
}

const isStale = ({ body }: Seen): boolean => body === null || (body.host === hostname() && !alive(body.pid))

/** 移走判定为旧的那一份；移走的不是它（刚被换过）就放回去（不盖掉这中间新建的），返回 false。 */
async function removeStale(path: string, seen: Seen): Promise<boolean> {
  const moved = `${path}.stale-${randomBytes(4).toString('hex')}`
  try {
    await rename(path, moved)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return true
    if (busy(error)) return false
    throw error
  }
  const same = (await identityOf(moved)) === seen.identity
  if (!same) await link(moved, path).catch(() => {})
  await rm(moved, { force: true })
  return same
}

/** 锁被留下了：占住接管权以后重新看一遍，还是旧的才移走、建自己的。拿到返回 true。 */
async function takeStale(path: string, log?: (message: string) => void): Promise<boolean> {
  const guard = `${path}.takeover`
  if (!(await create(guard))) {
    const left = await read(guard)
    if (left && isStale(left)) await removeStale(guard, left)
    // 别人正在接管，或刚清掉上次留下的接管文件：这一次不拿，下一次再来。
    return false
  }
  try {
    const held = await read(path)
    if (held) {
      if (!isStale(held)) return false
      log?.(`仓库的写入锁是上次留下的（pid ${held.body?.pid ?? '不明'}），接管：${path}`)
      if (!(await removeStale(path, held))) return false
    }
    return await create(path)
  } finally {
    await rm(guard, { force: true })
  }
}

/** 拿锁；被别的活进程占着返回 null。 */
export async function acquireLock(path: string, log?: (message: string) => void): Promise<WarehouseLock | null> {
  if (!(await create(path))) {
    const held = await read(path)
    if (held && !isStale(held)) return null
    if (!(await takeStale(path, log))) return null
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
