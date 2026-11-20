// SPDX-License-Identifier: AGPL-3.0-only
// pnpm verify doctor [--fix]：环境对不对。只读，目标 10 秒内；有一项红就以 1 退出，每条红的后面写怎么修。
// --fix 只做一件事：把 Playwright 要的浏览器版本软链到已装的版本（不下载、不改系统别的东西）。
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { applyLinks, browsersRoot, planBrowsers, playwrightCore } from './browsers.mjs'
import { fmtSeconds, mark, parseArgs, pidAlive, portBusy, readState, ROOT } from './common.mjs'

const BUDGET_MS = 10_000

const check = (level, name, detail, fix) => ({ level, name, detail, fix })
const ok = (name, detail) => check('ok', name, detail)

function versionOf(command, args) {
  const { stdout, status } = spawnSync(command, args, { cwd: ROOT, encoding: 'utf8', timeout: 5000 })
  return status === 0 ? stdout.trim() : null
}

function nodeAndPnpm() {
  const out = []
  const [major, minor] = process.versions.node.split('.').map(Number)
  // --experimental-strip-types（本机服务、各脚本直接跑 .ts）从 22.6 起有；
  out.push(
    major > 22 || (major === 22 && minor >= 6)
      ? ok('Node', process.versions.node)
      : check('fail', 'Node', `${process.versions.node}，太旧`, '换 Node 22.6 以上（本机服务与脚本直接跑 .ts）'),
  )
  const want = /^pnpm@(.+)$/.exec(
    JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).packageManager ?? '',
  )?.[1]
  const have = versionOf('pnpm', ['-v'])
  if (!have) out.push(check('fail', 'pnpm', '没有 pnpm', `装 pnpm ${want ?? ''}（corepack enable）`.trim()))
  else if (want && have !== want)
    out.push(check('warn', 'pnpm', `${have}，package.json 写的是 ${want}`, `corepack use pnpm@${want}`))
  else out.push(ok('pnpm', have))
  return out
}

function dependencies() {
  const out = []
  if (!existsSync(join(ROOT, 'node_modules', '.pnpm'))) {
    return [check('fail', '依赖', 'node_modules 没装', '在仓库根目录跑 pnpm install')]
  }
  const missing = ['vp', 'playwright'].filter((bin) => !existsSync(join(ROOT, 'node_modules', '.bin', bin)))
  out.push(
    missing.length > 0
      ? check('fail', '依赖', `node_modules/.bin 里缺 ${missing.join('、')}`, '在仓库根目录跑 pnpm install')
      : ok('依赖', 'node_modules 在，vp 与 playwright 可用'),
  )
  // KatanaUI 按 git 提交号依赖（#2191：装不上时多半是代理 403）：装进来的目录名里带提交号，对一下 package.json 写的那个。
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
  for (const name of ['@katana-ui/react', '@katana-ui/tokens']) {
    const want = /#([0-9a-f]{7,40})/.exec(pkg.dependencies?.[name] ?? '')?.[1]
    const path = join(ROOT, 'node_modules', name)
    if (!existsSync(join(path, 'package.json'))) {
      out.push(
        check(
          'fail',
          name,
          '没装上',
          '先 pnpm install；报 403 是代理拦了 github.com（#2191），换能出网的环境，或让 KatanaUI 的提交号换成已装的',
        ),
      )
      continue
    }
    const real = realpathSync(path)
    out.push(
      want && !real.includes(want.slice(0, 16))
        ? check('warn', name, `装的不是 package.json 写的提交 ${want.slice(0, 8)}`, 'pnpm install')
        : ok(name, want ? `提交 ${want.slice(0, 8)}` : '已装'),
    )
  }
  return out
}

async function playwright(fix) {
  const out = []
  let core
  try {
    core = playwrightCore()
  } catch (error) {
    return [check('fail', 'Playwright', `找不到 playwright-core：${error.message}`, 'pnpm install')]
  }
  const root = browsersRoot()
  let plan = planBrowsers({ browsers: core.browsers, root })
  const missing = plan.filter((entry) => !entry.present)
  if (missing.length > 0 && fix) {
    try {
      const made = applyLinks(plan)
      for (const link of made) out.push(ok('--fix', `软链 ${link.to} → ${link.from}`))
      plan = planBrowsers({ browsers: core.browsers, root })
    } catch (error) {
      out.push(
        check(
          'fail',
          '--fix',
          `建不了软链：${error.message}`,
          `${root} 要可写；或设 PLAYWRIGHT_BROWSERS_PATH 指向自己的目录再 --fix`,
        ),
      )
    }
  }
  for (const entry of plan) {
    if (entry.present) {
      out.push(ok(`浏览器 ${entry.name}`, `${entry.revision}（Playwright ${core.version} 要的版本）在 ${root}`))
    } else if (entry.link) {
      out.push(
        check(
          'fail',
          `浏览器 ${entry.name}`,
          `Playwright ${core.version} 要 ${entry.revision}，装的是 ${entry.installed.join('、')}`,
          `pnpm verify doctor --fix（把 ${entry.link.to} 软链到 ${entry.link.from}，不下载）`,
        ),
      )
    } else {
      out.push(
        check(
          'fail',
          `浏览器 ${entry.name}`,
          `要 ${entry.revision}，${root} 里没有任何一版可软链`,
          'pnpm exec playwright install chromium（要能出网）',
        ),
      )
    }
  }
  if (plan.every((entry) => entry.present)) {
    const started = Date.now()
    try {
      const browser = await core.require('./index.js').chromium.launch({ timeout: 8000 })
      const version = browser.version()
      await browser.close()
      out.push(ok('Playwright 启动', `chromium ${version}，${fmtSeconds(Date.now() - started)}`))
    } catch (error) {
      out.push(
        check(
          'fail',
          'Playwright 启动',
          error.message.split('\n')[0],
          '看上面的浏览器项；还不行再 pnpm exec playwright install-deps chromium',
        ),
      )
    }
  }
  return out
}

function agentBrowser() {
  const bin = join(ROOT, 'node_modules', 'agent-browser', 'bin', 'agent-browser.js')
  if (!existsSync(bin))
    return [check('warn', 'agent-browser', '没装（只影响探索式走查，验收用的 Playwright 不受影响）', 'pnpm install')]
  const version = versionOf('node', [bin, '--version'])
  const chrome = process.env.AGENT_BROWSER_EXECUTABLE_PATH ?? process.env.CHROME_PATH ?? process.env.CHROME_BIN
  if (!version) return [check('warn', 'agent-browser', '起不来', `node ${bin} --version 看报错`)]
  return [
    chrome && !existsSync(chrome)
      ? check(
          'warn',
          'agent-browser',
          `${version}；浏览器路径 ${chrome} 不存在`,
          '设 AGENT_BROWSER_EXECUTABLE_PATH 指向 chrome',
        )
      : ok('agent-browser', `${version}${chrome ? `，浏览器 ${chrome}` : '（浏览器按它自己的办法找）'}`),
  ]
}

async function ports() {
  const out = []
  const state = readState()
  const ours = new Set((state?.processes ?? []).filter((p) => pidAlive(p.pid)).flatMap((p) => p.ports ?? []))
  const wanted = [
    ['界面开发服务器', [5173]],
    ['测试车道（页面、服务、整个应用）', [5330, 5331, 5332]],
  ]
  for (const [label, list] of wanted) {
    const busy = (
      await Promise.all(list.map(async (port) => ((await portBusy(port)) && !ours.has(port) ? port : null)))
    ).filter(Boolean)
    out.push(
      busy.length === 0
        ? ok(`端口 ${label}`, `${list.join('、')} 空闲`)
        : check(
            'warn',
            `端口 ${label}`,
            `${busy.join('、')} 被占（别的工作副本或上次留下的进程）`,
            'launch 会自己换一组空闲端口；要释放就 pnpm verify cleanup',
          ),
    )
  }
  if (state) {
    const alive = state.processes.filter((p) => pidAlive(p.pid))
    out.push(
      alive.length === state.processes.length
        ? ok('上次 launch', `${state.mode} 还在跑（${state.urls?.app ?? ''}）`)
        : check(
            'warn',
            '上次 launch',
            `记录的进程已退出 ${state.processes.length - alive.length} 个，状态失效`,
            'pnpm verify cleanup',
          ),
    )
  }
  return out
}

function locale() {
  const config = readFileSync(join(ROOT, 'playwright.config.ts'), 'utf8')
  const lang = process.env.LANGUAGE || process.env.LANG || '（没设）'
  return [
    /locale:\s*'zh-CN'/.test(config)
      ? ok(
          '界面语言',
          `Playwright 旅程用 zh-CN（playwright.config.ts）；当前 shell 的 LANG/LANGUAGE 是 ${lang}，agent-browser 走查先 . .claude/skills/verify-katanaview/scripts/ab-env.sh`,
        )
      : check(
          'fail',
          '界面语言',
          'playwright.config.ts 里的 locale 不是 zh-CN，按中文名字找控件会全找不到',
          "把 use.locale 改回 'zh-CN'",
        ),
  ]
}

/** /tmp 下本机服务留下的状态：不随浏览器会话清空，上次的连接和模拟盘账户还在。 */
function leftovers() {
  const out = []
  const found = []
  for (const name of readdirSync(tmpdir())) {
    if (!/^katana-(dev-data|console-|e2e-|verify-)/.test(name)) continue
    const path = join(tmpdir(), name)
    try {
      const ageH = (Date.now() - statSync(path).mtimeMs) / 3_600_000
      found.push(`${name}（${ageH < 1 ? '不到 1' : Math.round(ageH)} 小时前）`)
    } catch {
      // 读的时候被别人删了。
    }
  }
  out.push(
    found.length === 0
      ? ok('上次留下的状态', '/tmp 下没有')
      : check(
          'warn',
          '上次留下的状态',
          `${found.length} 个：${found.slice(0, 6).join('、')}${found.length > 6 ? '…' : ''}`,
          '开发入口的连接、模拟盘账户会带到这次；要干净的就用 launch --lane（每条车道自带状态），或 pnpm verify cleanup --all',
        ),
  )
  return out
}

export async function doctor(argv) {
  const { flags } = parseArgs(argv)
  const started = Date.now()
  const results = [
    ...nodeAndPnpm(),
    ...dependencies(),
    ...(await playwright(Boolean(flags.fix))),
    ...agentBrowser(),
    ...(await ports()),
    ...locale(),
    ...leftovers(),
  ]
  for (const { level, name, detail, fix } of results) {
    console.log(`${mark[level]} ${name}：${detail}`)
    if (fix && level !== 'ok') console.log(`${mark.info}  怎么修：${fix}`)
  }
  const elapsed = Date.now() - started
  const red = results.filter((r) => r.level === 'fail').length
  const warn = results.filter((r) => r.level === 'warn').length
  console.log(
    `\ndoctor：${red} 项红，${warn} 项警告，用时 ${fmtSeconds(elapsed)}${elapsed > BUDGET_MS ? `（超过 ${BUDGET_MS / 1000} 秒预算，算 bug）` : ''}`,
  )
  return red === 0 && elapsed <= BUDGET_MS ? 0 : 1
}
