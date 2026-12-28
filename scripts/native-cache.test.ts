// SPDX-License-Identifier: AGPL-3.0-only
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vite-plus/test'
import { buildKey, ensureNative } from '../packages/data-engine/scripts/native-cache.mjs'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function trees() {
  const dir = mkdtempSync(join(tmpdir(), 'katana-native-'))
  dirs.push(dir)
  const cache = join(dir, 'cache')
  const a = join(dir, 'a'),
    b = join(dir, 'b')
  for (const root of [a, b]) {
    mkdirSync(join(root, 'src', 'ashare'), { recursive: true })
    for (const file of ['Cargo.toml', 'Cargo.lock', 'build.rs', 'src/ashare/market.rs'])
      writeFileSync(join(root, file), file)
  }
  const build = vi.fn((root: string) => {
    const file = join(root, 'library')
    writeFileSync(file, readFileSync(join(root, 'src/ashare/market.rs')))
    return file
  })
  const native = (root: string) => join(root, 'native', `data-engine.${process.platform}-${process.arch}.node`)
  return { a, b, cache, build, native }
}

it('新工作树安装时不冷编，两个入口并发只编一次，损坏的副本不能污染共享产物', async () => {
  const { a, b, cache, build, native } = trees()
  await ensureNative(a, { cache, build, warmOnly: true })
  expect(existsSync(native(a))).toBe(false)
  await Promise.all([a, b].map((root) => ensureNative(root, { cache, build })))
  expect(build).toHaveBeenCalledTimes(1)
  expect(readFileSync(native(b), 'utf8')).toBe('src/ashare/market.rs')
  writeFileSync(native(b), '破损')
  await ensureNative(b, { cache, build, warmOnly: true })
  expect(readFileSync(native(b))).toEqual(readFileSync(native(a)))
  expect(build).toHaveBeenCalledTimes(1)
  writeFileSync(join(cache, buildKey(a) + '.node'), '损坏')
  await ensureNative(b, { cache, build })
  expect(build).toHaveBeenCalledTimes(2)
})

it('构建输入按内容识别，改 TypeScript 不重编，切回旧版本仍能复用', async () => {
  const { a, cache, build, native } = trees()
  const run = () => ensureNative(a, { cache, build })
  await run()
  const key = buildKey(a)
  writeFileSync(join(a, 'src/index.ts'), '导出声明')
  expect(buildKey(a)).toBe(key)
  for (const file of ['Cargo.toml', 'Cargo.lock', 'build.rs', 'src/ashare/market.rs']) {
    writeFileSync(join(a, file), '变动')
    expect(buildKey(a)).not.toBe(key)
    writeFileSync(join(a, file), file)
  }
  writeFileSync(join(a, 'src/ashare/market.rs'), '新版本')
  await run()
  expect(readFileSync(native(a), 'utf8')).toBe('新版本')
  writeFileSync(join(a, 'src/ashare/market.rs'), 'src/ashare/market.rs')
  await run()
  expect(readFileSync(native(a), 'utf8')).toBe('src/ashare/market.rs')
  expect(build).toHaveBeenCalledTimes(2)
})

it('编译失败或构建期间改变输入，拒绝发布并释放锁', async () => {
  const { a, cache, build, native } = trees()
  await expect(
    ensureNative(a, {
      cache,
      build: () => {
        throw new Error('cargo failed')
      },
    }),
  ).rejects.toThrow('cargo failed')
  await expect(
    ensureNative(a, {
      cache,
      build: () => {
        writeFileSync(join(a, 'build.rs'), '更新')
        return build(a)
      },
    }),
  ).rejects.toThrow('原生源码发生变化')
  expect(existsSync(native(a))).toBe(false)
  await ensureNative(a, { cache, build })
  expect(existsSync(native(a))).toBe(true)
})
