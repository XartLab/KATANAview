// SPDX-License-Identifier: AGPL-3.0-only
// 本地文件源（#2258 第 5 步）能读什么：dir 圈进来的目录能不能给，以及目录里一个文件能不能读。
// 保存时（config.ts）与每次读文件时（files.ts）判同一套；读时是权威：保存之后目录、链接都可能变。
//
// 比较一律先解开符号链接（realpathSync.native：Windows 上得到磁盘上的真实大小写、去掉尾随的点与空格，macOS 上同样是真实大小写），
// 再用 path.relative 判包含（Windows 的 path.win32.relative 不分大小写），不拼字符串比较。
// 来由：#2262 的独立审查（2026-11-23）指出原先用 === 与 startsWith 比、且用的是不改大小写的 realpathSync（JS 版），
// Windows 上 dir 写成 c:/users/administrator 就绕过了主目录的防护。
//
// dir 拦哪些（UnsafeDir）：
// - relative：不是绝对路径。. 与 .. 会按服务的工作目录解析，~ 不展开。Windows 上还要以盘符开头：
//   \\server\share（UNC）、\\?\ 与 \\.\（设备路径）、只写 \ 的、C:foo 都不收。UNC 在判断时解路径就会去连那台机器，
//   Windows 会带上本机账号的 NTLM 凭据；\\localhost\C$\… 这类管理共享还会绕开按路径的比较。
// - root、home、home_parent：根目录（整台机器）、主目录本身（密钥、浏览器资料、各种令牌）、主目录的上级（如 /home，带着别的用户）。
// - app_data：应用数据目录：本服务的数据目录（服务的配置、令牌文件；桌面版的保险箱在它旁边）本身、里面与它的上级，
//   Windows 的 %USERPROFILE%\AppData（浏览器资料、各应用的令牌；系统临时目录 os.tmpdir() 常在它下面，放行），macOS 的 ~/Library（钥匙串、各应用的资料）。
// - system：系统目录（POSIX 的 /etc、/proc、/sys、/dev、/boot、/root；Windows 的系统目录与 ProgramData）：放系统配置、口令与内核接口。
// - hidden：路径里有点开头的目录：~/.ssh、~/.aws、~/.config、~/.gnupg、~/.kube 这类放密钥与配置的地方（Linux 的 ~/.config、~/.local 也是应用数据目录）。
// 名单再长也列不全，所以读文件时还要：扩展名对上格式（FILE_EXTENSIONS，挡掉 id_rsa、credentials 这类没有扩展名的密钥文件），
// 解开链接后目录里的那一段也不许有点开头的目录。

import { realpathSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { posix, win32, type PlatformPath } from 'node:path'

/** 这台机器的路径规则。 */
const nativePath: PlatformPath = process.platform === 'win32' ? win32 : posix

export type UnsafeDir = 'relative' | 'root' | 'home' | 'home_parent' | 'app_data' | 'system' | 'hidden'

export type DirPolicy = {
  /** 按哪个平台的路径规则算（测试里可以拿 path.win32 在别的系统上验 Windows 的规则）。 */
  path: PlatformPath
  /** 解开符号链接后的路径；不存在或读不了是 null（按字面算）。 */
  real: (path: string) => string | null
  home: string
  /** 本身、里面、上级都不许的目录（本服务的数据目录）。 */
  protectedDirs: readonly string[]
  /** 本身与里面不许的目录（系统目录、AppData、Library）。 */
  deniedDirs: readonly string[]
  /** deniedDirs 里放行的目录（系统临时目录）。 */
  allowedDirs: readonly string[]
}

const realOrNull = (path: string): string | null => {
  try {
    return realpathSync.native(path)
  } catch {
    return null
  }
}

const POSIX_SYSTEM_DIRS = ['/etc', '/private/etc', '/proc', '/sys', '/dev', '/boot', '/root']

/** 这台机器上的规则；protectedDirs 是本服务的数据目录（没有数据目录时是空的）。 */
export function localDirPolicy(protectedDirs: readonly string[] = []): DirPolicy {
  const home = homedir()
  const env = process.env
  const deniedDirs =
    process.platform === 'win32'
      ? [
          nativePath.join(home, 'AppData'),
          env.SystemRoot ?? env.windir ?? 'C:\\Windows',
          env.ProgramData ?? 'C:\\ProgramData',
        ]
      : process.platform === 'darwin'
        ? [nativePath.join(home, 'Library'), ...POSIX_SYSTEM_DIRS]
        : POSIX_SYSTEM_DIRS
  return { path: nativePath, real: realOrNull, home, protectedDirs, deniedDirs, allowedDirs: [tmpdir()] }
}

/** Windows 的绝对路径：盘符加分隔符开头。别的写法（UNC、设备路径、\x、C:x）都不算。 */
const WINDOWS_ABSOLUTE = /^[A-Za-z]:[\\/]/

const isWindows = (path: PlatformPath) => path.sep === '\\'

/** Windows 会去掉每一段末尾的点与空格（C:\Users\me. 就是 C:\Users\me）；路径不存在、解不开时按字面算，也照这样规整。 */
function trimSegments(value: string, path: PlatformPath): string {
  if (!isWindows(path)) return value
  const { root } = path.parse(value)
  const parts = value
    .slice(root.length)
    .split('\\')
    .map((part) => {
      const trimmed = part.replace(/[. ]+$/, '')
      return trimmed === '' ? part : trimmed
    })
  return root + parts.join('\\')
}

/** child 是不是 parent 本身或在它里面（Windows 上不分大小写，跨盘不算）。 */
export function within(parent: string, child: string, path: PlatformPath = nativePath): boolean {
  const rel = path.relative(parent, child)
  return rel === '' || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${path.sep}`))
}

/** dir 为什么不能给；能给是 null。 */
export function unsafeDir(input: string, policy: DirPolicy): UnsafeDir | null {
  const { path } = policy
  if (isWindows(path) ? !WINDOWS_ABSOLUTE.test(input) : !input.startsWith('/')) return 'relative'
  const canonical = (value: string) => {
    const resolved = path.resolve(value)
    return trimSegments(policy.real(resolved) ?? resolved, path)
  }
  const dir = canonical(input)
  const home = canonical(policy.home)
  if (path.relative(path.parse(dir).root, dir) === '') return 'root'
  if (path.relative(home, dir) === '') return 'home'
  if (within(dir, home, path)) return 'home_parent'
  if (policy.protectedDirs.map(canonical).some((data) => within(data, dir, path) || within(dir, data, path)))
    return 'app_data'
  const denied = policy.deniedDirs.map(canonical).find((parent) => within(parent, dir, path))
  if (denied && !policy.allowedDirs.map(canonical).some((allowed) => within(allowed, dir, path)))
    return within(path.join(home, 'AppData'), dir, path) || within(path.join(home, 'Library'), dir, path)
      ? 'app_data'
      : 'system'
  if (hiddenPart(dir.slice(path.parse(dir).root.length), path)) return 'hidden'
  return null
}

/** 一段相对路径里点开头的那一段（. 与 .. 也算）；没有是 null。 */
export function hiddenPart(relative: string, path: PlatformPath = nativePath): string | null {
  return relative.split(isWindows(path) ? /[\\/]/ : '/').find((part) => part.startsWith('.')) ?? null
}

/**
 * 每种格式的文件名要以什么结尾（不分大小写）：Databento 的 .dbn 与 zstd 压缩的 .dbn.zst（databento.com/docs 的 DBN 编码页，2026-11-21 读，同 dbn-read.ts）、
 * Apache Parquet 的 .parquet、逗号分隔的 .csv 与制表符分隔的 .tsv。只认这些，免得 dir 里没有扩展名的密钥文件（id_rsa、credentials）被当 csv 读出来。
 */
export const FILE_EXTENSIONS = {
  dbn: ['.dbn', '.dbn.zst'],
  parquet: ['.parquet'],
  csv: ['.csv', '.tsv'],
} as const satisfies Record<string, readonly string[]>

export type FileFormat = keyof typeof FILE_EXTENSIONS

export const hasFileExtension = (name: string, format: FileFormat): boolean =>
  FILE_EXTENSIONS[format].some((extension) => name.toLowerCase().endsWith(extension))
