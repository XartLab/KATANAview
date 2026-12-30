// SPDX-License-Identifier: AGPL-3.0-only
// `pnpm bump:katanaui <标签或提交号>`（#2234）：把本仓库依赖的 KatanaUI 升到指定版本，一次改全该改的地方。
// 改的文件：根 package.json 里 @katana-ui/* 几条依赖；pnpm-workspace.yaml 的 allowBuilds 键（写解析出的提交号）；
// pnpm-lock.yaml 里的提交号、两处包的 integrity、包的 version 与 react 对 tokens 的 peer 依赖。
// 两步：
// 1. 先试正常的 `pnpm install --lockfile-only`，由 pnpm 自己解析、取压缩包、算 integrity。
// 2. 取不到压缩包（云端会话的代理挡 codeload.github.com）时退回本地算：对 KatanaUI 的 git 克隆跑
//    `git archive --format=tar --prefix=KatanaUI-<提交>/ <提交> | gzip -n`，取 sha512 即锁文件里的 integrity。
//    本地算有三道闸，任何一道不过都报错、不改任何文件：
//    - 先拿锁文件里现有的提交按同样办法复算，跟锁文件里的 integrity 对不上就停（本机生成的压缩包跟 GitHub 的不一致，不能用）；
//    - 新旧两个提交之间 KatanaUI 两个包的依赖（dependencies、peerDependencies 里除 tokens 外的、engines 等）变了就停，改用正常的 pnpm install
//      （手改锁文件只覆盖依赖不变的情况）；
//    - 改完在三个文件里再找一遍旧提交号，还有残留就停。
// 用法：pnpm bump:katanaui <标签或提交号> [--katanaui <KatanaUI 克隆路径>] [--local]
//   参数        标签（vX.Y.Z，写进 package.json 的是标签）或提交号（7 到 40 位十六进制，写进去的是完整提交号）。KatanaUI 按批打标签，
//               优先给标签（AGENTS.md「组件库已搬出」）。分支名不收：写进 package.json 就不是固定的版本了。
//   --katanaui  KatanaUI 的克隆路径；不给就看 $KATANAUI_DIR、../KatanaUI、../katanaui，都没有就浅克隆到临时目录，用完删掉。
//   --local     跳过第 1 步，直接本地算（已知代理挡着时省掉 pnpm 的重试等待）。
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const REPO_URL = 'https://github.com/XartLab/KatanaUI.git'
const SPEC_BASE = `git+${REPO_URL}`
const TARBALL_BASE = 'https://codeload.github.com/XartLab/KatanaUI/tar.gz'
const PACKAGES = {
  react: 'packages/react',
  tokens: 'packages/tokens',
  dots: 'packages/dots',
  logos: 'packages/logos',
}
/** 这两个必有；别的依赖了才改。 */
const REQUIRED = new Set(['react', 'tokens'])
const TAG = /^v\d+\.\d+\.\d+(?:[-.][0-9A-Za-z.]+)?$/
const HEX = /^[0-9a-f]{7,40}$/i

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function countOf(text, needle) {
  return text.split(needle).length - 1
}

/** 把 text 里的 from 全换成 to；出现次数不是 expected（number）或不是 ≥1（'some'）就抛错，免得悄悄少改。 */
function replaceAllExpect(text, from, to, expected, where) {
  const n = countOf(text, from)
  if (expected === 'some' ? n < 1 : n !== expected) {
    throw new Error(
      `${where}里「${from}」出现 ${n} 次，预期 ${expected === 'some' ? '至少 1' : expected} 次：文件的写法变了，脚本没法安全地改，请手改并更新 scripts/bump-katanaui.mjs。`,
    )
  }
  return text.split(from).join(to)
}

/** 从 package.json 与锁文件读出现在依赖的是什么：写在 package.json 里的引用（标签或提交号）和锁文件里解析出的提交号。 */
export function readCurrent({ pkg, lock }) {
  const refs = {}
  for (const [name, path] of Object.entries(PACKAGES)) {
    const m = new RegExp(`"@katana-ui/${name}": "${escapeRegExp(SPEC_BASE)}#([^&"]+)&path:${escapeRegExp(path)}"`).exec(
      pkg,
    )
    if (!m && !REQUIRED.has(name)) continue
    if (!m) throw new Error(`package.json 里没找到 @katana-ui/${name} 的 KatanaUI git 依赖。`)
    refs[name] = m[1]
  }
  for (const [name, ref] of Object.entries(refs)) {
    if (ref === refs.react) continue
    throw new Error(
      `package.json 里 @katana-ui/react（${refs.react}）与 @katana-ui/${name}（${ref}）不是同一个版本，先手改成一致再升。`,
    )
  }
  const commits = new Set(
    [...lock.matchAll(new RegExp(`${escapeRegExp(TARBALL_BASE)}/([0-9a-f]{40})#path:packages/`, 'g'))].map((m) => m[1]),
  )
  if (commits.size !== 1) {
    throw new Error(
      `pnpm-lock.yaml 里 KatanaUI 的提交号有 ${commits.size} 种（预期 1 种）：${[...commits].join('、') || '（没有）'}。`,
    )
  }
  return { ref: refs.react, commit: [...commits][0] }
}

/** 锁文件里 KatanaUI 各包条目（packages 段，不是 snapshots 段）的位置：{ react: [起, 止), tokens: [起, 止), … }（行号）。 */
function packageBlocks(lines, commit) {
  const blocks = {}
  for (const [name, path] of Object.entries(PACKAGES)) {
    const header = `  '@katana-ui/${name}@${TARBALL_BASE}/${commit}#path:${path}':`
    const start = lines.indexOf(header)
    if (start < 0 && !REQUIRED.has(name)) continue
    if (start < 0) throw new Error(`pnpm-lock.yaml 里没找到 ${name} 包的条目（${header.trim()}）。`)
    let end = start + 1
    while (end < lines.length && lines[end] !== '') end++
    blocks[name] = [start, end]
  }
  return blocks
}

/** 取出锁文件里（packages 段）两个包条目的 integrity。 */
export function lockIntegrities(lock, commit) {
  const lines = lock.split('\n')
  const out = {}
  for (const [name, [start, end]] of Object.entries(packageBlocks(lines, commit))) {
    const m = /integrity: (sha512-[A-Za-z0-9+/=]+)/.exec(lines.slice(start, end).join('\n'))
    if (!m) throw new Error(`pnpm-lock.yaml 里 ${name} 包的条目没有 integrity。`)
    out[name] = m[1]
  }
  return out
}

/** 换 package.json 与 pnpm-workspace.yaml：引用换成 newRef，allowBuilds 的键里的提交号换成 newCommit。 */
export function rewriteManifests({ pkg, workspace }, { oldRef, newRef, oldCommit, newCommit }) {
  let newPkg = pkg
  for (const [name, path] of Object.entries(PACKAGES)) {
    if (!REQUIRED.has(name) && !pkg.includes(`&path:${path}"`)) continue
    newPkg = replaceAllExpect(newPkg, `.git#${oldRef}&path:${path}"`, `.git#${newRef}&path:${path}"`, 1, 'package.json')
  }
  const newWorkspace = replaceAllExpect(
    workspace,
    `${TARBALL_BASE}/${oldCommit}#`,
    `${TARBALL_BASE}/${newCommit}#`,
    'some',
    'pnpm-workspace.yaml',
  )
  return { pkg: newPkg, workspace: newWorkspace }
}

/**
 * 换锁文件里 KatanaUI 的部分：提交号、两条 integrity、两个包的 version、react 对 tokens 的 peer 依赖。
 * next = { versions: { react, tokens }, tokensPeer, integrity }。
 */
export function rewriteLock(lock, { oldRef, newRef, oldCommit, newCommit }, next) {
  let text = lock
  for (const [name, path] of Object.entries(PACKAGES)) {
    if (!REQUIRED.has(name) && !lock.includes(`&path:${path}`)) continue
    text = replaceAllExpect(text, `.git#${oldRef}&path:${path}`, `.git#${newRef}&path:${path}`, 1, 'pnpm-lock.yaml')
  }
  text = replaceAllExpect(
    text,
    `${TARBALL_BASE}/${oldCommit}`,
    `${TARBALL_BASE}/${newCommit}`,
    'some',
    'pnpm-lock.yaml',
  )
  const lines = text.split('\n')
  for (const [name, [start, end]] of Object.entries(packageBlocks(lines, newCommit))) {
    let sawIntegrity = false
    let sawVersion = false
    let sawPeer = name !== 'react' // 只有 react 一定有对 tokens 的 peer 依赖
    for (let i = start + 1; i < end; i++) {
      if (/^ {4}resolution: \{.*integrity: sha512-/.test(lines[i])) {
        lines[i] = lines[i].replace(/integrity: sha512-[A-Za-z0-9+/=]+/, `integrity: ${next.integrity}`)
        sawIntegrity = true
      } else if (/^ {4}version: /.test(lines[i])) {
        lines[i] = `    version: ${next.versions[name]}`
        sawVersion = true
      } else if (/^ {6}'@katana-ui\/tokens': /.test(lines[i])) {
        lines[i] = `      '@katana-ui/tokens': ${next.tokensPeer}`
        sawPeer = true
      }
    }
    if (!sawIntegrity || !sawVersion || !sawPeer) {
      throw new Error(
        `pnpm-lock.yaml 里 ${name} 包的条目缺 integrity、version 或 tokens 的 peer 依赖，写法变了，脚本没法安全地改。`,
      )
    }
  }
  return lines.join('\n')
}

// ---- 跟 KatanaUI 的 git 克隆打交道 ----

function runGit(cwd, args, { input, allowFail = false } = {}) {
  const r = spawnSync('git', args, { cwd, input, maxBuffer: 1024 * 1024 * 1024, env: { ...process.env, LC_ALL: 'C' } })
  if (r.error) throw new Error(`跑不了 git：${r.error.message}`)
  if (r.status !== 0 && !allowFail) throw new Error(`git ${args.join(' ')} 失败：${r.stderr.toString().trim()}`)
  return r
}

/** 把 ref（标签或提交号）解析成完整提交号；克隆里没有就从 origin 取。 */
export function resolveCommit(clone, ref) {
  const local = runGit(clone, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { allowFail: true })
  if (local.status === 0) return local.stdout.toString().trim()
  const fetched = runGit(clone, ['fetch', '--quiet', '--depth=1', 'origin', ref], { allowFail: true })
  if (fetched.status !== 0)
    throw new Error(`KatanaUI 克隆（${clone}）里没有 ${ref}，从 origin 也取不到：${fetched.stderr.toString().trim()}`)
  return runGit(clone, ['rev-parse', '--verify', 'FETCH_HEAD^{commit}']).stdout.toString().trim()
}

/** 复现 GitHub codeload 的压缩包：git archive 的 tar 再用 gzip -n（不写文件名与时间）压一遍，取 sha512。系统里没有 git 或 gzip 就报错，不自己实现压缩。 */
export function archiveIntegrity(clone, commit) {
  const tar = runGit(clone, ['archive', '--format=tar', `--prefix=KatanaUI-${commit}/`, commit])
  const gz = spawnSync('gzip', ['-n'], { input: tar.stdout, maxBuffer: 1024 * 1024 * 1024 })
  if (gz.error) throw new Error(`跑不了 gzip：${gz.error.message}（本地算 integrity 要系统自带的 gzip -n）`)
  if (gz.status !== 0) throw new Error(`gzip -n 失败：${gz.stderr.toString().trim()}`)
  return `sha512-${createHash('sha512').update(gz.stdout).digest('base64')}`
}

/** 读某个提交里两个包的 package.json。 */
function readPackages(clone, commit) {
  const out = {}
  for (const [name, path] of Object.entries(PACKAGES)) {
    const shown = runGit(clone, ['show', `${commit}:${path}/package.json`], { allowFail: !REQUIRED.has(name) })
    if (shown.status === 0) out[name] = JSON.parse(shown.stdout.toString())
  }
  return out
}

/** 锁文件里记的、会随依赖变的那几项（version 与 react 对 tokens 的 peer 依赖不在内：那两项我们会改写）。 */
function lockRelevant(name, manifest) {
  const peers = { ...manifest.peerDependencies }
  delete peers['@katana-ui/tokens']
  return {
    dependencies: manifest.dependencies ?? {},
    optionalDependencies: manifest.optionalDependencies ?? {},
    peerDependencies: peers,
    peerDependenciesMeta: manifest.peerDependenciesMeta ?? {},
    engines: manifest.engines ?? {},
  }
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canonical(value[key])]),
    )
  }
  return value
}

/** 新旧两个提交的两个包，依赖（及锁文件里跟着依赖走的 engines、peer）一样才能手改锁文件，否则抛错。 */
export function assertSameDependencies(oldPackages, newPackages) {
  for (const name of Object.keys(oldPackages)) {
    if (!newPackages[name]) throw new Error(`新提交里没有 ${PACKAGES[name]} 了，先从 package.json 去掉再升。`)
    const before = canonical(lockRelevant(name, oldPackages[name]))
    const after = canonical(lockRelevant(name, newPackages[name]))
    for (const field of Object.keys(before)) {
      if (JSON.stringify(before[field]) !== JSON.stringify(after[field])) {
        throw new Error(
          `KatanaUI 的 ${PACKAGES[name]} 在新旧提交之间 ${field} 变了（${JSON.stringify(before[field])} → ${JSON.stringify(after[field])}）。` +
            '手改锁文件只管依赖不变的升级，这次请用正常的 pnpm install（网络通的机器上），没改任何文件。',
        )
      }
    }
  }
}

/** 找 KatanaUI 的克隆：--katanaui、$KATANAUI_DIR、../KatanaUI、../katanaui；都没有就浅克隆到临时目录。返回 { dir, cleanup }。 */
function locateClone({ katanaui, root, env, log }) {
  const explicit = katanaui ?? env.KATANAUI_DIR
  const candidates = explicit ? [resolve(explicit)] : [resolve(root, '..', 'KatanaUI'), resolve(root, '..', 'katanaui')]
  for (const dir of candidates) {
    if (existsSync(join(dir, '.git'))) return { dir, cleanup: () => {} }
  }
  if (explicit) throw new Error(`${resolve(explicit)} 不是 git 克隆（没有 .git）。`)
  const dir = mkdtempSync(join(tmpdir(), 'katanaui-'))
  log(`没找到本机的 KatanaUI 克隆（找过 ${candidates.join('、')}），浅克隆到 ${dir}。`)
  const r = spawnSync('git', ['clone', '--quiet', '--no-checkout', '--depth=1', REPO_URL, dir], { encoding: 'utf8' })
  if (r.status !== 0) {
    rmSync(dir, { recursive: true, force: true })
    throw new Error(
      `克隆 ${REPO_URL} 失败：${(r.stderr || r.error?.message || '').trim()}。用 --katanaui <路径> 指一份本机的克隆。`,
    )
  }
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

function defaultRunPnpm(root) {
  // 不重试：取不到就是被挡了，早点退回本地算。
  const r = spawnSync('pnpm install --lockfile-only --no-frozen-lockfile --config.fetch-retries=0', {
    cwd: root,
    encoding: 'utf8',
    // Windows 上 pnpm 是 .cmd，要经 shell 才起得来。
    shell: true,
  })
  return { status: r.status ?? 1, output: `${r.stdout ?? ''}${r.stderr ?? ''}${r.error ? r.error.message : ''}` }
}

/**
 * 升级主流程，返回 { mode: 'pnpm' | 'local', oldCommit, newCommit }。出错抛 Error，且不留下半改的文件。
 * options：{ root, input, katanaui, local, env, log, runPnpm }；runPnpm 给单测换掉。
 */
export function bump({
  root = ROOT,
  input,
  katanaui,
  local = false,
  env = process.env,
  log = console.log,
  runPnpm = defaultRunPnpm,
} = {}) {
  if (!input) throw new Error('用法：pnpm bump:katanaui <标签或提交号> [--katanaui <克隆路径>] [--local]')
  if (!TAG.test(input) && !HEX.test(input)) {
    throw new Error(
      `「${input}」不是标签（vX.Y.Z）也不是提交号（7 到 40 位十六进制）。分支名不收：要升到 main 的最新提交，先在 KatanaUI 里 git rev-parse 出提交号。`,
    )
  }
  const files = {
    pkg: join(root, 'package.json'),
    workspace: join(root, 'pnpm-workspace.yaml'),
    lock: join(root, 'pnpm-lock.yaml'),
  }
  const original = Object.fromEntries(Object.entries(files).map(([key, path]) => [key, readFileSync(path, 'utf8')]))
  const current = readCurrent(original)
  const restore = () => {
    for (const [key, path] of Object.entries(files)) writeFileSync(path, original[key])
  }

  const clone = locateClone({ katanaui, root, env, log })
  try {
    const newCommit = resolveCommit(clone.dir, input)
    const change = {
      oldRef: current.ref,
      oldCommit: current.commit,
      newCommit,
      newRef: TAG.test(input) ? input : newCommit,
    }
    const manifests = rewriteManifests(original, change)

    if (!local) {
      writeFileSync(files.pkg, manifests.pkg)
      writeFileSync(files.workspace, manifests.workspace)
      const result = runPnpm(root)
      if (result.status === 0) {
        log(`已升到 ${change.newRef}（${newCommit}）：pnpm install --lockfile-only 解析成功。`)
        return { mode: 'pnpm', oldCommit: current.commit, newCommit }
      }
      restore()
      log(
        'pnpm install --lockfile-only 没成功（多半是取不到 codeload 压缩包），退回本地算 integrity。pnpm 的输出末尾：',
      )
      log(result.output.trim().split('\n').slice(-4).join('\n'))
    }

    // 闸 1：用锁文件里现有的提交复算，对不上就是本机生成的压缩包跟 GitHub 的不一致。
    const lockHashes = lockIntegrities(original.lock, current.commit)
    if (lockHashes.react !== lockHashes.tokens) {
      throw new Error(
        `pnpm-lock.yaml 里 react（${lockHashes.react}）与 tokens（${lockHashes.tokens}）的 integrity 不一样，两个包同出一个仓库的压缩包，不该不同。`,
      )
    }
    const recomputed = archiveIntegrity(clone.dir, current.commit)
    if (recomputed !== lockHashes.react) {
      throw new Error(
        `复算对不上：锁文件里 ${current.commit} 的 integrity 是 ${lockHashes.react}，本机 git archive | gzip -n 算出 ${recomputed}。` +
          '本地生成的压缩包跟 GitHub 的不一致（git 或 gzip 的版本不同），不能用它手改锁文件，没改任何文件。',
      )
    }
    // 闸 2：依赖没变。
    const oldPackages = readPackages(clone.dir, current.commit)
    const newPackages = readPackages(clone.dir, newCommit)
    assertSameDependencies(oldPackages, newPackages)

    const tokensPeer = newPackages.react.peerDependencies?.['@katana-ui/tokens']
    if (!tokensPeer)
      throw new Error(
        '新提交里 @katana-ui/react 的 peerDependencies 没有 @katana-ui/tokens，锁文件里的 peer 依赖没法写。',
      )
    const integrity = newCommit === current.commit ? recomputed : archiveIntegrity(clone.dir, newCommit)
    const lock = rewriteLock(original.lock, change, {
      versions: Object.fromEntries(Object.entries(newPackages).map(([name, manifest]) => [name, manifest.version])),
      tokensPeer,
      integrity,
    })

    // 闸 3：旧提交号不许有残留。
    if (newCommit !== current.commit) {
      for (const [name, text] of Object.entries({
        'package.json': manifests.pkg,
        'pnpm-workspace.yaml': manifests.workspace,
        'pnpm-lock.yaml': lock,
      })) {
        if (text.includes(current.commit)) throw new Error(`${name} 里还有旧提交号 ${current.commit}，没改任何文件。`)
      }
    }
    writeFileSync(files.pkg, manifests.pkg)
    writeFileSync(files.workspace, manifests.workspace)
    writeFileSync(files.lock, lock)
    log(`已升到 ${change.newRef}（${newCommit}）：本地算的 integrity ${integrity}。`)
    log(
      `${current.commit === newCommit ? '提交号没变，三个文件原样。' : `${current.commit} → ${newCommit}`}。装依赖用 pnpm install --frozen-lockfile 核对。`,
    )
    return { mode: 'local', oldCommit: current.commit, newCommit }
  } catch (error) {
    restore()
    throw error
  } finally {
    clone.cleanup()
  }
}

export function parseArgs(argv) {
  const args = { input: undefined, katanaui: undefined, local: false }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--local') args.local = true
    else if (arg === '--katanaui') {
      args.katanaui = argv[++i]
      if (!args.katanaui) throw new Error('--katanaui 后面要跟 KatanaUI 克隆的路径。')
    } else if (arg.startsWith('--')) throw new Error(`不认识的选项 ${arg}。`)
    else if (args.input === undefined) args.input = arg
    else throw new Error(`多给了一个参数「${arg}」：只收一个标签或提交号。`)
  }
  return args
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    bump(parseArgs(process.argv.slice(2)))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
