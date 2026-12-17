// SPDX-License-Identifier: AGPL-3.0-only
// 合并工具单测用的临时仓库（#1346）：在系统临时目录里 git init，不依赖网络和真的远端。
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

const ENV = {
  ...process.env,
  LC_ALL: 'C',
  GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@example.com',
  GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@example.com',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_SYSTEM: '/dev/null',
}

export function run(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', env: ENV, stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

export function write(cwd: string, file: string, text: string) {
  mkdirSync(dirname(join(cwd, file)), { recursive: true })
  writeFileSync(join(cwd, file), text)
}

export function read(cwd: string, file: string): string {
  return readFileSync(join(cwd, file), 'utf8')
}

export function commitAll(cwd: string, message: string) {
  run(cwd, 'add', '-A')
  run(cwd, 'commit', '-q', '-m', message)
}

export function tempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), `${prefix}-`))
}

export function removeDir(dir: string) {
  rmSync(dir, { recursive: true, force: true })
}

// 被测工具自己启动的 git 不经过 run 的 ENV；身份和换行设置只落到临时仓库，不能依赖或修改宿主的全局配置。
// 宿主的 core.autocrlf=true 会让被测工具检出 CRLF、改掉文件内容，所以在这里关掉。
function setTestConfig(dir: string) {
  run(dir, 'config', '--local', 'user.name', ENV.GIT_AUTHOR_NAME)
  run(dir, 'config', '--local', 'user.email', ENV.GIT_AUTHOR_EMAIL)
  run(dir, 'config', '--local', 'core.autocrlf', 'false')
}

export function initRepo(dir: string, files: Record<string, string>) {
  mkdirSync(dir, { recursive: true })
  run(dir, 'init', '-q', '-b', 'main')
  setTestConfig(dir)
  for (const [file, text] of Object.entries(files)) write(dir, file, text)
  commitAll(dir, 'base')
}

/** 造一个「远端」加一个克隆：远端里用 refs/pull/N/head 放各 PR 的头，跟 GitHub 一样。 */
export function initOriginAndClone(root: string, files: Record<string, string>) {
  const origin = join(root, 'origin')
  const work = join(root, 'work')
  initRepo(origin, files)
  run(root, '-c', 'core.autocrlf=false', 'clone', '-q', origin, work)
  setTestConfig(work)
  return { origin, work }
}

/** 在远端从 main 起一条分支改一些文件，把它的头登记成 refs/pull/<n>/head。 */
export function addPr(origin: string, n: number, files: Record<string, string>) {
  run(origin, 'switch', '-q', '-c', `pr${n}`, 'main')
  for (const [file, text] of Object.entries(files)) write(origin, file, text)
  commitAll(origin, `pr ${n}`)
  run(origin, 'update-ref', `refs/pull/${n}/head`, 'HEAD')
  run(origin, 'switch', '-q', 'main')
}
