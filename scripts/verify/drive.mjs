// SPDX-License-Identifier: AGPL-3.0-only
// pnpm verify drive <旅程> [--headed]：在 launch --lane 起好的车道上跑一条旅程，出证据包。
// 旅程是 e2e/journeys/<名字>.journey.ts（verify 专用）或 jNN-<名字>.spec.ts（冒烟集里的流程），Playwright 写，可重放，每步是「动作 → 断言用户看到的」。
// 探索式走查用 agent-browser（见技能），不当验收。
// 证据包：.verify/<短提交>-<旅程>/（KATANA_VERIFY_OUT 可换）下的 manifest.json、每步截图、terminal.txt；每次重跑覆盖同名的包。
// 一分钟规矩：整条旅程超过 60 秒，manifest 里标 overBudget: true，这里也打红。
import { spawn } from 'node:child_process'
import { createWriteStream, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  fmtSeconds,
  httpStatus,
  isDirty,
  mark,
  parseArgs,
  pidAlive,
  readState,
  ROOT,
  shortCommit,
  VERIFY_DIR,
} from './common.mjs'

const JOURNEYS = join(ROOT, 'e2e', 'journeys')

/** 旅程名 → 文件（相对仓库根）；名字可以是 ashare-board，也可以是 j01 或 j01-first-open。 */
export function findJourney(name, files = readdirSync(JOURNEYS)) {
  const exact = files.find((file) => file === `${name}.journey.ts` || file === `${name}.spec.ts`)
  const prefixed = files.filter((file) => /^j\d\d-.*\.spec\.ts$/.test(file) && file.startsWith(`${name}-`))
  const found = exact ?? (prefixed.length === 1 ? prefixed[0] : undefined)
  return found ? `e2e/journeys/${found}` : null
}

export const journeyNames = (files = readdirSync(JOURNEYS)) =>
  files
    .filter((file) => /\.journey\.ts$|^j\d\d-.*\.spec\.ts$/.test(file))
    .map((file) => file.replace(/\.(journey|spec)\.ts$/, ''))

export const packDir = (commit, journey) => join(VERIFY_DIR, `${commit}-${journey}`)

export function printSummary(manifest) {
  console.log(
    `\n证据包：${manifest.journey}，提交 ${manifest.commit}${manifest.dirty ? '（工作区有未提交的改动）' : ''}，${manifest.status === 'passed' ? '通过' : '没过'}，用时 ${fmtSeconds(manifest.durationMs)}`,
  )
  for (const step of manifest.steps) {
    console.log(
      `${step.ok ? mark.ok : mark.fail} 第 ${step.n} 步 ${step.title}（${step.assertions.length} 条断言，${fmtSeconds(step.ms)}）${step.error ? `：${step.error}` : ''}`,
    )
    for (const assertion of step.assertions.filter((a) => !a.ok))
      console.log(`${mark.info}   没过：${assertion.title}${assertion.error ? `：${assertion.error}` : ''}`)
  }
  for (const note of manifest.todo) console.log(`${mark.warn} 待办：${note}`)
  if (manifest.overBudget)
    console.log(
      `${mark.fail} 超过一分钟预算（${fmtSeconds(manifest.durationMs)} > ${manifest.budgetMs / 1000} 秒）：算 bug，manifest.overBudget = true`,
    )
  const c = manifest.console
  if (!c) return console.log(`${mark.info} 页面异常与网络错误：这条旅程没有用 verify-kit 夹具，没采集`)
  console.log(
    `${mark.info} 页面未捕获异常 ${c.pageErrors.length}，控制台错误 ${c.consoleErrors.length}，4xx/5xx 响应 ${c.network.length}`,
  )
}

export async function drive(argv) {
  const { positional, flags } = parseArgs(argv)
  const [name] = positional
  if (!name) {
    console.error(`用法：pnpm verify drive <旅程> [--headed]\n可用的旅程：${journeyNames().join('、')}`)
    return 2
  }
  const file = findJourney(name)
  if (!file) {
    console.error(`没有叫「${name}」的旅程。可用的：${journeyNames().join('、')}`)
    return 2
  }
  const state = readState()
  if (!state || state.mode !== 'lane' || !state.processes.every((proc) => pidAlive(proc.pid))) {
    console.error('没有在跑的测试车道：先 pnpm verify launch --lane')
    return 1
  }
  if ((await httpStatus(`${state.urls.app}/`)) !== 200 || (await httpStatus(`${state.urls.service}/health`)) === 0) {
    console.error(
      `车道的进程在，但 ${state.urls.app} 或 ${state.urls.service} 不应答：pnpm verify cleanup 再 launch --lane`,
    )
    return 1
  }

  const journey = file.replace(/^e2e\/journeys\//, '').replace(/\.(journey|spec)\.ts$/, '')
  const commit = shortCommit()
  const out = packDir(commit, journey)
  rmSync(out, { recursive: true, force: true })
  mkdirSync(out, { recursive: true })
  const terminal = createWriteStream(join(out, 'terminal.txt'))
  const args = [
    'exec',
    'playwright',
    'test',
    '--config',
    'scripts/verify/playwright.config.ts',
    file,
    '--project=dpr-1',
    ...(flags.headed ? ['--headed'] : []),
  ]
  console.log(`跑旅程 ${journey}（${file}），车道端口 ${state.port}，证据包 ${out}`)
  const started = Date.now()
  const status = await new Promise((done) => {
    const child = spawn('pnpm', args, {
      cwd: ROOT,
      env: {
        ...process.env,
        E2E_PORT: String(state.port),
        KATANA_TEST_ADMIN_TOKEN: state.token,
        VERIFY_OUT: out,
        VERIFY_JOURNEY: journey,
        VERIFY_COMMIT: commit,
        VERIFY_DIRTY: isDirty() ? '1' : '0',
        FORCE_COLOR: '0',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    for (const stream of [child.stdout, child.stderr]) {
      stream.on('data', (chunk) => {
        process.stdout.write(chunk)
        terminal.write(chunk)
      })
    }
    child.on('exit', (code) => done(code ?? 1))
  })
  terminal.end()

  let manifest
  try {
    manifest = JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8'))
  } catch {
    // Playwright 没跑到报告器（配置读不进来、浏览器起不来）：留一份最小的 manifest，证据包里至少看得到这次没跑成。
    manifest = {
      journey,
      commit,
      dirty: isDirty(),
      status: 'failed',
      durationMs: Date.now() - started,
      budgetMs: 60_000,
      overBudget: false,
      steps: [],
      todo: [],
      console: { pageErrors: [], consoleErrors: [], network: [] },
      error: `Playwright 退出码 ${status}，没有写出报告；看 terminal.txt`,
    }
    writeFileSync(join(out, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  }
  printSummary(manifest)
  console.log(`drive：${fmtSeconds(Date.now() - started)}；${join(out, 'manifest.json')}`)
  return status === 0 && manifest.status === 'passed' ? 0 : 1
}
