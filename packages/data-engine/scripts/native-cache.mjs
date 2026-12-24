// SPDX-License-Identifier: AGPL-3.0-only
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const digest = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')

export function buildKey(root, env = process.env) {
  // N-API 8 不依赖 Node 小版本。只纳入原生构建输入，切分支和改 TS 不应重编。
  const hash = createHash('sha256')
  hash.update(
    JSON.stringify([
      process.platform,
      process.arch,
      'release/node',
      env.RUSTFLAGS,
      env.CARGO_ENCODED_RUSTFLAGS,
      env.RUSTUP_TOOLCHAIN,
      env.CARGO_BUILD_TARGET,
    ]),
  )
  const inputs = [
    'Cargo.toml',
    'Cargo.lock',
    'build.rs',
    ...readdirSync(join(root, 'src'), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.rs'))
      .map((entry) => relative(root, join(entry.parentPath, entry.name)))
      .sort(),
  ]
  for (const file of inputs) hash.update(JSON.stringify([file, digest(join(root, file))]))
  return hash.digest('hex')
}

export function cacheRoot(root) {
  const git = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {
    cwd: root,
    encoding: 'utf8',
  })
  return git.status === 0 ? join(git.stdout.trim(), 'katana-native') : join(root, 'target', 'katana-native')
}

function copy(source, target) {
  const tmp = target + '.' + randomUUID() + '.node'
  try {
    copyFileSync(source, tmp)
    renameSync(tmp, target)
  } finally {
    rmSync(tmp, { force: true })
  }
}

// Cargo 的动态库输出名固定，跨工作树要把构建和取出产物放在同一把锁里。
// 先写完整属主再原子建硬链接。进程中断留下的锁只在确认原进程已退出时回收。
async function lock(cache) {
  const path = join(cache, 'build.lock')
  const owner = join(cache, randomUUID())
  writeFileSync(owner, String(process.pid))
  try {
    for (;;) {
      try {
        linkSync(owner, path)
        return () => rmSync(path, { force: true })
      } catch (error) {
        if (error.code !== 'EEXIST') throw error
      }
      try {
        const pid = Number(readFileSync(path, 'utf8'))
        process.kill(pid, 0)
      } catch (error) {
        if (error.code === 'ENOENT') continue
        if (error.code !== 'ESRCH') throw error
        rmSync(path, { force: true })
        continue
      }
      // 构建通常要几分钟；每秒只查一次锁，避免忙等。
      await sleep(1000)
    }
  } finally {
    rmSync(owner, { force: true })
  }
}

function compile(root, cache) {
  const target = join(cache, 'target')
  const lib = {
    linux: 'libkatana_data_engine.so',
    darwin: 'libkatana_data_engine.dylib',
    win32: 'katana_data_engine.dll',
  }[process.platform]
  if (!lib) throw new Error('不支持的原生平台 ' + process.platform)
  execFileSync('cargo', ['build', '--release', '--locked', '--features', 'node', '--target-dir', target], {
    cwd: root,
    stdio: 'inherit',
  })
  return join(target, process.env.CARGO_BUILD_TARGET ?? '', 'release', lib)
}

export async function ensureNative(
  root,
  { cache = cacheRoot(root), build = compile, warmOnly = false, force = false } = {},
) {
  root = resolve(root)
  const name = 'data-engine.' + process.platform + '-' + process.arch + '.node'
  const target = join(root, 'native', name)
  mkdirSync(cache, { recursive: true })
  mkdirSync(join(root, 'native'), { recursive: true })
  const unlock = await lock(cache)
  try {
    const key = buildKey(root)
    const binary = join(cache, key + '.node')
    const checksum = join(cache, key + '.sha256')
    const expected = existsSync(checksum) && readFileSync(checksum, 'utf8')
    if (!force && expected && existsSync(binary) && digest(binary) === expected) {
      if (existsSync(target) && digest(target) === expected) return '就绪'
      copy(binary, target)
      return '复用'
    }
    if (warmOnly) return '等待首次开发或测试'
    const built = build(root, cache)
    if (key !== buildKey(root)) throw new Error('构建期间原生源码发生变化，拒绝缓存此次产物')
    copy(built, binary)
    const actual = digest(binary)
    writeFileSync(checksum, actual)
    if (!existsSync(target) || digest(target) !== actual) copy(binary, target)
    return '编译'
  } finally {
    unlock()
  }
}
