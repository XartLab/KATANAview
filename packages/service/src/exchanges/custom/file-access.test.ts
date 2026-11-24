// SPDX-License-Identifier: AGPL-3.0-only
// 本地文件源的 dir 能不能给（#2262 的审查）：拿 path.win32 与 path.posix 的规则在任何系统上验，同类绕过一起查：
// 大小写、..、正反斜杠、尾随的点与空格、UNC 与设备路径、没有盘符、符号链接（real 模拟解开后的样子）。真文件系统上的验证在 files.test.ts。
import { posix, win32 } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import { hasFileExtension, hiddenPart, unsafeDir, type DirPolicy } from './file-access.ts'

const windows = (links: Record<string, string> = {}): DirPolicy => ({
  path: win32,
  real: (path) => links[path] ?? null,
  home: 'C:\\Users\\Alice',
  protectedDirs: ['C:\\Users\\Alice\\AppData\\Roaming\\katana\\trading'],
  deniedDirs: ['C:\\Users\\Alice\\AppData', 'C:\\Windows', 'C:\\ProgramData'],
  allowedDirs: ['C:\\Users\\Alice\\AppData\\Local\\Temp'],
})

const linux = (links: Record<string, string> = {}): DirPolicy => ({
  path: posix,
  real: (path) => links[path] ?? null,
  home: '/home/alice',
  protectedDirs: ['/srv/katana-data'],
  deniedDirs: ['/etc', '/proc', '/sys', '/dev', '/boot', '/root'],
  allowedDirs: ['/tmp'],
})

describe('dir 的规则（Windows）', () => {
  const reason = (dir: string, links?: Record<string, string>) => unsafeDir(dir, windows(links))

  it('主目录：大小写、正反斜杠、..、尾随的点与空格、末尾的分隔符都认得出', () => {
    for (const dir of [
      'C:\\Users\\Alice',
      'c:\\users\\alice',
      'C:/Users/Alice',
      'C:\\USERS\\ALICE\\',
      'C:\\Users\\Alice.',
      'C:\\Users\\Alice ',
      'C:\\Users\\Alice. .',
      'C:\\Users\\Bob\\..\\ALICE',
      'c:/users/bob/../alice/./',
    ])
      expect(reason(dir), dir).toBe('home')
  })

  it('主目录的上级与根目录', () => {
    for (const dir of ['C:\\Users', 'c:\\USERS', 'C:\\Users.', 'C:/users/'])
      expect(reason(dir), dir).toBe('home_parent')
    for (const dir of ['C:\\', 'c:/', 'C:\\Users\\..']) expect(reason(dir), dir).toBe('root')
  })

  it('不以盘符开头的不收：UNC（含本机的管理共享）、设备路径、只写 \\ 的、C:foo、相对路径', () => {
    for (const dir of [
      '\\\\server\\share\\data',
      '//server/share/data',
      '\\\\localhost\\C$\\Users\\Alice',
      '\\\\?\\C:\\Users\\Alice',
      '\\\\.\\C:\\Users\\Alice',
      '\\Users\\Alice',
      '/Users/Alice',
      'C:Users\\Alice',
      '.',
      '..',
      '~\\data',
      'data',
    ])
      expect(reason(dir), dir).toBe('relative')
  })

  it('应用数据目录（服务的数据目录与它的上级、AppData）、系统目录、点开头的目录；系统临时目录放行', () => {
    expect(reason('c:\\users\\alice\\appdata\\roaming')).toBe('app_data')
    expect(reason('C:\\Users\\Alice\\AppData\\Roaming\\katana')).toBe('app_data')
    expect(reason('C:\\Users\\Alice\\AppData\\Roaming\\katana\\trading\\secrets')).toBe('app_data')
    expect(reason('C:\\Users\\Alice\\AppData\\Local\\Temp\\katana-files-1')).toBeNull()
    expect(reason('c:\\windows\\system32')).toBe('system')
    expect(reason('C:\\ProgramData\\x')).toBe('system')
    expect(reason('C:\\Users\\Alice\\.ssh')).toBe('hidden')
    expect(reason('D:\\data\\.git\\objects')).toBe('hidden')
    expect(reason('D:\\market')).toBeNull()
    expect(reason('C:\\Users\\Alice\\market-data')).toBeNull()
  })

  it('先解开链接再判：指向主目录、它的上级、AppData 的链接都绕不过', () => {
    expect(reason('D:\\link', { 'D:\\link': 'C:\\Users\\Alice' })).toBe('home')
    expect(reason('D:\\LINK', { 'D:\\LINK': 'c:\\users' })).toBe('home_parent')
    expect(reason('D:\\link', { 'D:\\link': 'C:\\Users\\Alice\\AppData\\Local' })).toBe('app_data')
    expect(reason('D:\\link', { 'D:\\link': 'D:\\market' })).toBeNull()
  })
})

describe('dir 的规则（POSIX）', () => {
  const reason = (dir: string, links?: Record<string, string>) => unsafeDir(dir, linux(links))

  it('根、主目录、上级、系统目录、服务的数据目录、点开头的、相对路径', () => {
    expect(reason('/')).toBe('root')
    expect(reason('/etc/..')).toBe('root')
    expect(reason('/home/alice/')).toBe('home')
    expect(reason('/home/bob/../alice')).toBe('home')
    expect(reason('/home')).toBe('home_parent')
    expect(reason('/etc/ssl')).toBe('system')
    expect(reason('/proc/self')).toBe('system')
    expect(reason('/srv')).toBe('app_data')
    expect(reason('/srv/katana-data/data-sources')).toBe('app_data')
    expect(reason('/home/alice/.aws')).toBe('hidden')
    expect(reason('/home/alice/.config/x')).toBe('hidden')
    for (const dir of ['data', './data', '~/data', '..']) expect(reason(dir), dir).toBe('relative')
    expect(reason('/data/link', { '/data/link': '/home/alice' })).toBe('home')
    expect(reason('/home/alice/market-data')).toBeNull()
  })
})

describe('文件', () => {
  it('扩展名对上格式，不分大小写', () => {
    expect(hasFileExtension('BTC.csv', 'csv')).toBe(true)
    expect(hasFileExtension('BTC.TSV', 'csv')).toBe(true)
    expect(hasFileExtension('BTC.trades.dbn.zst', 'dbn')).toBe(true)
    expect(hasFileExtension('BTC.Parquet', 'parquet')).toBe(true)
    expect(hasFileExtension('id_rsa', 'csv')).toBe(false)
    expect(hasFileExtension('BTC.csv', 'dbn')).toBe(false)
    expect(hasFileExtension('BTC.zst', 'dbn')).toBe(false)
  })

  it('点开头的一段', () => {
    expect(hiddenPart('bars/.cache/BTC.csv', posix)).toBe('.cache')
    expect(hiddenPart('bars\\.cache\\BTC.csv', win32)).toBe('.cache')
    expect(hiddenPart('.BTC.csv', posix)).toBe('.BTC.csv')
    expect(hiddenPart('bars/BTC.csv', posix)).toBeNull()
  })
})
