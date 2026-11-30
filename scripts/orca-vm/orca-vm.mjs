// SPDX-License-Identifier: AGPL-3.0-only
// Orca 工作区环境的驱动脚本：这台 Windows 主机就是环境（Orca server 模式）。
//
// 用法（orca.yaml 的配方与 setup 脚本都调它）：
//   node scripts/orca-vm/orca-vm.mjs create             起一个隔离的 orca serve，stdout 打印配方 JSON
//   node scripts/orca-vm/orca-vm.mjs suspend            停掉 serve，profile 与状态留着
//   node scripts/orca-vm/orca-vm.mjs resume             重起 serve，stdout 打印新的配方 JSON
//   node scripts/orca-vm/orca-vm.mjs destroy            停掉 serve 并删掉实例目录
//   node scripts/orca-vm/orca-vm.mjs setup              装依赖、给本工作区配 Git 凭据助手
//   node scripts/orca-vm/orca-vm.mjs setup-git          只配 Git 凭据助手（不装依赖）
//   node scripts/orca-vm/orca-vm.mjs credential-helper  Git 的凭据助手（令牌只从环境变量取）
//
// 约定：
// - stdout 只在 create / resume 打印配方 JSON（Orca 把 stdout 整个当一个 JSON 对象解析），别的都走 stderr。
// - 每个实例一套独立 profile（ORCA_USER_DATA_PATH）与端口，免得跟桌面上正在跑的 Orca 抢同一个 profile：
//   同一个 profile 上再起一个 serve 会以退出码 3 拒绝。
// - 状态文件只存非密信息（端口、进程号、路径），不写 authToken，也不写任何凭据。

import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const scriptPath = fileURLToPath(import.meta.url)

const stateFileName = 'state.json'
const runtimeFileName = 'orca-runtime.json'
const serveStdoutName = 'serve.stdout.log'
const serveStderrName = 'serve.stderr.log'

const serveReadyTimeoutMs = 120_000
const stdinTimeoutMs = 15_000
const stopTimeoutMs = 20_000
const pollIntervalMs = 250

function log(message) {
  process.stderr.write(`[orca-vm] ${message}\n`)
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** 读 stdin 到结尾；上游不结束时最多等 timeoutMs，避免脚本卡死。 */
async function readStdinText(timeoutMs = stdinTimeoutMs) {
  if (process.stdin.isTTY) return ''
  let timer
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs)
  })
  const read = (async () => {
    const chunks = []
    for await (const chunk of process.stdin) chunks.push(chunk)
    return Buffer.concat(chunks).toString('utf8')
  })()
  const result = await Promise.race([read, timeout])
  clearTimeout(timer)
  if (result === null) {
    process.stdin.destroy()
    return ''
  }
  return result
}

/** 生命周期载荷：suspend / resume / destroy 从 stdin 读，create 多半用不到。 */
async function readLifecyclePayload() {
  const text = await readStdinText()
  if (!text.trim()) return null
  try {
    return JSON.parse(text)
  } catch {
    log('stdin 上的生命周期载荷不是 JSON，按空载荷处理')
    return null
  }
}

function localAppData() {
  return process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local')
}

/** 实例目录：按实例 id 分开，destroy 时按 id 找回来。 */
function instanceDir(instanceId) {
  const safe = instanceId.replace(/[^A-Za-z0-9._-]/g, '_')
  return path.join(localAppData(), 'orca-vm', safe)
}

function profileDir(instanceId) {
  return path.join(instanceDir(instanceId), 'profile')
}

function statePath(instanceId) {
  return path.join(instanceDir(instanceId), stateFileName)
}

function readState(instanceId) {
  try {
    return JSON.parse(fs.readFileSync(statePath(instanceId), 'utf8'))
  } catch {
    return null
  }
}

/** 状态只放非密信息：端口、进程号、路径。 */
function writeState(instanceId, state) {
  const dir = instanceDir(instanceId)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(statePath(instanceId), `${JSON.stringify(state, null, 2)}\n`, 'utf8')
}

function repoRoot() {
  return process.env.ORCA_REPO_PATH ?? process.cwd()
}

function resolveInstanceId(payload) {
  return process.env.ORCA_VM_INSTANCE_ID ?? payload?.instanceId ?? ''
}

function resolveRepoPath(payload) {
  return process.env.ORCA_REPO_PATH ?? payload?.repoPath ?? process.cwd()
}

/** 在 PATH 上找可执行文件。 */
function findOnPath(names) {
  const dirs = (process.env.PATH ?? '')
    .split(path.delimiter)
    .map((dir) => dir.replace(/^"|"$/g, ''))
    .filter(Boolean)
  for (const name of names) {
    for (const dir of dirs) {
      const candidate = path.join(dir, name)
      try {
        if (fs.statSync(candidate).isFile()) return candidate
      } catch {
        // 这个目录里没有这个名字，继续找下一个。
      }
    }
  }
  return null
}

/** 找 Orca 的可执行文件：先听 ORCA_CLI_COMMAND，再在 PATH 上找。 */
function resolveOrcaCommand() {
  const configured = process.env.ORCA_CLI_COMMAND?.trim()
  if (configured) {
    const resolved = resolveExecutable(configured)
    if (resolved) return resolved
    throw new Error(`ORCA_CLI_COMMAND 指向的东西找不到：${configured}`)
  }
  const found = findOnPath(['orca.exe', 'orca.cmd', 'orca.bat', 'orca'])
  if (!found) throw new Error('PATH 上找不到 orca 可执行文件：装好 Orca，或用 ORCA_CLI_COMMAND 指定路径')
  return found
}

/**
 * ORCA_CLI_COMMAND 给的可能是全路径、相对路径，也可能只是个命令名（比如 "orca"）。
 * 命令名要按 Windows 的习惯补上 .exe / .cmd / .bat 再找。
 */
function resolveExecutable(value) {
  const looksLikePath = value.includes('/') || value.includes('\\')
  if (!looksLikePath) {
    const found = findOnPath([value, `${value}.exe`, `${value}.cmd`, `${value}.bat`])
    if (found) return found
  }
  const candidates = looksLikePath ? [value, `${value}.exe`, `${value}.cmd`, `${value}.bat`] : [value]
  for (const candidate of candidates) {
    try {
      if (fs.statSync(candidate).isFile()) return path.resolve(candidate)
    } catch {
      // 不是文件就试下一个。
    }
  }
  return null
}

/** 给 cmd.exe 用的引号：带空格或特殊字符就套上双引号。 */
function quoteForCmd(value) {
  const text = String(value)
  return /[\s"&|<>^]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/** 给 sh（Git 的 ! 凭据助手走它）用的引号。 */
function quoteForShell(value) {
  return `"${String(value).replace(/\\/g, '/').replace(/"/g, '\\"')}"`
}

function isPortFree(port) {
  return new Promise((resolve) => {
    const server = net.createServer()
    server.once('error', () => resolve(false))
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)))
  })
}

function findFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      server.close(() => (port ? resolve(port) : reject(new Error('拿不到空闲端口'))))
    })
  })
}

function readTextFile(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8')
  } catch {
    return ''
  }
}

/** 取文件末尾几行，失败时好排查。 */
function tail(filePath, lines = 40) {
  const text = readTextFile(filePath).trim()
  if (!text) return '（没有输出）'
  return text.split(/\r?\n/).slice(-lines).join('\n')
}

/** 从一段输出里抠出第一个完整的 JSON 对象（serve 的输出前后可能还有别的东西）。 */
function extractFirstJsonObject(text) {
  for (let start = text.indexOf('{'); start !== -1; start = text.indexOf('{', start + 1)) {
    let depth = 0
    let inString = false
    let escaped = false
    for (let index = start; index < text.length; index += 1) {
      const char = text[index]
      if (inString) {
        if (escaped) escaped = false
        else if (char === '\\') escaped = true
        else if (char === '"') inString = false
        continue
      }
      if (char === '"') {
        inString = true
        continue
      }
      if (char === '{') depth += 1
      else if (char === '}') {
        depth -= 1
        if (depth === 0) {
          try {
            const parsed = JSON.parse(text.slice(start, index + 1))
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed
          } catch {
            // 半截 JSON，继续找下一个。
          }
          break
        }
      }
    }
  }
  return null
}

/** 在目录里递归找文件（限深），找 Orca 写的运行状态。 */
function findFile(dir, name, depth) {
  if (depth < 0) return null
  let entries
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return null
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isFile() && entry.name === name) return full
    if (entry.isDirectory()) {
      const found = findFile(full, name, depth - 1)
      if (found) return found
    }
  }
  return null
}

function readRuntimeInfo(profile) {
  const found = findFile(profile, runtimeFileName, 3)
  if (!found) return null
  try {
    return JSON.parse(fs.readFileSync(found, 'utf8'))
  } catch {
    return null
  }
}

/**
 * Windows 自带的命令行（tasklist / taskkill）按系统代码页输出，中文 Windows 上是 GBK。
 * 按 UTF-8 解会变成一串问号，所以先试 UTF-8，不成立再按 GBK 解。
 */
function decodeConsoleOutput(buffer) {
  if (!buffer) return ''
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer)
  } catch {
    try {
      return new TextDecoder('gbk').decode(buffer)
    } catch {
      return buffer.toString('utf8')
    }
  }
}

/** 进程名：只用来确认这个 pid 确实是 Orca 的服务，别误杀别的进程。 */
function processImageName(pid) {
  const result = spawnSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'])
  if (result.status !== 0) return null
  const line = decodeConsoleOutput(result.stdout)
    .split(/\r?\n/)
    .find((item) => item.includes('"'))
  if (!line) return null
  return line.split('","')[0]?.replace(/^"/, '') ?? null
}

/**
 * 停掉一个进程树。
 *
 * trusted 表示这个 pid 来自我们自己写的运行状态文件（orca-runtime.json / state.json），
 * 那它一定是我们起的 serve，直接停，不看进程名 —— Windows 上真正跑服务的是 node.exe
 * （orcad 运行时），按名字筛会把它漏掉，profile 目录就删不掉。
 * 不 trusted 的（按端口兜底找来的）才按名字筛，免得误杀别人的进程。
 */
function killProcessTree(pid, { trusted = false } = {}) {
  const image = processImageName(pid)
  if (!trusted && image && !/orca|electron/i.test(image)) {
    log(`跳过 pid ${pid}：进程名 ${image} 不像 Orca 的服务`)
    return false
  }
  const result = spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'])
  if (result.status !== 0) {
    log(`taskkill pid ${pid} 没成功：${decodeConsoleOutput(result.stderr).trim()}`)
    return false
  }
  log(`已停掉 pid ${pid}${image ? `（${image}）` : ''}`)
  return true
}

/** 按端口找占着的进程：端口没放开时用来兜底。 */
function pidsListeningOn(port) {
  const result = spawnSync('netstat', ['-ano', '-p', 'tcp'], { encoding: 'utf8' })
  if (result.status !== 0) return []
  const pids = new Set()
  for (const line of (result.stdout ?? '').split(/\r?\n/)) {
    if (!line.includes(`:${port}`)) continue
    const columns = line.trim().split(/\s+/)
    const pid = Number(columns[columns.length - 1])
    if (Number.isInteger(pid) && pid > 0) pids.add(pid)
  }
  return [...pids]
}

/**
 * 起一个 orca serve。
 * serve 的 stdout 转到文件里，再轮询到它吐出配方 JSON —— Orca 把 stdout 整个当一个 JSON 对象解析，
 * 直接继承管道会让父进程等不到 EOF（serve 一直在跑）。
 */
async function startServer(instanceId, { repoPath, port }) {
  const dir = instanceDir(instanceId)
  const profile = profileDir(instanceId)
  fs.mkdirSync(profile, { recursive: true })

  const stdoutPath = path.join(dir, serveStdoutName)
  const stderrPath = path.join(dir, serveStderrName)
  const stdoutFd = fs.openSync(stdoutPath, 'w')
  const stderrFd = fs.openSync(stderrPath, 'w')

  const orca = resolveOrcaCommand()
  const args = [
    'serve',
    '--port',
    String(port),
    '--bind',
    '127.0.0.1',
    '--pairing-address',
    `127.0.0.1:${port}`,
    '--refuse-public',
    '--project-root',
    repoPath,
    '--recipe-json',
  ]
  const env = { ...process.env, ORCA_USER_DATA_PATH: profile, ORCA_INSTANCE_ID: instanceId }

  let child
  try {
    if (/\.(cmd|bat)$/i.test(orca)) {
      child = spawn([orca, ...args].map(quoteForCmd).join(' '), [], {
        cwd: repoPath,
        env,
        detached: true,
        windowsHide: true,
        stdio: ['ignore', stdoutFd, stderrFd],
        shell: true,
      })
    } else {
      child = spawn(orca, args, {
        cwd: repoPath,
        env,
        detached: true,
        windowsHide: true,
        stdio: ['ignore', stdoutFd, stderrFd],
      })
    }
  } finally {
    fs.closeSync(stdoutFd)
    fs.closeSync(stderrFd)
  }

  // 启动器的退出码。空串表示还活着；用字符串存，免得退出码是 null 时插值出类型问题。
  let launcherExit = ''
  child.on('exit', (code) => {
    launcherExit = code === null ? 'unknown' : String(code)
  })
  child.on('error', (error) => log(`orca serve 启动出错：${error.message}`))
  child.unref()

  const deadline = Date.now() + serveReadyTimeoutMs
  let serveResult = null
  while (Date.now() < deadline) {
    const candidate = extractFirstJsonObject(readTextFile(stdoutPath))
    if (candidate && (candidate.pairingCode || candidate.connection)) {
      serveResult = candidate
      break
    }
    if (launcherExit !== '' && launcherExit !== '0') {
      throw new Error(`orca serve 退出码 ${launcherExit}\n${tail(stderrPath)}`)
    }
    await delay(pollIntervalMs)
  }
  if (!serveResult) {
    throw new Error(`orca serve 没吐出配方 JSON\n${tail(stderrPath)}`)
  }

  const runtime = readRuntimeInfo(profile)
  const endpoint =
    runtime?.transports?.find((transport) => transport?.kind === 'websocket')?.endpoint ?? `ws://127.0.0.1:${port}`

  const result = {
    ...serveResult,
    userData: {
      ...serveResult.userData,
      instanceId,
      endpoint,
      port,
      profilePath: profile,
      repoPath,
      host: os.hostname(),
    },
  }

  writeState(instanceId, {
    instanceId,
    status: 'running',
    port,
    endpoint,
    pid: Number.isInteger(runtime?.pid) ? runtime.pid : null,
    launcherPid: Number.isInteger(child.pid) ? child.pid : null,
    profilePath: profile,
    repoPath,
  })

  log(`实例 ${instanceId} 的 orca serve 起来了：${endpoint}`)
  return result
}

/**
 * 停掉 serve：先按运行状态里的 pid 杀进程树，再等端口放开。
 *
 * 端口放开才算真的停干净了 —— profile 目录里的文件还锁着的时候删不掉。
 */
async function stopServer(instanceId, state) {
  const profile = profileDir(instanceId)
  const runtime = readRuntimeInfo(profile)
  const pids = new Set()
  for (const candidate of [runtime?.pid, state?.pid, state?.launcherPid]) {
    if (Number.isInteger(candidate) && candidate > 0) pids.add(candidate)
  }
  // 这些 pid 都来自本实例自己的状态文件，可以直接停。
  for (const pid of pids) killProcessTree(pid, { trusted: true })

  const port = Number(state?.port ?? 0)
  if (port <= 0) return
  const deadline = Date.now() + stopTimeoutMs
  while (Date.now() < deadline && !(await isPortFree(port))) await delay(500)
  if (await isPortFree(port)) return
  // 端口还被占着：占着的多半是还没退干净的 serve，再兜底停一次。
  for (const pid of pidsListeningOn(port)) killProcessTree(pid, { trusted: true })
  const second = Date.now() + 5_000
  while (Date.now() < second && !(await isPortFree(port))) await delay(500)
  if (!(await isPortFree(port))) {
    log(`端口 ${port} 还是有人占着，实例目录可能删不干净`)
  }
}

/** 删实例目录：进程刚退的时候文件还锁着，删会 EPERM，所以重试一会儿。 */
function removeInstanceDir(instanceId) {
  const dir = instanceDir(instanceId)
  const deadline = Date.now() + 15_000
  for (;;) {
    try {
      fs.rmSync(dir, { recursive: true, force: true })
      return
    } catch (error) {
      if (Date.now() >= deadline) {
        throw new Error(`删实例目录失败：${error instanceof Error ? error.message : String(error)}`)
      }
      sleepSync(500)
    }
  }
}

/** 同步等一会儿（fs.rmSync 是同步的，不能用 await）。 */
function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

async function create() {
  const payload = (await readLifecyclePayload()) ?? {}
  const instanceId = resolveInstanceId(payload)
  if (!instanceId) throw new Error('拿不到实例 id（ORCA_VM_INSTANCE_ID 是空的）')
  const repoPath = resolveRepoPath(payload)
  const port = await findFreePort()
  const result = await startServer(instanceId, { repoPath, port })
  process.stdout.write(`${JSON.stringify(result)}\n`)
}

async function suspend() {
  const payload = (await readLifecyclePayload()) ?? {}
  const instanceId = resolveInstanceId(payload)
  if (!instanceId) throw new Error('拿不到实例 id（ORCA_VM_INSTANCE_ID 是空的）')
  const state = readState(instanceId)
  await stopServer(instanceId, state)
  writeState(instanceId, { ...state, instanceId, status: 'suspended' })
  log(`实例 ${instanceId} 已挂起，profile 留在 ${profileDir(instanceId)}`)
}

async function resume() {
  const payload = (await readLifecyclePayload()) ?? {}
  const instanceId = resolveInstanceId(payload)
  if (!instanceId) throw new Error('拿不到实例 id（ORCA_VM_INSTANCE_ID 是空的）')
  const state = readState(instanceId)
  const repoPath = state?.repoPath ?? resolveRepoPath(payload)
  const previousPort = Number(state?.port ?? 0)
  const port = previousPort > 0 && (await isPortFree(previousPort)) ? previousPort : await findFreePort()
  const result = await startServer(instanceId, { repoPath, port })
  process.stdout.write(`${JSON.stringify(result)}\n`)
}

async function destroy() {
  const payload = (await readLifecyclePayload()) ?? {}
  const instanceId = resolveInstanceId(payload)
  if (!instanceId) {
    log('destroy 没拿到实例 id，没有可清理的东西')
    return
  }
  const state = readState(instanceId)
  await stopServer(instanceId, state)
  removeInstanceDir(instanceId)
  log(`实例 ${instanceId} 已销毁`)
}

/** 装依赖：跟仓库的锁文件一致，只用本地 store 优先。 */
function installDependencies(repoPath) {
  const manager = resolvePackageManager(repoPath)
  const args = ['install', '--frozen-lockfile', '--prefer-offline']
  const isBatch = /\.(cmd|bat)$/i.test(manager)
  const result = spawnSync(isBatch ? [manager, ...args].map(quoteForCmd).join(' ') : manager, isBatch ? [] : args, {
    cwd: repoPath,
    encoding: 'utf8',
    shell: isBatch,
  })
  if (result.error) throw new Error(`装依赖失败：${result.error.message}`)
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim()
  if (result.status !== 0) {
    throw new Error(`装依赖失败（退出码 ${result.status}）\n${output.split(/\r?\n/).slice(-60).join('\n')}`)
  }
  const lines = output.split(/\r?\n/).filter((line) => line.trim())
  for (const line of lines.slice(-15)) process.stdout.write(`${line}\n`)
  log('依赖装好了')
}

function resolvePackageManager(repoPath) {
  const candidates = [
    ['pnpm-lock.yaml', ['pnpm.cmd', 'pnpm.exe', 'pnpm']],
    ['yarn.lock', ['yarn.cmd', 'yarn']],
    ['package-lock.json', ['npm.cmd', 'npm']],
  ]
  for (const [lockFile, names] of candidates) {
    if (!fs.existsSync(path.join(repoPath, lockFile))) continue
    const found = findOnPath(names)
    if (found) return found
  }
  throw new Error('找不到包管理器（pnpm / yarn / npm 都不在 PATH 上）')
}

/**
 * 给本工作区配 Git 凭据助手：令牌只从环境变量取，不写盘、不进仓库、不进提交。
 *
 * 三步：
 * 1. 先把继承来的 helper 列表清空（全局的 gh、系统级的 GCM），再只留我们这一条。
 *    空值会清掉已累积的 helper；本地配置最后读，所以它最后生效，gh 与 GCM 都不会被问到。
 * 2. 关掉 askpass：没有令牌时 git 会弹 GUI 问框，在没人接的终端里会挂住十几秒。
 *    关掉以后没有令牌就快速失败（配合 GIT_TERMINAL_PROMPT=0）。
 */
function configureGitCredentialHelper(repoPath) {
  const value = `!${quoteForShell(process.execPath)} ${quoteForShell(scriptPath)} credential-helper`
  const steps = [
    ['config', '--local', '--replace-all', 'credential.https://github.com.helper', ''],
    ['config', '--local', '--add', 'credential.https://github.com.helper', value],
    ['config', '--local', '--replace-all', 'core.askPass', ''],
  ]
  for (const args of steps) {
    const result = spawnSync('git', args, {
      cwd: repoPath,
      encoding: 'utf8',
    })
    if (result.error) {
      log(`配 Git 凭据助手失败：${result.error.message}`)
      return false
    }
    if (result.status !== 0) {
      log(`配 Git 凭据助手失败：${(result.stderr ?? '').trim()}`)
      return false
    }
  }
  log('已给本工作区配好 Git 凭据助手（令牌只从环境变量取）')
  return true
}

async function setup() {
  const repoPath = repoRoot()
  installDependencies(repoPath)
  configureGitCredentialHelper(repoPath)
}

/** Git 凭据助手：只回答「取」，别的操作不出声；没有令牌就什么都不打印。 */
async function credentialHelper() {
  const operation = process.argv.at(-1)
  if (operation === 'store' || operation === 'erase') return
  const request = await readStdinText(5_000)
  const host = credentialField(request, 'host')
  if (host && host !== 'github.com') return
  const token = resolveGitToken()
  if (!token) return
  process.stdout.write(`username=x-access-token\npassword=${token}\n`)
}

function credentialField(request, key) {
  for (const line of request.split(/\r?\n/)) {
    const separator = line.indexOf('=')
    if (separator === -1) continue
    if (line.slice(0, separator) === key) return line.slice(separator + 1)
  }
  return ''
}

/** 令牌来源：环境变量优先，其次 gh 自己存的（可用 ORCA_VM_DISABLE_GH_CREDENTIAL=1 关掉）。 */
function resolveGitToken() {
  const fromEnv = process.env.GH_TOKEN?.trim() || process.env.GITHUB_TOKEN?.trim()
  if (fromEnv) return fromEnv
  if (process.env.ORCA_VM_DISABLE_GH_CREDENTIAL === '1') return null
  const result = spawnSync('gh', ['auth', 'token'], { encoding: 'utf8' })
  if (result.status !== 0) return null
  return (result.stdout ?? '').trim() || null
}

async function main() {
  const mode = process.argv[2] ?? ''
  const requested = process.env.ORCA_RECIPE_RESULT_SCHEMA_VERSION?.trim()
  if (requested && requested !== '1') {
    throw new Error(`这个配方只出 schemaVersion 1，Orca 要的是 ${requested}（provisioned-root 不支持）`)
  }
  switch (mode) {
    case 'create':
      await create()
      break
    case 'suspend':
      await suspend()
      break
    case 'resume':
      await resume()
      break
    case 'destroy':
      await destroy()
      break
    case 'setup':
      await setup()
      break
    case 'setup-git':
      configureGitCredentialHelper(repoRoot())
      break
    case 'credential-helper':
      await credentialHelper()
      break
    default:
      log(`用法：node ${path.basename(scriptPath)} <create|suspend|resume|destroy|setup|setup-git|credential-helper>`)
      process.exitCode = 2
  }
}

main().catch((error) => {
  log(`失败：${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
})
