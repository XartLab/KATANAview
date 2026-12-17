// SPDX-License-Identifier: AGPL-3.0-only
// CI 健康度：只读 GitHub REST（gh api），量通过率、排队、跑重活的 runner 数，找出卡住的运行。
// 来由：2026-12-14 查 CI 红灯时每一步都是手写一次性脚本，要量就要能随时重跑（#2799）。
// 用法：pnpm ci:health [天数，默认 7] [--runs 150]。重活 = 门禁与浏览器分片；名字带 light 的 runner 只跑轻活，不算。
import { execFileSync } from 'node:child_process'

const REPO = 'XartLab/KATANAview'
const args = process.argv.slice(2)
const days = Number(args.find((arg) => /^\d+$/.test(arg))) || 7
const maxRuns = Number(args[args.indexOf('--runs') + 1]) || 150

const api = (path) => JSON.parse(execFileSync('gh', ['api', path], { encoding: 'utf8', maxBuffer: 64 << 20 }))
const minutes = (from, to) => (new Date(to) - new Date(from)) / 60000
const percentile = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))]

const since = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10)
const workflow = api(`repos/${REPO}/actions/workflows`).workflows.find((item) => item.name === 'CI')
const runs = api(
  `repos/${REPO}/actions/workflows/${workflow.id}/runs?per_page=${Math.min(maxRuns, 100)}&created=%3E%3D${since}`,
).workflow_runs.slice(0, maxRuns)

const counts = {}
for (const run of runs) {
  const key = `${run.event} ${run.conclusion ?? run.status}`
  counts[key] = (counts[key] ?? 0) + 1
}
console.log(`CI 运行 ${runs.length} 次（${since} 起）`)
for (const [key, count] of Object.entries(counts).sort((a, b) => b[1] - a[1])) console.log(`  ${count}\t${key}`)

const jobs = []
for (const run of runs) {
  if (run.status === 'completed' && run.conclusion === 'skipped') continue
  for (const job of api(`repos/${REPO}/actions/runs/${run.id}/jobs?per_page=30`).jobs) jobs.push(job)
}
const heavy = jobs.filter((job) => job.runner_name && !job.runner_name.includes('light') && job.completed_at)
const runners = [...new Set(heavy.map((job) => job.runner_name))]
console.log(`\n跑重活的 runner：${runners.length} 个（${runners.join('、') || '无'}）`)

const events = heavy
  .flatMap((job) => [
    [job.started_at, 1],
    [job.completed_at, -1],
  ])
  .sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0))
let current = 0
let peak = 0
for (const [, delta] of events) peak = Math.max(peak, (current += delta))
console.log(`同时在跑的重活峰值：${peak}`)

const shards = jobs.filter((job) => job.name.startsWith('Browser tests shard') && job.started_at)
const waits = shards.map((job) => minutes(job.created_at, job.started_at)).sort((a, b) => a - b)
if (waits.length) {
  console.log(
    `浏览器分片排队（分钟）：中位 ${percentile(waits, 0.5).toFixed(1)}，p90 ${percentile(waits, 0.9).toFixed(1)}，最长 ${waits.at(-1).toFixed(0)}`,
  )
}

const judged = heavy.filter((job) => job.conclusion === 'success' || job.conclusion === 'failure')
const alone = judged.filter(
  (job) =>
    !heavy.some((other) => other !== job && other.started_at < job.completed_at && other.completed_at > job.started_at),
)
const rate = (list) =>
  list.length
    ? `${((100 * list.filter((job) => job.conclusion === 'failure').length) / list.length).toFixed(0)}%（${list.length} 个）`
    : '无'
console.log(`重活失败率：全部 ${rate(judged)}；没有别的重活同时在跑时 ${rate(alone)}`)
console.log('  独自跑还高失败率 = 不是过载，看用例本身和机器算力；两者差很多 = 并发过载。')

const stuck = api(`repos/${REPO}/actions/runs?status=queued&per_page=50`).workflow_runs.filter(
  (run) => minutes(run.created_at, Date.now()) > 30,
)
const running = api(`repos/${REPO}/actions/runs?status=in_progress&per_page=1`).total_count
console.log(`\n排队超过 30 分钟的运行：${stuck.length}；正在跑的运行：${running}`)
if (stuck.length && running === 0)
  console.log('  有排队、没有在跑：runner 很可能没接活（#1731、#2488），先看机器上的 runner 服务。')
for (const run of stuck.slice(0, 5))
  console.log(`  ${run.name}\t${run.head_branch}\t排了 ${minutes(run.created_at, Date.now()).toFixed(0)} 分钟`)
