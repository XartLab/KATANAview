// SPDX-License-Identifier: AGPL-3.0-only
// vipdoc 路径的校验与记录文件的读取：不存在、不是文件夹、不像 vipdoc、没权限都带原因；通达信安装目录往里走一层；坏文件报出来。
import { WireError } from '@katanaview/market/wire/protocol'
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { dayRecord, writeRecords } from './test-support.ts'
import { PathProblem, resolveVipdoc, withRecords } from './vipdoc.ts'

const posix = process.platform !== 'win32'
let folder: string
afterEach(async () => {
  await chmod(join(folder, 'locked'), 0o755).catch(() => {})
  await rm(folder, { recursive: true, force: true })
})
const make = async () => (folder = await mkdtemp(join(tmpdir(), 'tdx-vipdoc-')))

const problem = async (input: string) => {
  const error = await resolveVipdoc(input).catch((caught: unknown) => caught)
  expect(error).toBeInstanceOf(PathProblem)
  return error as PathProblem
}

describe('resolveVipdoc', () => {
  it('有 sh|sz|bj 下 lday 的文件夹就是 vipdoc', async () => {
    const root = join(await make(), 'vipdoc')
    await mkdir(join(root, 'sz', 'lday'), { recursive: true })
    expect(await resolveVipdoc(root)).toBe(root)
    expect(await resolveVipdoc(`  ${root}  `)).toBe(root)
  })

  it('填的是通达信安装目录（里面有 vipdoc）：往里走一层', async () => {
    const install = await make()
    const root = join(install, 'vipdoc')
    await mkdir(join(root, 'sh', 'lday'), { recursive: true })
    expect(await resolveVipdoc(install)).toBe(root)
  })

  it('不存在 / 是文件 / 不是绝对路径 / 空：各有各的类', async () => {
    const base = await make()
    expect((await problem(join(base, 'nope'))).code).toBe('not_found')
    await writeFile(join(base, 'file'), 'x')
    expect((await problem(join(base, 'file'))).code).toBe('not_found')
    expect((await problem('vipdoc')).code).toBe('invalid')
    expect((await problem('   ')).code).toBe('invalid')
  })

  it('空文件夹、没有 lday：不像 vipdoc，原因里提到盘后数据下载', async () => {
    const base = await make()
    const error = await problem(base)
    expect(error.code).toBe('not_vipdoc')
    expect(error.text.message).toContain('盘后数据下载')
  })

  // Windows 上 chmod 只切换只读属性，去不掉目录的读权限，造不出「没权限」：只在 POSIX 上测（root 读得了一切，也跳过）。
  it.skipIf(!posix || process.getuid?.() === 0)('没有读权限：permission', async () => {
    const base = await make()
    await mkdir(join(base, 'locked'))
    await chmod(join(base, 'locked'), 0o000)
    expect((await problem(join(base, 'locked'))).code).toBe('permission')
  })
})

describe('withRecords', () => {
  it('按下标读区间的原始字节', async () => {
    const root = await make()
    await writeRecords(root, 'a.day', [
      dayRecord(20240101, [1, 1, 1, 1], 0, 1),
      dayRecord(20240102, [2, 2, 2, 2], 0, 2),
      dayRecord(20240103, [3, 3, 3, 3], 0, 3),
    ])
    const dates = await withRecords(join(root, 'a.day'), async (records) => {
      const rest = await records.read(1, 3)
      return [records.count, rest.readUInt32LE(0), rest.readUInt32LE(32)]
    })
    expect(dates).toEqual([3, 20240102, 20240103])
  })

  it('长度不是 32 的整数倍：报文件名与可能的原因，不读半条', async () => {
    const root = await make()
    await writeFile(join(root, 'b.day'), Buffer.concat([dayRecord(20240101, [1, 1, 1, 1], 0, 1), Buffer.alloc(10)]))
    const error = await withRecords(join(root, 'b.day'), async () => 0).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(WireError)
    expect((error as WireError).code).toBe('source_error')
    expect((error as WireError).message).toContain('b.day')
    expect((error as WireError).message).toContain('不是 32 的整数倍')
    expect((error as WireError).reason?.code).toBe('error')
  })

  it('没有这个文件：not_found，带文件名', async () => {
    const root = await make()
    const error = await withRecords(join(root, 'nope.day'), async () => 0).catch((caught: unknown) => caught)
    expect((error as WireError).code).toBe('not_found')
    expect((error as WireError).message).toContain('nope.day')
  })
})
