// SPDX-License-Identifier: AGPL-3.0-only
// `pnpm bump:katanaui`（#2234）：拿夹具仓库当 KatanaUI、夹具文件当本仓库的 package.json 与锁文件，不用网络，也不跑真的 pnpm。
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'
import { archiveIntegrity, assertSameDependencies, bump, parseArgs, readCurrent } from './bump-katanaui.mjs'
import { commitAll, initRepo, removeDir, run, tempDir, write } from './merge/repo-fixture.ts'

const TARBALL = 'https://codeload.github.com/XartLab/KatanaUI/tar.gz'
const SPEC = 'git+https://github.com/XartLab/KatanaUI.git'

const manifest = (name: string, version: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    name: `@katana-ui/${name}`,
    version,
    engines: { node: '>=22.13' },
    ...(name === 'react'
      ? { dependencies: { cn: '0.5.1' }, peerDependencies: { '@katana-ui/tokens': version, react: '^19.3.1' } }
      : {}),
    ...extra,
  })

const appPackage = (ref: string) =>
  `{\n  "dependencies": {\n    "@katana-ui/react": "${SPEC}#${ref}&path:packages/react",\n    "@katana-ui/tokens": "${SPEC}#${ref}&path:packages/tokens",\n    "zod": "4.0.0"\n  }\n}\n`

const workspace = (commit: string) =>
  `allowBuilds:\n  '@katana-ui/react@${TARBALL}/${commit}#path:packages/react': true\n  electron: false # 注释里的提交号 abcdef1 不是锁文件那一种\n`

const lockfile = (o: { ref: string; commit: string; integrity: string; version: string; peer: string }) => {
  const react = `${TARBALL}/${o.commit}#path:packages/react`
  const tokens = `${TARBALL}/${o.commit}#path:packages/tokens`
  const resolution = (path: string) =>
    `{gitHosted: true, integrity: ${o.integrity}, path: ${path}, tarball: ${TARBALL}/${o.commit}}`
  return `lockfileVersion: '9.0'

importers:

  .:
    dependencies:
      '@katana-ui/react':
        specifier: ${SPEC}#${o.ref}&path:packages/react
        version: ${react}(@katana-ui/tokens@${tokens})(react@19.3.1)
      '@katana-ui/tokens':
        specifier: ${SPEC}#${o.ref}&path:packages/tokens
        version: ${tokens}
      zod:
        specifier: 4.0.0
        version: 4.0.0

packages:

  '@katana-ui/react@${react}':
    resolution: ${resolution('packages/react')}
    version: ${o.version}
    engines: {node: '>=22.13'}
    peerDependencies:
      '@katana-ui/tokens': ${o.peer}
      react: ^19.3.1

  '@katana-ui/tokens@${tokens}':
    resolution: ${resolution('packages/tokens')}
    version: ${o.version}
    engines: {node: '>=22.13'}

  zod@4.0.0:
    resolution: {integrity: sha512-zzz}

snapshots:

  '@katana-ui/react@${react}(@katana-ui/tokens@${tokens})(react@19.3.1)':
    dependencies:
      '@katana-ui/tokens': ${tokens}
      cn: 0.5.1

  '@katana-ui/tokens@${tokens}': {}

  zod@4.0.0: {}
`
}

let root: string // 本仓库的夹具
let ui: string // KatanaUI 的夹具
let c1: string
let c2: string
let c3: string // c1 → c2：只升版本；c2 → c3：react 的依赖变了
const files = ['package.json', 'pnpm-workspace.yaml', 'pnpm-lock.yaml']
const snapshot = () => files.map((file) => readFileSync(join(root, file), 'utf8'))
const noPnpm = () => ({ status: 1, output: '' })
const quiet = () => {}

beforeEach(() => {
  ui = tempDir('katanaui')
  initRepo(ui, {
    'packages/react/package.json': manifest('react', '0.3.0'),
    'packages/tokens/package.json': manifest('tokens', '0.3.0'),
  })
  c1 = run(ui, 'rev-parse', 'HEAD')
  write(ui, 'packages/react/package.json', manifest('react', '0.4.0'))
  write(ui, 'packages/tokens/package.json', manifest('tokens', '0.4.0'))
  write(ui, 'packages/react/src/new.ts', 'export {}\n')
  commitAll(ui, 'v0.4.0')
  run(ui, 'tag', 'v0.4.0')
  c2 = run(ui, 'rev-parse', 'HEAD')
  write(
    ui,
    'packages/react/package.json',
    manifest('react', '0.5.0', { dependencies: { cn: '0.5.1', motion: '14.9.0' } }),
  )
  commitAll(ui, 'new dependency')
  c3 = run(ui, 'rev-parse', 'HEAD')

  root = tempDir('console')
  write(root, 'package.json', appPackage(c1))
  write(root, 'pnpm-workspace.yaml', workspace(c1))
  write(
    root,
    'pnpm-lock.yaml',
    lockfile({ ref: c1, commit: c1, integrity: archiveIntegrity(ui, c1), version: '0.3.0', peer: '0.3.0' }),
  )
})
afterEach(() => {
  removeDir(root)
  removeDir(ui)
})

const options = (input: string, extra = {}) => ({
  root,
  input,
  katanaui: ui,
  local: true,
  log: quiet,
  runPnpm: noPnpm,
  ...extra,
})

describe('本地算 integrity', () => {
  it('升到新提交：提交号、两处 integrity、version、peer 依赖都换，别的不动', () => {
    bump(options(c2))
    expect(readFileSync(join(root, 'package.json'), 'utf8')).toBe(appPackage(c2))
    expect(readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8')).toBe(workspace(c2))
    expect(readFileSync(join(root, 'pnpm-lock.yaml'), 'utf8')).toBe(
      lockfile({ ref: c2, commit: c2, integrity: archiveIntegrity(ui, c2), version: '0.4.0', peer: '0.4.0' }),
    )
  })

  it('还依赖了 logos：跟着一起换，不留旧提交号', () => {
    write(ui, 'packages/react/package.json', manifest('react', '0.4.0'))
    write(ui, 'packages/logos/package.json', manifest('logos', '0.1.0'))
    commitAll(ui, 'logos')
    const from = run(ui, 'rev-parse', 'HEAD')
    write(ui, 'packages/logos/package.json', manifest('logos', '0.2.0'))
    commitAll(ui, 'logos 0.2.0')
    const to = run(ui, 'rev-parse', 'HEAD')
    const files = (commit: string, version: string): [string, string] => {
      const integrity = archiveIntegrity(ui, commit)
      const logos = `${TARBALL}/${commit}#path:packages/logos`
      const lock = lockfile({ ref: commit, commit, integrity, version: '0.4.0', peer: '0.4.0' })
      return [
        appPackage(commit).replace(
          '    "zod"',
          `    "@katana-ui/logos": "${SPEC}#${commit}&path:packages/logos",\n    "zod"`,
        ),
        lock
          .replace(
            '      zod:\n',
            `      '@katana-ui/logos':\n        specifier: ${SPEC}#${commit}&path:packages/logos\n        version: ${logos}\n      zod:\n`,
          )
          .replace(
            '  zod@4.0.0:\n',
            `  '@katana-ui/logos@${logos}':\n    resolution: {gitHosted: true, integrity: ${integrity}, path: packages/logos, tarball: ${TARBALL}/${commit}}\n    version: ${version}\n\n  zod@4.0.0:\n`,
          ),
      ]
    }
    const [pkg, lock] = files(from, '0.1.0')
    write(root, 'package.json', pkg)
    write(root, 'pnpm-workspace.yaml', workspace(from))
    write(root, 'pnpm-lock.yaml', lock)
    bump(options(to))
    expect(snapshot()).toEqual([files(to, '0.2.0')[0], workspace(to), files(to, '0.2.0')[1]])
  })

  it('给标签：package.json 与锁文件的 specifier 写标签，解析出的提交号写进锁文件与 allowBuilds', () => {
    bump(options('v0.4.0'))
    expect(readFileSync(join(root, 'package.json'), 'utf8')).toBe(appPackage('v0.4.0'))
    expect(readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8')).toBe(workspace(c2))
    expect(readFileSync(join(root, 'pnpm-lock.yaml'), 'utf8')).toBe(
      lockfile({ ref: 'v0.4.0', commit: c2, integrity: archiveIntegrity(ui, c2), version: '0.4.0', peer: '0.4.0' }),
    )
  })

  it('给短提交号：写进去的是完整提交号', () => {
    bump(options(c2.slice(0, 7)))
    expect(readFileSync(join(root, 'package.json'), 'utf8')).toBe(appPackage(c2))
  })

  it('幂等：用当前提交再跑一遍，三个文件一字不差', () => {
    const before = snapshot()
    bump(options(c1))
    expect(snapshot()).toEqual(before)
    bump(options(c1.slice(0, 7)))
    expect(snapshot()).toEqual(before)
  })

  it('从标签升到另一个标签再回来，文件回到原样', () => {
    bump(options('v0.4.0'))
    const atTag = snapshot()
    bump(options(c1))
    bump(options('v0.4.0'))
    expect(snapshot()).toEqual(atTag)
  })

  it('复算对不上就停：锁文件里的 integrity 跟本机算的不一样，报错且三个文件不变', () => {
    write(
      root,
      'pnpm-lock.yaml',
      lockfile({ ref: c1, commit: c1, integrity: 'sha512-AAAA', version: '0.3.0', peer: '0.3.0' }),
    )
    const before = snapshot()
    expect(() => bump(options(c2))).toThrow(/复算对不上/)
    expect(snapshot()).toEqual(before)
  })

  it('依赖变了就停，提示用正常的 pnpm install，三个文件不变', () => {
    bump(options(c2))
    const before = snapshot()
    expect(() => bump(options(c3))).toThrow(/dependencies 变了.*pnpm install/s)
    expect(snapshot()).toEqual(before)
  })

  it('旧提交号在锁文件里还有没改到的地方就停（锁文件写法变了）', () => {
    const lock = readFileSync(join(root, 'pnpm-lock.yaml'), 'utf8').replace(
      'zod@4.0.0: {}',
      `zod@4.0.0: {}\n\n  '@katana-ui/react@${TARBALL}/${c1}#path:other': {}`,
    )
    // 这一行里的提交号会被通用替换改掉；换成脚本不认的写法（旧提交号出现在别的 URL 里）才会残留。
    write(root, 'pnpm-lock.yaml', lock.replace(`${TARBALL}/${c1}#path:other`, `https://example.com/${c1}`))
    const before = snapshot()
    expect(() => bump(options(c2))).toThrow(/旧提交号/)
    expect(snapshot()).toEqual(before)
  })

  it('分支名与乱写的参数不收', () => {
    expect(() => bump(options('main'))).toThrow(/不是标签/)
    expect(() => bump(options(''))).toThrow(/用法/)
  })

  it('克隆里没有的提交：报错且不改文件', () => {
    const before = snapshot()
    expect(() => bump(options('0123456789abcdef0123456789abcdef01234567'))).toThrow(/没有/)
    expect(snapshot()).toEqual(before)
  })
})

describe('先试 pnpm', () => {
  it('pnpm 成功就用它的结果，不走本地算', () => {
    let calls = 0
    const result = bump(
      options(c2, {
        local: false,
        runPnpm: () => {
          calls++
          // 此时 package.json 已经改好，交给 pnpm 的是新版本
          expect(readFileSync(join(root, 'package.json'), 'utf8')).toBe(appPackage(c2))
          writeFileSync(join(root, 'pnpm-lock.yaml'), 'pnpm 写的\n')
          return { status: 0, output: '' }
        },
      }),
    )
    expect(calls).toBe(1)
    expect(result.mode).toBe('pnpm')
    expect(readFileSync(join(root, 'pnpm-lock.yaml'), 'utf8')).toBe('pnpm 写的\n')
  })

  it('pnpm 失败（取不到压缩包）：先把它动过的文件还原，再退回本地算，结果跟 --local 一样', () => {
    bump(options(c2))
    const expected = snapshot()
    bump(options(c1))
    const result = bump(
      options(c2, {
        local: false,
        runPnpm: () => {
          writeFileSync(join(root, 'pnpm-lock.yaml'), '半截\n')
          return { status: 1, output: 'ERR_PNPM_TARBALL_HTTP_STATUS' }
        },
      }),
    )
    expect(result.mode).toBe('local')
    expect(snapshot()).toEqual(expected)
  })

  it('pnpm 失败且本地算也过不了闸：文件回到升级前', () => {
    bump(options(c2))
    const before = snapshot()
    expect(() => bump(options(c3, { local: false, runPnpm: () => ({ status: 1, output: '' }) }))).toThrow(
      /dependencies 变了/,
    )
    expect(snapshot()).toEqual(before)
  })
})

describe('零件', () => {
  it('archiveIntegrity 同 git archive | gzip -n | openssl dgst（用户核实过 GitHub 的 integrity 就是这个）', () => {
    const shell = spawnSync(
      'sh',
      [
        '-c',
        `git archive --format=tar --prefix=KatanaUI-${c2}/ ${c2} | gzip -n | openssl dgst -sha512 -binary | base64 -w0`,
      ],
      { cwd: ui, encoding: 'utf8' },
    )
    expect(shell.status).toBe(0)
    expect(archiveIntegrity(ui, c2)).toBe(`sha512-${shell.stdout.trim()}`)
  })

  it('readCurrent：package.json 里的引用与锁文件里的提交号；两条不一致或锁文件里提交号不止一种就报错', () => {
    const lock = lockfile({ ref: 'v0.3.0', commit: c1, integrity: 'sha512-x', version: '0.3.0', peer: '0.3.0' })
    expect(readCurrent({ pkg: appPackage('v0.3.0'), lock })).toEqual({ ref: 'v0.3.0', commit: c1 })
    expect(() =>
      readCurrent({
        pkg: appPackage('v0.3.0').replace('#v0.3.0&path:packages/tokens', '#v0.2.0&path:packages/tokens'),
        lock,
      }),
    ).toThrow(/不是同一个版本/)
    expect(() =>
      readCurrent({ pkg: appPackage('v0.3.0'), lock: `${lock}\n${TARBALL}/${c2}#path:packages/react` }),
    ).toThrow(/2 种/)
  })

  it('assertSameDependencies：dependencies、react 的其他 peer、engines 变了就抛；只有 version 与 tokens 的 peer 变了不抛', () => {
    const base = { react: JSON.parse(manifest('react', '0.3.0')), tokens: JSON.parse(manifest('tokens', '0.3.0')) }
    const next = { react: JSON.parse(manifest('react', '0.4.0')), tokens: JSON.parse(manifest('tokens', '0.4.0')) }
    expect(() => assertSameDependencies(base, next)).not.toThrow()
    const withReactPeer = structuredClone(next)
    withReactPeer.react.peerDependencies.react = '^20.0.0'
    expect(() => assertSameDependencies(base, withReactPeer)).toThrow(/peerDependencies/)
    const withEngines = structuredClone(next)
    withEngines.tokens.engines = { node: '>=24' }
    expect(() => assertSameDependencies(base, withEngines)).toThrow(/engines/)
  })

  it('parseArgs', () => {
    expect(parseArgs(['v0.4.0', '--katanaui', '/x', '--local'])).toEqual({
      input: 'v0.4.0',
      katanaui: '/x',
      local: true,
    })
    expect(() => parseArgs(['a', 'b'])).toThrow(/多给/)
    expect(() => parseArgs(['--nope'])).toThrow(/不认识/)
    expect(() => parseArgs(['v1.0.0', '--katanaui'])).toThrow(/路径/)
  })
})
