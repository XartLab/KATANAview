// SPDX-License-Identifier: AGPL-3.0-only
// DCO 自动签名钩子与它的安装脚本（#2234）：在系统临时目录里 git init，不碰宿主的 git 配置。
import { spawnSync } from 'node:child_process'
import { statSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'
import { installGitHooks } from './install-git-hooks.mjs'
import { initRepo, removeDir, run, tempDir, write } from './merge/repo-fixture.ts'

const HOOKS = resolve(import.meta.dirname, '..', '.githooks')
const IDENT = { name: 't', email: 't@example.com' }

let dir: string
beforeEach(() => {
  dir = tempDir('git-hooks')
  initRepo(dir, { 'a.txt': 'a\n' })
  run(dir, 'config', 'core.hooksPath', HOOKS)
})
afterEach(() => removeDir(dir))

/** 提交并返回提交说明；editor 非空时走编辑器流程（GIT_EDITOR 原样当命令跑）。 */
function commit(args: string[], env: Record<string, string> = {}) {
  write(dir, 'a.txt', `${Math.random()}\n`)
  run(dir, 'add', '-A')
  return spawnSync('git', ['commit', '-q', ...args], {
    cwd: dir,
    encoding: 'utf8',
    env: {
      ...process.env,
      LC_ALL: 'C',
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_SYSTEM: '/dev/null',
      GIT_AUTHOR_NAME: IDENT.name,
      GIT_AUTHOR_EMAIL: IDENT.email,
      GIT_COMMITTER_NAME: IDENT.name,
      GIT_COMMITTER_EMAIL: IDENT.email,
      ...env,
    },
  })
}
const lastMessage = () => run(dir, 'log', '-1', '--format=%B')
const signoffs = (message: string) => message.split('\n').filter((line) => line.startsWith('Signed-off-by: '))

describe('prepare-commit-msg 钩子', () => {
  it('没签名的提交自动补一行，署名取提交者身份', () => {
    expect(commit(['-m', 'feat: 甲']).status).toBe(0)
    expect(signoffs(lastMessage())).toEqual(['Signed-off-by: t <t@example.com>'])
  })

  it('环境变量里的提交者身份优先（同 git commit -s）', () => {
    commit(['-m', 'feat: 乙'], { GIT_COMMITTER_NAME: 'Bot Two', GIT_COMMITTER_EMAIL: 'b@example.com' })
    expect(signoffs(lastMessage())).toEqual(['Signed-off-by: Bot Two <b@example.com>'])
  })

  it('已经有 Signed-off-by（自己签的 -s，或别人的）不再补', () => {
    commit(['-s', '-m', 'feat: 丙'])
    expect(signoffs(lastMessage())).toHaveLength(1)
    commit(['-m', 'feat: 丁\n\nSigned-off-by: Someone <s@example.com>'])
    expect(signoffs(lastMessage())).toEqual(['Signed-off-by: Someone <s@example.com>'])
  })

  it('补在说明末尾的 trailer 块里，跟 Co-Authored-By 等署名行排在一起，正文不动', () => {
    commit([
      '-m',
      'feat: 戊\n\n正文第一段。\n\nCo-Authored-By: X <x@example.com>\nClaude-Session: https://example.com/s',
    ])
    expect(lastMessage()).toBe(
      'feat: 戊\n\n正文第一段。\n\nCo-Authored-By: X <x@example.com>\nClaude-Session: https://example.com/s\nSigned-off-by: t <t@example.com>',
    )
  })

  it('说明里有 --- 分隔线也补在最后', () => {
    commit(['-m', 'feat: 己\n\n甲\n---\n乙'])
    const lines = lastMessage().split('\n')
    expect(lines.at(-1)).toBe('Signed-off-by: t <t@example.com>')
  })

  it('说明是空的不补：编辑器里什么都没写，提交照样中止（不让签名行躲过「空说明」检查）', () => {
    const before = run(dir, 'rev-parse', 'HEAD')
    const result = commit([], { GIT_EDITOR: 'true' })
    expect(result.status).not.toBe(0)
    expect(run(dir, 'rev-parse', 'HEAD')).toBe(before)
  })

  it('钩子被拿掉就不签：证明上面的签名确实是钩子加的', () => {
    run(dir, 'config', '--unset', 'core.hooksPath')
    commit(['-m', 'feat: 庚'])
    expect(signoffs(lastMessage())).toEqual([])
  })
})

describe('install-git-hooks（prepare）', () => {
  beforeEach(() => {
    run(dir, 'config', '--unset', 'core.hooksPath')
  })

  it('装上 core.hooksPath，重复跑不变；之后提交自动签名', () => {
    const logs: string[] = []
    expect(installGitHooks(dir, (line: string) => logs.push(line))).toBe('installed')
    expect(run(dir, 'config', '--local', 'core.hooksPath')).toBe('.githooks')
    expect(logs).toHaveLength(1)
    expect(installGitHooks(dir, (line: string) => logs.push(line))).toBe('already')
    expect(logs).toHaveLength(1)
  })

  it('已经指到别处的不覆盖', () => {
    run(dir, 'config', 'core.hooksPath', '/somewhere/else')
    const logs: string[] = []
    expect(installGitHooks(dir, (line: string) => logs.push(line))).toBe('foreign')
    expect(run(dir, 'config', '--local', 'core.hooksPath')).toBe('/somewhere/else')
    expect(logs.join('')).toContain('git config core.hooksPath .githooks')
  })

  it('不在 git 仓库里什么都不做', () => {
    const plain = tempDir('git-hooks-plain')
    try {
      expect(installGitHooks(plain, () => {})).toBe('skipped')
    } finally {
      removeDir(plain)
    }
  })

  it('子目录不算仓库根，不装', () => {
    write(dir, 'sub/x.txt', 'x\n')
    expect(installGitHooks(resolve(dir, 'sub'), () => {})).toBe('skipped')
    expect(() => run(dir, 'config', '--local', 'core.hooksPath')).toThrow()
  })
})

// 钩子文件要有执行位，git 才会跑它（Windows 的 Git 不看这一位，Linux / macOS 看）；进仓库时的权限位就是 100755。
describe('钩子文件', () => {
  it.each(['prepare-commit-msg', 'post-checkout', 'pre-commit'])('%s 有执行位', (hook) => {
    const file = statSync(resolve(HOOKS, hook))
    expect(file.isFile()).toBe(true)
    // Windows 的 stat 不提供 Unix 执行位。各平台都核对 Git 索引，Unix 还要核对工作副本。
    expect(run(HOOKS, 'ls-files', '--stage', '--', hook)).toMatch(/^100755 [0-9a-f]+ 0\t/)
    if (process.platform !== 'win32') expect(file.mode & 0o111).not.toBe(0)
  })
})
