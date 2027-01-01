// SPDX-License-Identifier: AGPL-3.0-only
import { createHash, randomBytes } from 'node:crypto'
import { readFileSync, unlinkSync } from 'node:fs'
import { link, open, readFile, rm, stat } from 'node:fs/promises'
import { hostname } from 'node:os'
import { tryParseJsonRecord } from '../safe-json.ts'

// 写入方的进程锁（#1621 第 4 节、决策记录 0045）：仓库只允许一个写入方，就是服务进程；不靠文件系统保证多写入方
// （字节层面 O_APPEND 在 Linux 上实测不交错，但两个写入方会一起回补同一段缺口、合并的 rename 会吃掉别人刚追加的帧，那些 O_APPEND 保证不了）。
// 做法：warehouse/.lock 里面写 pid、主机名、启动时间。要么不存在、要么内容完整：先写同目录的唯一临时文件并 fsync，再用 link
// 原子占位（目标在就失败）。只有这一条路：磁盘不支持硬链接（exFAT、FAT32）就建不了锁，抛 NoHardLinksError，仓库照只读打开。
// 不退回 'wx' 建好再写：建好到写完之间锁是空的，别人分不清是正在写还是写到一半被杀了，两方会同时拿到（#2374 审查）。已存在时：
// - 同一台机器上那个 pid 已经不在了（process.kill(pid, 0) 报 ESRCH）= 上次被杀留下的，接管；
// - pid 还活着、或主机名不同（数据目录放在网络盘上，没法判断）= 被占着，拿不到锁，调用方只读；
// - 读不懂的（空的、半截的）只有旧版本会留下，它用 'wx' 建：当它还没写完，拿不到锁，调用方过一会儿再来；放了 UNREADABLE_STALE_MS 还是读不懂才接管。
// 旧锁怎么移走（#2374 审查）：移走某一份旧锁的权利本身也是一把锁，文件名是 .lock 加上那一份的编号，用同一套办法抢。
// - 一份旧锁同一时刻只有一个进程能移走，移走以前再看一眼还是它，所以删掉的一定是那份旧的，不会是别人刚建的新锁；
// - 移走的人中途被杀，留下的那把也是一份普通的旧锁，后来的人照样先抢它的编号再移走，不需要另一套办法；
// - 编号不重复：旧锁移走以后，那把权利锁有没有清掉都不碍事。
// 建好一个锁文件就当场得到放掉它的凭据，后面清理别的文件报错（Windows 上被杀毒、索引开着就报 EBUSY）盖不掉它；自己没删掉的记在 abandoned 里，
// 下一次抢锁时当旧锁移走，退出时也再删一次。所以不会剩下一把本进程自己的活锁谁也放不掉。
// 已知的缝：pid 被系统重用给别的进程时会把死锁当活锁（要手动删 .lock，日志里写了路径）。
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
 * 读不懂的锁放了多久才当它是写到一半被杀的：一天。旧版本从 wx 建好到内容写进去，实测最长 55 毫秒（2026-12-29，Windows Server 2025、NTFS、
 * Node 26.12.1，8 个和 32 个进程同时反复建锁文件，共 17755 次）；比这长的停顿只会是整机睡眠、进程被挂起，或网络盘的钟不准，一天盖得住睡一夜和
 * 时区设错（最多差 14 小时）。宁可长：等久了只是只读，日志里写了路径可以手动删；判早了是两方同时写。
 */
const UNREADABLE_STALE_MS = 24 * 3_600_000

async function writeNew(path: string, text: string): Promise<void> {
  const handle = await open(path, 'wx', 0o600)
  try {
    await handle.writeFile(text)
    await handle.sync()
  } finally {
    await handle.close()
  }
}

const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code ?? ''
/** Windows 上别人刚删、还没删净的文件，读它或往那个名字上 link 会报这几个，过一会儿就好。 */
const busy = (error: unknown) => ['EPERM', 'EACCES', 'EBUSY'].includes(codeOf(error))
/**
 * 磁盘不支持硬链接时 link 报的错：Linux 是 EPERM（man link(2)），macOS 是 ENOTSUP（xnu 的 link.2），Windows 的 exFAT 是 EISDIR
 * （nodejs/node#65817 在两块 exFAT 盘上的实测）；ENOSYS、EOPNOTSUPP 是同一个意思的错误码，哪种盘会报待核对。
 */
const noHardLinks = (error: unknown) => ['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EISDIR'].includes(codeOf(error))

/** 数据目录所在的磁盘不支持硬链接，建不了写入锁；EPERM 可能是临时拦截，由 retryable 交给调用方继续按间隔重试。 */
export class NoHardLinksError extends Error {
  override name = 'NoHardLinksError'
  readonly retryable: boolean
  constructor(message: string, options?: { cause?: unknown; retryable?: boolean }) {
    super(message, { cause: options?.cause })
    this.retryable = options?.retryable ?? false
  }
}

/** 盘上的锁文件是不是编号为 token 的那一份；文件不在就不是，别的读错照抛。 */
async function holds(path: string, token: string): Promise<boolean> {
  try {
    return parse(await readFile(path, 'utf8'))?.token === token
  } catch (error) {
    if (codeOf(error) === 'ENOENT') return false
    throw error
  }
}

/** 把写好的临时文件放到 path，原子；那里已经有了、或名字一时被占用，返回 false。 */
async function place(temporary: string, path: string): Promise<boolean> {
  try {
    await link(temporary, path)
    return true
  } catch (error) {
    if (codeOf(error) === 'EEXIST') return false
    if (noHardLinks(error)) {
      const probeCode = await probeLink(temporary)
      if (probeCode !== null)
        throw new NoHardLinksError(
          `数据目录所在的磁盘不支持硬链接（如 exFAT、FAT32），建不了写入锁，这个进程只读、什么都不存；把数据目录换到 NTFS、ext4、APFS 的磁盘上才能存：${path}（link 报 ${codeOf(error)}）`,
          // EPERM 既可能是 Linux 磁盘不支持硬链接，也可能是临时占用或权限拦截：仍记为不支持硬链接，但交给上层继续重试（#3478）。
          { cause: error, retryable: codeOf(error) === 'EPERM' && probeCode === 'EPERM' },
        )
    }
    if (busy(error)) return false
    throw error
  }
}

/** 临时文件刚写成功，目录是能写的；换个没人用的名字再 link 一次，返回仍报不支持的错误码，通过或遇别的错返回 null。 */
async function probeLink(temporary: string): Promise<string | null> {
  const probe = `${temporary}.link`
  try {
    await link(temporary, probe)
    return null
  } catch (error) {
    return noHardLinks(error) ? codeOf(error) : null
  } finally {
    await rm(probe, { force: true }).catch(() => {})
  }
}

/** 建一个锁文件，返回放掉它的凭据；已经有了返回 null。 */
async function create(path: string): Promise<WarehouseLock | null> {
  const token = randomBytes(6).toString('hex')
  const body: LockBody = { pid: process.pid, host: hostname(), startedAt: Date.now(), token }
  const temporary = `${path}.${process.pid}.${token}.new`
  try {
    await writeNew(temporary, JSON.stringify(body))
    if (!(await place(temporary, path))) return null
  } finally {
    await rm(temporary, { force: true }).catch(() => {})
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

/** 读到的一份锁文件：内容（读不懂是 null）、修改时间，和这一份的编号（由 token 算出来；没有 token 的用文件号、修改时间与内容算）。 */
type Seen = { body: LockBody | null; mtimeMs: number; id: string }

async function look(path: string): Promise<Seen | null> {
  try {
    const { ino, mtimeMs } = await stat(path)
    const text = await readFile(path, 'utf8')
    const body = parse(text)
    const only = body?.token ?? `${ino}/${mtimeMs}/${text}`
    return { body, mtimeMs, id: createHash('sha256').update(only).digest('hex').slice(0, 16) }
  } catch (error) {
    if (codeOf(error) === 'ENOENT') return null
    throw error
  }
}

const isStale = ({ body, mtimeMs }: Seen): boolean =>
  body
    ? body.host === hostname() && (!alive(body.pid) || abandoned.has(body.token ?? ''))
    : Date.now() - mtimeMs > UNREADABLE_STALE_MS

/** 移走判定为旧的那一份：先抢移走它的权利，再看一眼还是它，才删。别人正在移走，返回 false。 */
async function clear(path: string, old: Seen, log?: (message: string) => void): Promise<boolean> {
  const right = await acquireLock(`${path}.${old.id}`)
  if (!right) return false
  try {
    if ((await look(path))?.id !== old.id) return true
    log?.(`仓库的写入锁是上次留下的（pid ${old.body?.pid ?? '不明'}），接管：${path}`)
    await rm(path, { force: true })
    return true
  } finally {
    // 旧锁已经移走的话，它清不掉也不碍事；没移走的话它记在 abandoned 里，下一次照样抢得到。
    await right.release().catch(() => {})
  }
}

/** 拿锁；被别的活进程占着、或锁文件一时被占用，返回 null。磁盘不支持硬链接抛 NoHardLinksError。 */
export async function acquireLock(path: string, log?: (message: string) => void): Promise<WarehouseLock | null> {
  const lock = await create(path)
  if (lock) return lock
  try {
    const held = await look(path)
    if (held && !(isStale(held) && (await clear(path, held, log)))) return null
  } catch (error) {
    if (busy(error)) return null
    throw error
  }
  return create(path)
}
