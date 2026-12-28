// SPDX-License-Identifier: AGPL-3.0-only
// 安装包自带的引擎（k-atana 的 scripts/release/engine_bundle.py 打出来的目录：python/、k-atana/、uta/、manifest.json）。
// 「策略引擎」连接里不填 k-atana 文件夹时用它：工作区、引擎状态和默认 engine.toml 放在用户数据目录，安装目录只读。
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'

export type EngineBundle = { root: string; dataDir: string }

export type BundledLaunch = { command: string; args: string[]; cwd: string; env: NodeJS.ProcessEnv }

// 首次启动写一份：OKX 模拟盘、不挂策略（策略从面板挂）。写法见 k-atana 的 backend/app/engine/node_config.py（2026-12-25 读）。
const DEFAULT_CONFIG = `# Written on first start of the bundled engine; your edits are kept.
[[venues]]
kind = "okx"
mode = "demo"
`

const python = (root: string) =>
  join(root, 'python', ...(process.platform === 'win32' ? ['python.exe'] : ['bin', 'python3']))

export const bundleRoot = (root: string | undefined): string | undefined =>
  root !== undefined &&
  existsSync(python(root)) &&
  existsSync(join(root, 'k-atana', 'scripts', 'engine', 'run_node.py'))
    ? root
    : undefined

// 停止记号和日亏账跟着账户走，不跟引擎走（k-atana 的 backend/app/engine/risk_dir.py，2026-12-25 读）。随包引擎换了状态目录，
// 这里要按 k-atana 自己的顺序算出风控目录传进去，否则停过的、亏到线的换引擎就解除了。
const riskDir = (parent: NodeJS.ProcessEnv): string =>
  parent.KATANA_RISK_DIR ||
  (parent.KATANA_STATE_ROOT
    ? join(parent.KATANA_STATE_ROOT, 'engine')
    : join(parent.KATANA_HOME || join(homedir(), '.katana'), 'risk'))

const bundleEnv = ({ root, dataDir }: EngineBundle, parent: NodeJS.ProcessEnv): NodeJS.ProcessEnv => {
  // Windows 的变量名不分大小写（常是 Path）；按原名改，避免出现两份。
  const pathKey = Object.keys(parent).find((key) => key.toUpperCase() === 'PATH') ?? 'PATH'
  const env: NodeJS.ProcessEnv = {
    ...parent,
    [pathKey]: [join(root, 'uta'), parent[pathKey] ?? ''].join(delimiter),
    KATANA_WORKSPACE: join(dataDir, 'workspace'),
    KATANA_STATE_ROOT: join(dataDir, 'state'),
    KATANA_RISK_DIR: riskDir(parent),
    PYTHONUTF8: '1',
    PYTHONDONTWRITEBYTECODE: '1',
  }
  // 用户自己装的 Python 不掺进来。
  delete env.PYTHONPATH
  delete env.PYTHONHOME
  return env
}

/** 第一次用之前建工作区（katana.toml）。失败抛错，带 k-atana 自己的说明。 */
const initWorkspace = (bundle: EngineBundle, env: NodeJS.ProcessEnv) => {
  const workspace = join(bundle.dataDir, 'workspace')
  if (existsSync(join(workspace, 'katana.toml'))) return
  const done = spawnSync(
    python(bundle.root),
    [join(bundle.root, 'k-atana', 'scripts', 'cli', 'workspace.py'), 'init', workspace],
    { env, encoding: 'utf8', windowsHide: true, timeout: 60_000 }, // 实测约 1 秒，一分钟还没完就是坏了
  )
  if (done.status !== 0) throw new Error(`建引擎工作区失败：${(done.stderr || done.error?.message || '').trim()}`)
}

/** 自带引擎里起一个脚本要的解释器、脚本、环境和配置；起引擎和回测共用，各自拼自己的参数。 */
export function bundledScript(
  bundle: EngineBundle,
  script: 'run_node.py' | 'backtest.py',
  config: string | null,
): BundledLaunch & { config: string } {
  const env = bundleEnv(bundle, process.env)
  mkdirSync(bundle.dataDir, { recursive: true })
  initWorkspace(bundle, env)
  let toml = config
  if (toml === null) {
    toml = join(bundle.dataDir, 'engine.toml')
    if (!existsSync(toml)) writeFileSync(toml, DEFAULT_CONFIG)
  }
  return {
    command: python(bundle.root),
    args: [join(bundle.root, 'k-atana', 'scripts', 'engine', script)],
    config: toml,
    cwd: bundle.dataDir,
    env,
  }
}

export function bundledLaunch(bundle: EngineBundle, config: string | null): BundledLaunch {
  const { config: toml, args, ...rest } = bundledScript(bundle, 'run_node.py', config)
  return { ...rest, args: [...args, '--credentials-stdin', '--config', toml] }
}
