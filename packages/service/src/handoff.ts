// SPDX-License-Identifier: AGPL-3.0-only
// 开发模式下，独立起的服务把「地址 + token」交给开发服务器的办法（决策记录 0020：开发时服务单独起，开发服务器从服务拿端口与 token）。
// 做法：服务监听成功后写一个只有当前用户读得了的 JSON 文件，开发服务器的插件（scripts/service-handoff-plugin.ts）读它，
// 在同源的 /__katana/service 上交给页面。token 因此从不出现在命令行参数、环境变量、URL 与日志里。
// 桌面外壳不走这条路：它用 utilityProcess 的私有消息通道把 token 交给服务，再经预加载脚本交给页面（packages/desktop）。
//
// 文件放哪：XDG_RUNTIME_DIR（Linux 上本来就是 0700、只属于用户）；没有就放 <临时目录>/katana-console-<用户>，目录 0700。
// 读之前和写之前都检查：不是符号链接、属于当前用户、没有组与其他人的权限；不对就报错，不替别人"修"权限。Windows 没有这套权限位，
// 靠临时目录本来就在用户目录下。KATANA_SERVICE_HANDOFF 能指定别的路径（几个工作副本同时开发时各用各的）。

import { randomBytes } from 'node:crypto'
import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir, userInfo } from 'node:os'
import { dirname, join } from 'node:path'

// dataDir：这个服务用的数据目录（没给 KATANA_DATA_DIR 就没有）。katana-pack dev 靠它把包装进跑着的那个服务读的目录（#2272），
// 不再按各自的默认值猜；目录不是秘密，token 才是，文件权限不变。
export type Handoff = { url: string; token: string; pid: number; dataDir?: string }

const FILE_NAME = 'service.json'

/** 当前用户的标识：POSIX 用 uid，Windows 用用户名（只用来给目录起名）。 */
const userKey = () =>
  typeof process.getuid === 'function' ? String(process.getuid()) : userInfo().username.replace(/\W/g, '_')

export function handoffPath(env: NodeJS.ProcessEnv = process.env): string {
  if (env.KATANA_SERVICE_HANDOFF) return env.KATANA_SERVICE_HANDOFF
  if (env.XDG_RUNTIME_DIR) return join(env.XDG_RUNTIME_DIR, 'katana-console', FILE_NAME)
  return join(tmpdir(), `katana-console-${userKey()}`, FILE_NAME)
}

const posix = process.platform !== 'win32'

/** 路径上的东西是不是只属于当前用户：不是符号链接、uid 对、组与其他人没有任何权限。 */
async function assertPrivate(path: string, kind: 'dir' | 'file'): Promise<void> {
  if (!posix) return
  const info = await lstat(path)
  if (info.isSymbolicLink() || (kind === 'dir' ? !info.isDirectory() : !info.isFile()))
    throw new Error(`${path} 不是普通${kind === 'dir' ? '目录' : '文件'}（符号链接也不行）`)
  if (typeof process.getuid === 'function' && info.uid !== process.getuid()) throw new Error(`${path} 不属于当前用户`)
  if ((info.mode & 0o077) !== 0)
    throw new Error(`${path} 的权限太宽（${(info.mode & 0o777).toString(8)}），应当只有当前用户可读写`)
}

export async function writeHandoff(path: string, handoff: Handoff): Promise<void> {
  const directory = dirname(path)
  await mkdir(directory, { recursive: true, mode: 0o700 })
  await assertPrivate(directory, 'dir')
  // 先写临时文件再改名：读的一边永远看不到写了一半的文件。临时文件用 wx，已经有同名的（被人占位）就失败。
  const temporary = join(directory, `${FILE_NAME}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`)
  await writeFile(temporary, JSON.stringify(handoff), { mode: 0o600, flag: 'wx' })
  await rename(temporary, path)
}

const isHandoff = (value: unknown): value is Handoff => {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return (
    typeof record.url === 'string' &&
    typeof record.token === 'string' &&
    Number.isInteger(record.pid) &&
    (record.dataDir === undefined || typeof record.dataDir === 'string')
  )
}

/** 读交接文件；没有（服务没起）回 null，权限不对或内容坏了抛错。 */
export async function readHandoff(path: string): Promise<Handoff | null> {
  try {
    await assertPrivate(dirname(path), 'dir')
    await assertPrivate(path, 'file')
    const parsed: unknown = JSON.parse(await readFile(path, 'utf8'))
    if (!isHandoff(parsed)) throw new Error(`${path} 的内容不是交接文件`)
    return parsed
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

/** 退出时删：只删自己写的那一份（token 对得上），别把后起的另一个服务的文件删了。 */
export async function removeHandoff(path: string, token: string): Promise<void> {
  const current = await readHandoff(path).catch(() => null)
  if (current?.token === token) await rm(path, { force: true })
}
