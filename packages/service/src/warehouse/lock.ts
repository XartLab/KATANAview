// SPDX-License-Identifier: AGPL-3.0-only
import { createHash, randomBytes } from 'node:crypto'
import { readFileSync, unlinkSync } from 'node:fs'
import { link, open, readFile, rm, stat } from 'node:fs/promises'
import { hostname } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { tryParseJsonRecord } from '../safe-json.ts'

// 写入方的进程锁（#1621 第 4 节、决策记录 0045）：仓库只允许一个写入方，就是服务进程；不靠文件系统保证多写入方
// （字节层面 O_APPEND 在 Linux 上实测不交错，但两个写入方会一起回补同一段缺口、合并的 rename 会吃掉别人刚追加的帧，那些 O_APPEND 保证不了）。
// 做法：warehouse/.lock 里面写 pid、主机名、启动时间。要么不存在、要么内容完整：先写同目录的唯一临时文件并 fsync，再用 link
// 原子占位（目标在就失败）；不支持硬链接的文件系统退回 'wx' 建好再写，那时别人可能读到半个，所以读不懂的锁先等一等再判。已存在时：
// - 同一台机器上那个 pid 已经不在了（process.kill(pid, 0) 报 ESRCH）= 上次被杀留下的，接管；等了一阵仍读不懂的同样处理；
// - pid 还活着、或主机名不同（数据目录放在网络盘上，没法判断）= 被占着，拿不到锁，调用方只读。
// 旧锁怎么移走（#2374 审查）：移走某一份旧锁的权利本身也是一把锁，文件名是 .lock 加上那一份的编号，用同一套办法抢。
// - 一份旧锁同一时刻只有一个进程能移走，移走以前再看一眼还是它，所以删掉的一定是那份旧的，不会是别人刚建的新锁；
// - 移走的人中途被杀，留下的那把也是一份普通的旧锁，后来的人照样先抢它的编号再移走，不需要另一套办法；
// - 编号不重复：旧锁移走以后，那把权利锁有没有清掉都不碍事。
// 建好一个锁文件就当场得到放掉它的凭据，后面清理别的文件报错（Windows 上被杀毒、索引开着就报 EBUSY）盖不掉它；自己没删掉的记在 abandoned 里，
// 下一次抢锁时当旧锁移走，退出时也再删一次。所以不会剩下一把本进程自己的活锁谁也放不掉。
// 已知的缝：pid 被系统重用给别的进程时会把死锁当活锁（要手动删 .lock，日志里写了路径）；不支持硬链接的文件系统上，建锁的进程停顿到被当成旧锁、
// 又恰好在别人移走以前看的那一眼和删除之间写完，它的锁会被移走而它不知道。
// 进程退出时（含 SIGINT 之外的正常退出）同步删锁；SIGKILL 删不了，靠上面的 pid 检查接管。

export type WarehouseLock = { release(): Promise<void> }

/** token：这一份锁文件的随机编号（旧版本写的没有）。 */
type LockBody = { pid: number; host: string; startedAt: number; token?: string }

/** 本进程不要了、但没能从盘上删掉的锁文件（token）：上面的 pid 是活着的自己，只有自己知道它该清。 */
const abandoned = new Set<string>()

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

/**
 * 读不懂的锁一共读几次、隔多久（毫秒），也就是最多等 450 毫秒。只有退回 'wx' 写法时才会读到半个。
 * 依据是实测（2026-12-29，Windows Server 2025、NTFS、Node 26.12.1，8 个和 32 个进程同时反复建锁文件各 20 秒，共 17755 次）：
 * 从 wx 建好到内容写进去，中位 0.1 毫秒、99.9% 在 35 毫秒内、最长 55 毫秒。间隔取最长那次的大小，多半再读一次就懂；总共等到它的 8 倍。
 * 停顿更久的建锁方会被当成写了一半就被杀的接管走；它写完会再看一眼，发现锁不是自己的就不算拿到（place）。
 */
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

/** 盘上的锁文件是不是编号为 token 的那一份；文件不在就不是，别的读错照抛。 */
async function holds(path: string, token: string): Promise<boolean> {
  try {
    return parse(await readFile(path, 'utf8'))?.token === token
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}

/** 把一份内容完整的锁文件放到位；已经有了返回 false。 */
async function place(path: string, body: Required<LockBody>): Promise<boolean> {
  const text = JSON.stringify(body)
  const temporary = `${path}.${process.pid}.${body.token}.new`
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
  } catch (error) {
    if (exists(error) || busy(error)) return false
    throw error
  }
  // 写的时候停顿太久，别人会当成写了一半就被杀的接管走：写完再看一眼还是不是自己这份。
  return holds(path, body.token)
}

/** 建一个锁文件，返回放掉它的凭据；已经有了返回 null。 */
async function create(path: string): Promise<WarehouseLock | null> {
  const token = randomBytes(6).toString('hex')
  try {
    if (!(await place(path, { pid: process.pid, host: hostname(), startedAt: Date.now(), token }))) return null
  } catch (error) {
    // 报错的时候文件可能已经建好了。
    abandoned.add(token)
    throw error
  }
  const dropSync = () => {
    try {
      if (parse(readFileSync(path, 'utf8'))?.token === token) unlinkSync(path)
    } catch {
      // 已经没了
    }
  }
  process.once('exit', dropSync)
  return {
    async release() {
      try {
        if (await holds(path, token)) await rm(path, { force: true })
      } catch (error) {
        abandoned.add(token)
        throw error
      }
      process.removeListener('exit', dropSync)
    },
  }
}

/** 读到的一份锁文件：内容，和这一份的编号（由 token 算出来；没有 token 的用文件号、修改时间与内容算）。 */
type Seen = { body: LockBody | null; id: string }

async function look(path: string): Promise<Seen | null> {
  try {
    const { ino, mtimeMs } = await stat(path)
    const text = await readFile(path, 'utf8')
    const body = parse(text)
    const only = body?.token ?? `${ino}/${mtimeMs}/${text}`
    return { body, id: createHash('sha256').update(only).digest('hex').slice(0, 16) }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

/** 读锁文件；没有是 null。读不懂的等写的人写完，等够了仍读不懂就照读不懂交出去。 */
async function read(path: string): Promise<Seen | null> {
  for (let tried = 1; ; tried++) {
    try {
      const seen = await look(path)
      if (!seen || seen.body || tried >= READ_TRIES) return seen
    } catch (error) {
      if (!busy(error) || tried >= READ_TRIES) throw error
    }
    await delay(READ_WAIT)
  }
}

const isStale = ({ body }: Seen): boolean =>
  body === null || (body.host === hostname() && (!alive(body.pid) || abandoned.has(body.token ?? '')))

/** 移走判定为旧的那一份：先抢移走它的权利，再看一眼还是它，才删。别人正在移走、或一时删不掉，返回 false。 */
async function clear(path: string, old: Seen, log?: (message: string) => void): Promise<boolean> {
  const right = await acquireLock(`${path}.${old.id}`)
  if (!right) return false
  try {
    if ((await look(path))?.id !== old.id) return true
    log?.(`仓库的写入锁是上次留下的（pid ${old.body?.pid ?? '不明'}），接管：${path}`)
    await rm(path, { force: true })
    return true
  } catch (error) {
    if (busy(error)) return false
    throw error
  } finally {
    // 旧锁已经移走的话，它清不掉也不碍事；没移走的话它记在 abandoned 里，下一次照样抢得到。
    await right.release().catch(() => {})
  }
}

/** 拿锁；被别的活进程占着返回 null。 */
export async function acquireLock(path: string, log?: (message: string) => void): Promise<WarehouseLock | null> {
  const lock = await create(path)
  if (lock) return lock
  const held = await read(path)
  if (held && !(isStale(held) && (await clear(path, held, log)))) return null
  return create(path)
}
