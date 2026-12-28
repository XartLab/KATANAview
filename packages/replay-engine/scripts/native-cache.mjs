// SPDX-License-Identifier: AGPL-3.0-only
// 内容哈希原生缓存（与 packages/data-engine/scripts/native-cache.mjs 同构）：
// 只纳入 Rust 原生构建输入（Cargo.toml、可选 Cargo.lock、build.rs、src/**/*.rs），切分支或改 TS 不触发重编。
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
  const hash = createHash('sha256')
  hash.update(
    JSON.stringify([
      'replay-engine',
      process.platform,
      process.arch,
      'release/node',
      env.RUSTFLAGS,
      env.CARGO_ENCODED_RUSTFLAGS,
      env.RUSTUP_TOOLCHAIN,
      env.CARGO_BUILD_TARGET,
    ]),
  )
  const inputs = ['Cargo.toml']
  if (existsSync(join(root, 'Cargo.lock'))) inputs.push('Cargo.lock')
  if (existsSync(join(root, 'build.rs'))) inputs.push('build.rs')
  inputs.push(
    ...readdirSync(join(root, 'src'), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.rs'))
      .map((entry) => relative(root, join(entry.parentPath, entry.name)))
      .sort(),
  )
  for (const file of inputs) hash.update(JSON.stringify([file, digest(join(root, file))]))
  return hash.digest('hex')
}

export function cacheRoot(root) {
  const git = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {
    cwd: root,
    encoding: 'utf8',
  })
  return git.status === 0
    ? join(git.stdout.trim(), 'katana-replay-native')
    : join(root, 'target', 'katana-replay-native')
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
      await sleep(1000)
    }
  } finally {
    rmSync(owner, { force: true })
  }
}

function compile(root, cache) {
  const target = join(cache, 'target')
  const lib = {
    linux: 'libkatana_replay_engine.so',
    darwin: 'libkatana_replay_engine.dylib',
    win32: 'katana_replay_engine.dll',
  }[process.platform]
  if (!lib) throw new Error('不支持的原生平台 ' + process.platform)
  const args = ['build', '--release', '--features', 'node', '--target-dir', target]
  if (existsSync(join(root, 'Cargo.lock'))) args.splice(2, 0, '--locked')
  execFileSync('cargo', args, { cwd: root, stdio: 'inherit' })
  return join(target, process.env.CARGO_BUILD_TARGET ?? '', 'release', lib)
}

export async function ensureNative(
  root,
  { cache = cacheRoot(root), build = compile, warmOnly = false, force = false } = {},
) {
  root = resolve(root)
  const name = 'replay-engine.' + process.platform + '-' + process.arch + '.node'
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
