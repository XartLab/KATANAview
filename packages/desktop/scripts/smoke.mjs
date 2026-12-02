// SPDX-License-Identifier: AGPL-3.0-only
// 外壳的冒烟验证（手动跑，不进 CI：要 Electron 二进制和显示；无头环境用 xvfb-run -a pnpm desktop:smoke）。
// 用 Playwright 的 Electron 支持起真的外壳，验证 issue #323 的验收：
//   0. 界面语言固定成中文（启动参数 --lang=zh-CN，应用跟随浏览器语言），断言按中文写；先在欢迎页看到「已连接本机服务」并进工作台（#2353 起没事时欢迎页直接进工作区，两种都认）；
//   1. 工作台里本机服务的状态读状态药丸弹层的「本机服务」一节（药丸本身现在是所有连接的汇总，#1655），来源是 katana://app，页面拿得到地址与 token；
//   2. 外壳里的真服务也守住鉴权：没有 token 回 401，Host 不对、Origin 不对回 403；
//   3. 界面里的 Worker（图表的取数以后都在 Worker 里）能换票据、带 Origin katana://app 连上 WebSocket 收到 hello；
//      票据只能用一次（#324）；
//   4. 再开一个实例会退出（单实例）；
//   5. 把服务进程杀掉：界面显示「本机服务已断开」，外壳弹出提示（截全屏留证），
//      选「重启本机服务」后界面重新连上，地址与 token 都是新的；
//   6. 正常退出时服务一起走；外壳被强杀时服务也不留下。
// 用法：node scripts/smoke.mjs [可执行文件]   默认 release/linux-unpacked/katana-console；
//       node scripts/smoke.mjs --unpackaged   用 node_modules 里的 electron 跑 dist/main.cjs
// 截图写到 --out <目录>（默认系统临时目录下的 katana-desktop-smoke）。以 root 跑时自动加 --no-sandbox（容器里验证用）。
import { spawn, spawnSync } from 'node:child_process'
import { readdirSync, readFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { request } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from '@playwright/test'

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const argv = process.argv.slice(2)
const unpackaged = argv.includes('--unpackaged')
const outIndex = argv.indexOf('--out')
const outDir = resolve(outIndex >= 0 ? argv[outIndex + 1] : join(tmpdir(), 'katana-desktop-smoke'))
const given = argv.find((arg, index) => !arg.startsWith('--') && argv[index - 1] !== '--out')
const executable = unpackaged
  ? createRequire(import.meta.url)('electron')
  : resolve(given ?? join(packageRoot, 'release', 'linux-unpacked', 'katana-console'))
mkdirSync(outDir, { recursive: true })

const failures = []
const check = (ok, what) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`)
  if (!ok) failures.push(what)
}

const profile = () => mkdtempSync(join(tmpdir(), 'katana-smoke-'))
// 强杀之后 Electron 的子进程还在收尾，目录会短暂地删不掉：重试，最后删不掉也不算验证失败。
const cleanup = (directory) => {
  try {
    rmSync(directory, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 })
  } catch {
    // 留在临时目录里，系统会清。
  }
}
const launchArguments = (userData) => [
  ...(process.getuid?.() === 0 ? ['--no-sandbox'] : []),
  '--disable-gpu',
  '--lang=zh-CN',
  `--user-data-dir=${userData}`,
  ...(unpackaged ? [join(packageRoot, 'dist', 'main.cjs')] : []),
]
// 容器里没有 dbus，Electron 会白等十几秒。
const environment = { ...process.env, DBUS_SESSION_BUS_ADDRESS: '' }

const launch = (userData) =>
  electron.launch({ executablePath: executable, args: launchArguments(userData), env: environment, timeout: 60_000 })

const chip = (page) => page.locator('.kc-service-status')
// 欢迎页：状态标题（#kc-gate-title）说本机服务现在怎么样。服务正常且没事时欢迎页直接进工作区（#2353），这一页只闪一下：
// 全新的数据目录没有待确认与未读，所以看到标题或者已经在工作区（药丸出现）都算服务连上了。
const waitGate = (page, text, timeout = 30_000) =>
  page.waitForFunction(
    (expected) =>
      document.querySelector('#kc-gate-title')?.textContent === expected ||
      document.querySelector('.kc-service-status') !== null,
    text,
    { timeout },
  )
const enterWorkspace = async (page) => {
  const enter = page.getByRole('button', { name: '进入工作台' })
  if (await enter.isVisible()) await enter.click()
  await chip(page).waitFor({ state: 'visible', timeout: 30_000 })
}
// 工作台：药丸现在是连接汇总，本机服务的状态在它的弹层里（第一个 dl 是「本机服务」一节的行）。
const serviceRows = async (page) => {
  if ((await page.locator('.kc-service-pop').count()) === 0) await chip(page).click()
  return (await page.locator('.kc-service-pop .kc-service-pop-rows').last().textContent()) ?? ''
}
const waitServiceRow = async (page, text, timeout = 30_000) => {
  const start = Date.now()
  while (Date.now() - start < timeout) {
    if ((await serviceRows(page)).includes(text)) return true
    await new Promise((done) => setTimeout(done, 250))
  }
  return false
}

/** 主进程的子进程里的服务进程（utilityProcess，Node 服务）：扫 /proc。 */
function servicePids(mainPid) {
  const found = []
  for (const name of readdirSync('/proc')) {
    if (!/^\d+$/.test(name)) continue
    try {
      const stat = readFileSync(`/proc/${name}/stat`, 'utf8')
      const parent = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1])
      const command = readFileSync(`/proc/${name}/cmdline`, 'utf8')
      if (parent === mainPid && command.includes('node.mojom.NodeService')) found.push(Number(name))
    } catch {
      // 进程刚好走了。
    }
  }
  return found
}
const alive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
const until = async (condition, timeout = 10_000) => {
  const start = Date.now()
  while (Date.now() - start < timeout) {
    if (await condition()) return true
    await new Promise((done) => setTimeout(done, 100))
  }
  return false
}

const get = (url, headers) =>
  new Promise((done, fail) => {
    const { port } = new URL(url)
    const defined = Object.fromEntries(Object.entries(headers).filter(([, value]) => value !== undefined))
    request({ host: '127.0.0.1', port, path: '/health', headers: defined, agent: false }, (response) => {
      response.resume()
      response.on('end', () => done(response.statusCode))
    })
      .on('error', fail)
      .end()
  })

const screenshotScreen = (name) => {
  const result = spawnSync('import', ['-window', 'root', join(outDir, name)], { env: process.env })
  return result.status === 0
}

// ── 阶段一：连上、鉴权、单实例、杀服务看断开与提示 ──
{
  const userData = profile()
  const app = await launch(userData)
  const mainPid = app.process().pid
  const page = await app.firstWindow()
  await waitGate(page, '已连接本机服务')
  check(true, '欢迎页显示「已连接本机服务」')
  check((await page.evaluate(() => window.origin)) === 'katana://app', '界面来源是 katana://app')
  await page.screenshot({ path: join(outDir, '0-gate.png') })
  await enterWorkspace(page)
  check(await waitServiceRow(page, '已连接'), '进工作台后药丸弹层的「本机服务」一节显示「已连接」')
  await page.screenshot({ path: join(outDir, '1-connected.png') })

  const endpoint = await page.evaluate(() => window.katanaDesktop.service())
  check(
    /^http:\/\/127\.0\.0\.1:\d+$/.test(endpoint?.url ?? '') && (endpoint?.token.length ?? 0) >= 32,
    '页面经桥拿到回环地址与 token',
  )
  const good = { host: new URL(endpoint.url).host, origin: 'katana://app', authorization: `Bearer ${endpoint.token}` }
  check((await get(endpoint.url, good)) === 200, '外壳里的服务：带齐 Host、Origin、token 回 200')
  check((await get(endpoint.url, { ...good, authorization: undefined })) === 401, '没有 token 回 401')
  check((await get(endpoint.url, { ...good, host: 'localhost' })) === 403, 'Host 不对回 403')
  check((await get(endpoint.url, { ...good, origin: 'http://evil.example' })) === 403, 'Origin 不对回 403')

  // Worker 里换票据、连 WebSocket：Worker 的来源是创建它的页面（katana://app），服务按 Origin 校验，连得上就说明 Worker 的 Origin 对。
  const worker = await page.evaluate(
    ({ url, token }) =>
      new Promise((done) => {
        const source = `
          const wait = (ws) => new Promise((resolve) => {
            ws.onmessage = (event) => resolve({ opened: true, frame: JSON.parse(event.data), protocol: ws.protocol })
            ws.onclose = () => resolve({ opened: false })
          })
          self.onmessage = async ({ data: { url, token } }) => {
            const reply = await fetch(url + '/ticket', { method: 'POST', headers: { authorization: 'Bearer ' + token } })
            const { ticket } = await reply.json()
            const connect = () => new WebSocket(url.replace('http', 'ws') + '/ws', ['katana.v6', 'ticket.' + ticket])
            const first = connect()
            const connected = await wait(first)
            first.close(1000)
            const reused = await wait(connect())
            self.postMessage({ origin: self.origin, connected, reusedOpened: reused.opened })
          }`
        const instance = new Worker(URL.createObjectURL(new Blob([source])))
        instance.onmessage = (event) => done(event.data)
        instance.onerror = (event) => done({ error: String(event.message) })
        instance.postMessage({ url, token })
      }),
    { url: endpoint.url, token: endpoint.token },
  )
  check(worker.origin === 'katana://app', `Worker 的来源是 katana://app（${worker.origin ?? worker.error}）`)
  check(
    worker.connected?.opened === true &&
      worker.connected.frame?.type === 'hello' &&
      worker.connected.protocol === 'katana.v6',
    'Worker 换到票据、连上 WebSocket（Origin katana://app），收到 hello，子协议是 katana.v6',
  )
  check(worker.reusedOpened === false, '同一张票据第二次用被拒（一次性）')

  const second = spawn(executable, launchArguments(userData), { env: environment, stdio: 'ignore' })
  const secondExited = await new Promise((done) => {
    const timer = setTimeout(() => done(false), 15_000)
    second.once('exit', () => (clearTimeout(timer), done(true)))
  })
  if (!secondExited) second.kill('SIGKILL')
  check(secondExited, '再开一个实例会自己退出（单实例）')
  check(await chip(page).isVisible(), '原来的窗口还在')

  const pids = servicePids(mainPid)
  check(pids.length === 1, `找到唯一的服务进程（${pids.join(',') || '无'}）`)
  process.kill(pids[0], 'SIGKILL')
  check(await waitServiceRow(page, '已断开'), '杀掉服务进程后药丸弹层的「本机服务」一节显示「已断开」')
  await page.screenshot({ path: join(outDir, '2-disconnected.png') })
  await new Promise((done) => setTimeout(done, 1500))
  const shot = screenshotScreen('3-restart-dialog.png')
  console.log(
    shot
      ? `INFO  全屏截图（含外壳的重启提示）：${join(outDir, '3-restart-dialog.png')}`
      : 'INFO  没有 import（ImageMagick），跳过全屏截图',
  )
  process.kill(mainPid, 'SIGKILL')
  cleanup(userData)
}

// ── 阶段二：选「重启本机服务」，重新连上；正常退出时服务一起走 ──
{
  const userData = profile()
  const app = await launch(userData)
  const mainPid = app.process().pid
  const page = await app.firstWindow()
  await waitGate(page, '已连接本机服务')
  await enterWorkspace(page)
  check(await waitServiceRow(page, '已连接'), '进工作台，本机服务显示「已连接」')
  const before = await page.evaluate(() => window.katanaDesktop.service())
  // 原生对话框没法在无头环境里点：记下外壳传给它的选项，自动选第一个按钮「重启本机服务」。
  await app.evaluate(({ dialog }) => {
    globalThis.dialogCalls = []
    dialog.showMessageBox = async (...args) => {
      globalThis.dialogCalls.push(args.at(-1))
      return { response: 0, checkboxChecked: false }
    }
  })
  const [pid] = servicePids(mainPid)
  process.kill(pid, 'SIGKILL')
  check(
    await until(async () => (await app.evaluate(() => globalThis.dialogCalls.length)) === 1),
    '服务被杀后外壳弹出提示',
  )
  const options = (await app.evaluate(() => globalThis.dialogCalls))[0]
  check(
    JSON.stringify(options?.buttons) === JSON.stringify(['重启本机服务', '退出']),
    '提示的按钮是「重启本机服务」「退出」',
  )
  check(await waitServiceRow(page, '已连接', 45_000), '重启之后「本机服务」一节重新显示「已连接」（没有刷新页面）')
  const after = await page.evaluate(() => window.katanaDesktop.service())
  check(after.token !== before.token && after.url !== before.url, '重启后端口与 token 都是新的')
  await page.screenshot({ path: join(outDir, '4-reconnected.png') })

  const [restarted] = servicePids(mainPid)
  const exited = new Promise((done) => app.process().once('exit', done))
  await app.evaluate(({ app: electronApp }) => electronApp.quit())
  await Promise.race([exited, new Promise((done) => setTimeout(done, 15_000))])
  check(!alive(mainPid), '正常退出：外壳退出')
  check(!alive(restarted), '正常退出：服务进程一起走了')
  cleanup(userData)
}

// ── 阶段三：外壳被强杀，服务不留下 ──
{
  const userData = profile()
  const app = await launch(userData)
  const mainPid = app.process().pid
  const page = await app.firstWindow()
  await waitGate(page, '已连接本机服务')
  const [pid] = servicePids(mainPid)
  process.kill(mainPid, 'SIGKILL')
  check(await until(() => !alive(pid), 10_000), '外壳被强杀：服务进程不留下')
  cleanup(userData)
}

console.log(failures.length === 0 ? '\n全部通过' : `\n${failures.length} 项失败：\n- ${failures.join('\n- ')}`)
process.exit(failures.length === 0 ? 0 : 1)
