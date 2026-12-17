// SPDX-License-Identifier: AGPL-3.0-only
// 录新闻夹具（XartLab/KATANAview#2189 规格第 13 节「录」）：在 newsnow 的真服务上，把浏览器测试会发的每个请求的响应原样存进
// e2e/fixtures/news/before.json（加订阅源之前）与 after.json（加源并采了一轮之后）。假新闻服务（packages/service/src/dev/fake-newsnow.ts）照它回放。
//
// 用法：
//   node scripts/record-news-fixtures.mjs <newsnow 目录> [--days 2026-06-01:2026-11-27[,from:to…]]
// newsnow 目录：2233admin/newsnow 的检出（用 eba18ff 或它之后的提交），已 `pnpm install` 与 `pnpm build`（要有 dist/output/server/index.mjs）。
// 它只读：样本库、采集库都建在系统临时目录里，只有 tsx 跑样本脚本时往它的 scripts/ 里临时放一个文件，跑完删掉。
// 做的事：
//   1. 起 node-server（COLLECT_ENABLED=false，不连外网），用 newsnow 自己的写库路径写样本（golden.mjs）；标注是写进库的，不是模型的输出。
//   2. 录第一阶段：面板、事件栏、区间、当日事件、品种详情的读请求，加上订阅源的预览（本地 RSS，USER_SOURCES_ALLOW_PRIVATE=true）。
//   3. 加订阅源（preview → add），重启并只采这一个源一轮，再录第二阶段。
// 没录到的请求浏览器测试里回 500：多发了新的请求，先在 scripts/news-fixtures/requests.mjs 加，再重录。
import { execFileSync, spawn } from 'node:child_process'
import { copyFileSync, createReadStream, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createServer as createNetServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { buildPlan } from './news-fixtures/golden.mjs'
import { READS, RSS_PORT, SOURCE_READS, daysRequests } from './news-fixtures/requests.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..')
const OUT_DEFAULT = join(ROOT, 'e2e/fixtures/news')
const RSS_URL = `http://127.0.0.1:${RSS_PORT}/katana-e2e.rss`
const SLUG = 'katana-e2e'

const args = process.argv.slice(2)
const flag = (name) => {
  const at = args.indexOf(`--${name}`)
  return at === -1 ? undefined : args[at + 1]
}
const newsnow = args.find((arg, at) => !arg.startsWith('--') && !args[at - 1]?.startsWith('--'))
if (!newsnow) {
  console.error('用法：node scripts/record-news-fixtures.mjs <newsnow 目录> [--days from:to,...] [--out 目录]')
  process.exit(2)
}
const nn = resolve(newsnow)
const outDir = resolve(flag('out') ?? OUT_DEFAULT)
const ranges = (flag('days') ?? '2026-06-01:2026-11-27').split(',').map((one) => {
  const [from, to] = one.split(':')
  return { from, to }
})
const server = join(nn, 'dist/output/server/index.mjs')

const git = (...a) => execFileSync('git', ['-C', nn, ...a], { encoding: 'utf8' }).trim()
const commit = git('rev-parse', 'HEAD')
if (git('status', '--porcelain', '--', 'server') !== '')
  throw new Error('newsnow 的 server/ 有未提交的改动，录下的不是一个提交')

const work = mkdtempSync(join(tmpdir(), 'katana-news-record-'))
mkdirSync(join(work, '.data'), { recursive: true })
const cleanup = []
const finish = () => {
  for (const undo of cleanup.splice(0).reverse()) {
    try {
      undo()
    } catch {
      // 清理不影响结果
    }
  }
  rmSync(work, { recursive: true, force: true })
}
process.on('exit', finish)

async function freePort() {
  return await new Promise((done, fail) => {
    const probe = createNetServer()
    probe.once('error', fail)
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address()
      probe.close(() => done(port))
    })
  })
}

/** 起 newsnow 的 node-server；返回 { url, stop }。 */
async function startServer(env) {
  const port = await freePort()
  const child = spawn(process.execPath, [server], {
    cwd: work,
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      PORT: String(port),
      NITRO_PORT: String(port),
      HOST: '127.0.0.1',
      NITRO_HOST: '127.0.0.1',
      INIT_TABLE: 'true',
      USER_SOURCES_ALLOW_PRIVATE: 'true',
      ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let log = ''
  child.stdout.on('data', (chunk) => (log += chunk))
  child.stderr.on('data', (chunk) => (log += chunk))
  const url = `http://127.0.0.1:${port}`
  const stop = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return
    const exited = new Promise((done) => child.once('exit', done))
    child.kill('SIGTERM')
    await exited
  }
  cleanup.push(() => child.kill('SIGKILL'))
  for (let tries = 0; tries < 120; tries++) {
    if (child.exitCode !== null) throw new Error(`newsnow 服务退出了：${log.slice(-800)}`)
    try {
      if ((await fetch(`${url}/api/feed/meta`)).ok) return { url, stop }
    } catch {
      // 还没起来
    }
    await new Promise((done) => setTimeout(done, 500))
  }
  throw new Error(`newsnow 服务 60 秒内没起来：${log.slice(-800)}`)
}

const sorted = (query = {}) => Object.fromEntries(Object.entries(query).sort(([a], [b]) => (a < b ? -1 : 1)))

/** 发一个请求，原样记下状态与响应。 */
async function record(base, request) {
  const url = new URL(request.path, base)
  for (const [name, value] of Object.entries(request.query ?? {})) url.searchParams.set(name, value)
  const response = await fetch(url, {
    method: request.method,
    ...(request.body === undefined
      ? {}
      : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(request.body) }),
  })
  const text = await response.text()
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    parsed = text
  }
  return {
    method: request.method,
    path: request.path,
    query: sorted(request.query),
    body: request.body ?? null,
    status: response.status,
    response: parsed,
  }
}

async function recordAll(base, requests) {
  const entries = []
  for (const request of requests) entries.push(await record(base, request))
  return entries
}

/** newsnow 里写死的上限：测试核对运行器里的两处一致（规格第 3 节 `q` 一行）。读源码，读不到就报错。 */
function constantsOf() {
  const params = readFileSync(join(nn, 'server/feed/params.ts'), 'utf8')
  const service = readFileSync(join(nn, 'server/feed/service.ts'), 'utf8')
  const read = (source, name) => {
    const found = new RegExp(`export const ${name} = (\\d+)|const ${name} = (\\d+)`).exec(source)
    if (!found) throw new Error(`读不到 newsnow 的 ${name}`)
    return Number(found[1] ?? found[2])
  }
  return {
    MAX_LIMIT: read(params, 'MAX_LIMIT'),
    DEFAULT_LIMIT: read(params, 'DEFAULT_LIMIT'),
    MAX_KEYWORDS: read(params, 'MAX_KEYWORDS'),
    MAX_KEYWORD_LENGTH: read(params, 'MAX_KEYWORD_LENGTH'),
    MAX_ITEM_LENGTH: read(params, 'MAX_ITEM_LENGTH'),
    MAX_DAYS_SPAN: read(service, 'MAX_DAYS_SPAN'),
  }
}

const header = (phase) => ({
  newsnow: commit,
  recordedAt: new Date().toISOString(),
  phase,
  note: '标注（影响类型、方向、要点、题材）与标的是写进 newsnow 库的，不是模型的输出；响应原样录自 newsnow 的 node-server。',
  constants: constantsOf(),
})

// 1. 样本库
const plan = buildPlan(nn)
const planPath = join(work, 'plan.json')
writeFileSync(planPath, JSON.stringify(plan))
const seedPath = join(nn, 'scripts/__katana-news-seed.ts')
copyFileSync(join(HERE, 'news-fixtures/seed.ts.txt'), seedPath)
cleanup.push(() => rmSync(seedPath, { force: true }))
// Windows 上 node_modules/.bin/tsx 是 sh 脚本，spawn 不了；直接用 node 跑 tsx 的入口。
execFileSync(
  process.execPath,
  [join(nn, 'node_modules/tsx/dist/cli.mjs'), seedPath, join(work, '.data/db.sqlite3'), planPath],
  {
    cwd: nn,
    stdio: 'inherit',
  },
)
rmSync(seedPath, { force: true })

// 本地 RSS
const rss = createServer((request, response) => {
  if (request.url === '/katana-e2e.rss') {
    response.writeHead(200, { 'content-type': 'application/rss+xml; charset=utf-8' })
    createReadStream(join(OUT_DEFAULT, 'katana-e2e.rss')).pipe(response)
  } else {
    response.writeHead(404).end()
  }
})
await new Promise((done) => rss.listen(RSS_PORT, '127.0.0.1', done))
cleanup.push(() => rss.close())

mkdirSync(outDir, { recursive: true })
const reads = [...READS, ...daysRequests(ranges)]

// 2. 第一阶段
console.log('起服务，录第一阶段')
let running = await startServer({ COLLECT_ENABLED: 'false' })
const before = await recordAll(running.url, [...reads, ...SOURCE_READS])
const preview = await record(running.url, {
  method: 'POST',
  path: '/api/collector/sources/preview',
  body: { url: RSS_URL },
})
if (preview.status !== 200) throw new Error(`预览失败：${JSON.stringify(preview.response)}`)
before.push(preview)
const addBody = { name: 'Katana E2E 订阅源', category: 'finance', slug: SLUG, spec: preview.response.spec }
const added = await record(running.url, { method: 'POST', path: '/api/collector/sources', body: addBody })
if (added.status !== 201) throw new Error(`添加失败：${JSON.stringify(added.response)}`)
// 假服务回放到这一条就切到第二阶段
before.push({ ...added, switchesTo: 'after' })
await running.stop()

console.log('加了订阅源，等采集一轮')
// 3. 采一轮：只采这一个源（心跳每分钟一次，最多等 150 秒）
running = await startServer({ COLLECT_ENABLED: 'true', COLLECT_SOURCES: `user:${SLUG}` })
let collected = false
for (let tries = 0; tries < 75 && !collected; tries++) {
  const probe = await (await fetch(`${running.url}/api/feed?source=user:${SLUG}&limit=200`)).json()
  collected = probe.items.length >= 6
  if (!collected) await new Promise((done) => setTimeout(done, 2000))
}
if (!collected) throw new Error('150 秒内没采到 RSS 的 6 条')
await running.stop()

// 4. 第二阶段（不再采集，库不再变）
running = await startServer({ COLLECT_ENABLED: 'false' })
const after = await recordAll(running.url, [...reads, ...SOURCE_READS])
await running.stop()

writeFileSync(join(outDir, 'before.json'), `${JSON.stringify({ ...header('before'), entries: before }, null, 1)}\n`)
writeFileSync(join(outDir, 'after.json'), `${JSON.stringify({ ...header('after'), entries: after }, null, 1)}\n`)
// 本地 RSS 服务还开着会挂住进程，写完就关。
await new Promise((done) => rss.close(done))
console.log(`录完：${before.length} + ${after.length} 个响应，newsnow ${commit.slice(0, 8)}，写在 ${outDir}`)
