// SPDX-License-Identifier: AGPL-3.0-only
// pnpm sweep:panels [面板…]：把面板在三种大小下打开，列出能自动认的毛病（字被切、字压字、控件出界、点了没反应、
// 大段说明、坏值、对比度、打开后自己跳动），再喂超长、一行、空的数据各看一遍。不给面板名就查全部，约 15 分钟。面板名是目录里的种类，内置工具写工具编号，例：orderTicket cn-auction。
// 结果在 test-results/panel-sweep/：findings.jsonl 一行一条，*.png 是截图。只列清单，不判红。
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'

const wanted = process.argv.slice(2)
const dir = resolve('test-results/panel-sweep')
rmSync(dir, { recursive: true, force: true })
mkdirSync(dir, { recursive: true })
const [items, out] = [`${dir}/items.json`, `${dir}/findings.jsonl`]
const run = (args, env) => {
  const { status } = spawnSync('pnpm', ['exec', ...args], {
    stdio: 'inherit',
    shell: true,
    env: { ...process.env, SWEEP_ITEMS: items, ...env },
  })
  if (status !== 0) process.exit(status ?? 1)
}
run(['vp', 'test', 'run', 'src/panels/catalog-list.test.ts'])
const all = JSON.parse(readFileSync(items, 'utf8'))
const picked = wanted.length ? all.filter((item) => wanted.includes(item.tool ?? item.kind)) : all
const unknown = wanted.filter((name) => !all.some((item) => (item.tool ?? item.kind) === name))
if (unknown.length) throw new Error(`目录里没有：${unknown.join('、')}`)
writeFileSync(items, JSON.stringify(picked))
const axe = process.env.SWEEP_AXE ?? ''
if (!axe) console.log('没给 SWEEP_AXE（axe-core 的 axe.min.js 路径），不查对比度和读屏那几条')
run(['playwright', 'test', '-c', 'playwright.sweep.config.ts', `--workers=${process.env.SWEEP_WORKERS ?? 6}`], {
  SWEEP_OUT: out,
  SWEEP_AXE: axe,
  SWEEP_SHOTS: dir,
  E2E_GROUP: 'panel',
})
const found = existsSync(out)
  ? readFileSync(out, 'utf8')
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line))
  : []
const count = Map.groupBy(found, (f) => f.rule)
for (const [rule, list] of [...count].sort((a, b) => b[1].length - a[1].length))
  console.log(`${String(list.length).padStart(5)}  ${rule}  ${new Set(list.map((f) => f.panel)).size} 个面板`)
if (wanted.length)
  for (const f of found)
    console.log(`${f.panel} | ${f.rule} | ${f.sizes.join(' ')} | ${f.what} | ${f.where} | ${f.text}`)
console.log(`${picked.length} 个面板，${found.length} 条，${out}`)
