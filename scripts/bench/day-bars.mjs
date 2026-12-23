// SPDX-License-Identifier: AGPL-3.0-only
// 全市场日线存档回补的基准（#2973）：模拟「面板开着、服务在后台一天一天回补」，量服务进程的常驻内存与每天占主线程多久。
// 用法：pnpm bench:day-bars [--days=260] [--roll=5] [--data=目录] [--refill=60] [--service=packages/service] [--json=文件]
//   --days    回补多少个交易日（最多 260，存档只留这么多）。
//   --roll    回补满 260 天以后再往前走几个交易日，每天多一个新包（日历整体前移）；没补满就不走。
//   --data    存档放在哪个目录，跑完留着；不写就用临时目录、跑完删掉。
//   --refill  不从头回补：把 --data 里存好的文件去掉基准指数再连（老用户升级后的样子），看它从最新一天往回重取这么多天。
//   --service 服务包的目录：指到另一份检出，同一个脚本就能量改之前的。
// 量法：
//   假上游在子进程里（它的内存不算进来），按通达信盘后包的格式现造约 5600 只股票加五只基准指数，涨停、跌停、停牌、除权、新股、退市、改名都有，数由序号定死。
//   这个进程就是服务里的那一块：经 ashareAdapter 连上，存下一天就把 PANELS 里的表各取一次，取完才放下一个包，两次跑每天做的事一样。
//   rss 每 20 毫秒看一次、取这一天里最高的；busy 是这一天主线程忙了多少毫秒（事件循环的 active），block 是最长一次没让出来多久。
//   digest 是取到的所有表的摘要：改前改后应当一个字不差。
// 要先编原生模块（pnpm --filter @katanaview/data-engine build:native）。整机要留 2 GB 以上空闲内存。
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire, register } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { monitorEventLoopDelay, performance } from 'node:perf_hooks'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { gunzipSync, gzipSync } from 'node:zlib'

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .filter((arg) => arg.startsWith('--'))
    .map((arg) => arg.slice(2).split('='))
    .map(([key, value]) => [key, value ?? 'true']),
)
const service = resolve(args.service ?? join(fileURLToPath(import.meta.url), '../../../packages/service'))
// 服务的源码引入不带扩展名，Node 直接跑要先登记解析钩子（同 standalone.ts）。
register(pathToFileURL(join(service, 'src/dev/ts-resolve.mjs')).href)
const ashare = (file) => import(pathToFileURL(join(service, 'src/exchanges/ashare', file)).href)
const { wantedDays } = await ashare('day-bars.ts')

/** 回补时的「今天」晚上，与它之后要走的几个交易日。 */
const LAST = '2026-12-21'
const ROLL_UNTIL = '2027-01-15'
const at20 = (date) => Date.parse(`${date}T20:00:00+08:00`)

if (args.upstream) serveUpstream()
else {
  await main()
  process.exit(0) // 停在半路的那一轮补数不等了
}

function serveUpstream() {
  const { zipSync } = createRequire(join(service, 'package.json'))('fflate')
  const calendar = wantedDays(ROLL_UNTIL, 300).reverse()
  const dayAt = new Map(calendar.map((date, at) => [date.replaceAll('-', ''), at]))
  const seq = (from, count) => Array.from({ length: count }, (_, i) => String(from + i).padStart(6, '0'))
  const stocks = [
    ...seq(600000, 1000).map((code) => ['sh', code, 10]),
    ...seq(603000, 700).map((code) => ['sh', code, 10]),
    ...seq(688001, 600).map((code) => ['sh', code, 20]),
    ...seq(1, 900).map((code) => ['sz', code, 10]),
    ...seq(2001, 700).map((code) => ['sz', code, 10]),
    ...seq(300001, 1400).map((code) => ['sz', code, 20]),
    ...seq(920001, 300).map((code) => ['bj', code, 30]),
  ]
  const indices = [
    ['sh', '000002'],
    ['sh', '000688'],
    ['sz', '399107'],
    ['sz', '399102'],
    ['bj', '899050'],
  ]
  const cent = (value) => Math.round(value * 100) / 100
  const random = (seed) => () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  /** 一只票的全部日子：[昨收, 开, 高, 低, 收]，没有它的日子是 null。 */
  const walks = stocks.map(([, , limit], index) => {
    const next = random(index + 1)
    const from = index % 80 === 7 ? 40 + Math.floor(next() * 250) : 0
    const until = index % 250 === 9 ? 60 + Math.floor(next() * 220) : calendar.length
    let close = 5 + next() * 60
    return calendar.map((_, at) => {
      if (at < from || at >= until) return null
      const prev = cent(next() < 0.002 ? close * 0.97 : close)
      if (next() < 0.002) return [prev, 0, 0, 0, (close = prev)]
      const [up, down] = [cent(prev * (1 + limit / 100)), cent(prev * (1 - limit / 100))]
      const dice = next()
      close = dice < 0.03 ? up : dice < 0.04 ? down : cent(prev * (0.98 + next() * 0.041))
      const open = cent((prev + close) / 2)
      const high = next() < 0.01 ? up : Math.max(open, close)
      return [prev, open, high, Math.min(open, close), close]
    })
  })
  const nameOf = (index, at) => `${index % 40 === 3 && at % 150 > 75 ? 'ST' : ''}S${index}`
  const packed = (ymd) => {
    const at = dayAt.get(ymd)
    if (at === undefined) return null
    const files = {}
    for (const prefix of ['sh', 'sz', 'bj']) {
      const rows = [
        ...stocks.flatMap(([venue, code], index) =>
          venue === prefix && walks[index][at] ? [[code, nameOf(index, at), walks[index][at]]] : [],
        ),
        ...indices.flatMap(([venue, code], index) => {
          const level = (day) => cent(1000 * (index + 1) * (1 + 0.1 * Math.sin((day + index) / 9)))
          return venue === prefix ? [[code, `I${index}`, [level(at - 1), ...Array(4).fill(level(at))]]] : []
        }),
      ]
      const cod = new Uint8Array(150 * rows.length)
      const md1 = new DataView(new ArrayBuffer(512 * rows.length))
      for (const [row, [code, name, [prev, open, high, low, close]]] of rows.entries()) {
        cod.set(Buffer.from(code, 'ascii'), row * 150)
        new DataView(cod.buffer).setUint16(row * 150 + 32, row, true)
        cod.set(Buffer.from(name, 'ascii'), row * 150 + 40)
        for (const [field, value] of Object.entries({
          4: prev,
          12: open,
          20: high,
          28: low,
          36: close,
          72: close * 1e6,
        }))
          md1.setFloat64(row * 512 + Number(field), value, true)
        md1.setBigUint64(row * 512 + 56, 1_000_000n, true)
      }
      files[`${prefix}${ymd.slice(2)}.cod`] = cod
      files[`${prefix}${ymd.slice(2)}.md1`] = new Uint8Array(md1.buffer)
    }
    return zipSync(files, { level: 1 })
  }
  const server = createServer((request, response) => {
    const body = packed(/^\/tdx\/(\d{8})\.zip$/.exec(request.url)?.[1])
    response.writeHead(body ? 200 : 404).end(body)
  })
  server.listen(0, '127.0.0.1', () => process.send(server.address().port))
}

async function main() {
  const { ashareAdapter, ASHARE_ENDPOINTS } = await ashare('index.ts')
  const upstream = spawn(
    process.execPath,
    [...process.execArgv, fileURLToPath(import.meta.url), '--upstream', `--service=${service}`],
    { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] },
  )
  const dataDir = args.data ? resolve(args.data) : mkdtempSync(join(tmpdir(), 'bench-day-bars-'))
  try {
    const port = await new Promise((done, fail) => upstream.once('message', done).once('exit', fail))
    if (args.refill) dropIndices(join(dataDir, 'ashare', 'day-bars'))
    const days = Number(args.refill ?? args.days ?? 260)
    const result = await run({ port, dataDir, days, roll: days === 260 ? Number(args.roll ?? 5) : 0 })
    if (args.json) writeFileSync(args.json, `${JSON.stringify(result, null, 1)}\n`)
  } finally {
    upstream.kill()
    if (!args.data) rmSync(dataDir, { recursive: true, force: true })
  }

  function dropIndices(folder) {
    for (const name of readdirSync(folder).filter((file) => file.endsWith('.json.gz'))) {
      const { date, rows } = JSON.parse(gunzipSync(readFileSync(join(folder, name))).toString('utf8'))
      writeFileSync(join(folder, name), gzipSync(JSON.stringify({ date, rows })))
    }
  }

  async function run({ port, dataDir, days, roll }) {
    /** 用到日线存档、不要板块成分的几张表，就是看板上那几格。 */
    const PANELS = [
      ['cn.marketPhase', { days: 60 }],
      ['cn.limitLadder', {}],
      ['cn.abnormalEdge', {}],
      ['cn.periodRank', { days: '20' }],
      ['cn.rps', {}],
      ['cn.newHigh', {}],
      ['cn.sentimentHistory', { days: 20 }],
    ]
    const nothing = `http://127.0.0.1:${port}/none`
    const endpoints = Object.fromEntries(
      Object.entries(ASHARE_ENDPOINTS).map(([key, value]) => [key, Array.isArray(value) ? [nothing] : nothing]),
    )
    endpoints.tdxPackage = `http://127.0.0.1:${port}/tdx/`
    let now = at20(LAST)
    let stored = 0
    let release = () => {}
    let gate = Promise.resolve()
    let finished
    let ticks = []
    const wanted = { count: days, done: new Promise((done) => (finished = done)) }
    const hash = createHash('sha256')
    const samples = []
    let peak = 0
    const rssStart = Math.round(process.memoryUsage.rss() / 1_048_576)
    const sampler = setInterval(() => (peak = Math.max(peak, process.memoryUsage.rss())), 20)
    const delay = monitorEventLoopDelay({ resolution: 5 })
    const signal = new AbortController().signal

    const adapter = ashareAdapter({
      endpoints,
      dataDir,
      now: () => now,
      schedule: { now: () => now, every: (_ms, tick) => (ticks.push(tick), () => {}) },
      // 上一天的表都取完了才给下一个包；够数了就停在那里。
      fetch: async (url, init) => {
        if (String(url).includes('/tdx/')) {
          await gate
          if (stored >= wanted.count) await new Promise(() => {})
        }
        return fetch(url, init)
      },
      log: (message) => {
        const date = /存下了 (\S+)/.exec(message)?.[1]
        if (!date) return
        gate = new Promise((done) => (release = done))
        void look(date)
      },
    })
    const source = adapter.open({ now: () => now, every: () => () => {} })

    async function look(date) {
      const loop = performance.eventLoopUtilization()
      delay.reset()
      delay.enable()
      for (const [dataset, params] of PANELS) {
        const table = await source.query(dataset, params, signal).catch((error) => ({ rows: error.message }))
        hash.update(JSON.stringify([date, dataset, table.asOf, table.source?.incomplete, table.rows]))
      }
      const { active } = performance.eventLoopUtilization(loop)
      delay.disable()
      const mb = (bytes) => Math.round(bytes / 1_048_576)
      peak = Math.max(peak, process.memoryUsage.rss())
      const { external, heapUsed } = process.memoryUsage()
      const sample = {
        stored: ++stored,
        date,
        rss: mb(peak),
        heap: mb(heapUsed),
        external: mb(external),
        busy: Math.round(active),
        block: Math.round(delay.max / 1e6),
      }
      samples.push(sample)
      if (stored % 20 === 0 || stored <= 1 || stored > days) console.log(JSON.stringify(sample))
      peak = 0
      release()
      if (stored >= wanted.count) finished()
    }

    await wanted.done
    for (const date of wantedDays(ROLL_UNTIL, 60)
      .filter((day) => day > LAST)
      .reverse()
      .slice(0, roll)) {
      now = at20(date)
      await new Promise((done) => {
        finished = done
        wanted.count++
        for (const tick of ticks) tick()
        // 上一轮补数可能还没收尾，跑着的时候点它不算数：隔一会儿再点。
        const again = setInterval(() => {
          if (stored >= wanted.count) clearInterval(again)
          else for (const tick of ticks) tick()
        }, 500)
      })
    }
    clearInterval(sampler)
    const of = (key) => samples.map((sample) => sample[key]).sort((a, b) => a - b)
    const middle = (key) => of(key)[Math.floor(samples.length / 2)]
    const summary = {
      rssStart,
      rssPeak: of('rss').at(-1),
      rssLast: samples.at(-1).rss,
      busyMedian: middle('busy'),
      busyLast: samples.at(-1).busy,
      blockMedian: middle('block'),
      blockMax: of('block').at(-1),
      digest: hash.digest('hex').slice(0, 16),
    }
    console.log(JSON.stringify(summary))
    return { summary, samples }
  }
}
