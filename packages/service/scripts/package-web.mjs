// SPDX-License-Identifier: AGPL-3.0-only
// 打网页版的发布包（决策记录 0035）：本机服务打成单个可执行文件（Node 的 single executable application），旁边放界面的 web/ 目录。
// 做法照 Node 官方文档的「Single executable applications」（Node 22，2026-10-22 读）：
//   打好的 CommonJS 单文件 → node --experimental-sea-config 生成预备块 → 拷一份同版本的 node 可执行文件 → postject 注入。
// 预备块与 node 必须同一个版本：目标平台的 node 按当前 node 的版本下载（NODE_MIRROR 改下载源，默认 nodejs.org）；
// 当前就是 linux-x64 时直接拷自己。不出 macOS（注入后要重新签名，只能在 macOS 上做）。
// AGPL 要求随发行物带上许可证正文、附加条款和第三方声明（同桌面版 electron-builder.yml 的 extraFiles）；可执行文件里是改过的 Node，
// 再带一份 Node 的许可证（LICENSE.node.txt，跟 Electron 自带的 LICENSE.electron.txt 一个意思），从 Node 仓库同版本的标签取。
// 产物：release/katana-console-web-<版本>-win-x64.zip、release/katana-console-web-<版本>-linux-x64.tar.gz。
// 用法：先在仓库根目录 pnpm build（界面），再 node scripts/package-web.mjs [--target win-x64|linux-x64]...（不给就两个都出）。
import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { zipSync } from 'fflate'
import { inject } from 'postject'

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const repoRoot = join(packageRoot, '..', '..')
const webBuild = join(repoRoot, 'dist')
const bundle = join(packageRoot, 'dist', 'katana-web.cjs')
const release = join(packageRoot, 'release')
const cache = join(release, '.cache')
const version = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8')).version
const nodeVersion = process.version
const mirror = (process.env.NODE_MIRROR ?? 'https://nodejs.org/dist').replace(/\/$/, '')
// Node 文档里 postject 注入用的固定标记。
const FUSE = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2'
const TARGETS = {
  'win-x64': { exe: 'katana-console.exe', url: `${mirror}/${nodeVersion}/win-x64/node.exe` },
  'linux-x64': { exe: 'katana-console', url: null },
}

const run = (command, args, options = {}) => {
  const result = spawnSync(command, args, { stdio: 'inherit', ...options })
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} 失败（${result.status}）`)
}

const argv = process.argv.slice(2)
const wanted = argv.flatMap((arg, index) => (argv[index - 1] === '--target' ? [arg] : []))
const targets = wanted.length > 0 ? wanted : Object.keys(TARGETS)
for (const target of targets) if (!(target in TARGETS)) throw new Error(`不认识的目标：${target}`)

if (!existsSync(join(webBuild, 'index.html'))) {
  console.error('没有界面的构建产物：先在仓库根目录跑 pnpm build（或直接 pnpm web:dist）。')
  process.exit(1)
}

// 1. 服务打成一个文件，查过里面没有模拟市场与测试车道（与桌面版同一个检查）。
run('pnpm', ['exec', 'vp', 'pack'], { cwd: packageRoot })
run(process.execPath, [join(packageRoot, '..', 'desktop', 'scripts', 'check-service-bundle.mjs'), bundle])

// 2. 预备块：所有目标共用（同一个 node 版本，不用代码缓存与快照，才能跨平台）。
mkdirSync(cache, { recursive: true })
const blob = join(release, 'sea-prep.blob')
const seaConfig = join(release, 'sea-config.json')
writeFileSync(
  seaConfig,
  JSON.stringify({
    main: bundle,
    output: blob,
    disableExperimentalSEAWarning: true,
    useCodeCache: false,
    useSnapshot: false,
  }),
)
run(process.execPath, ['--experimental-sea-config', seaConfig])
const blobData = readFileSync(blob)

/** 目标平台的 node：当前就是这个平台就用自己，否则按当前版本下载（curl 认代理环境变量）。 */
function nodeBinary(target) {
  if (target === `${process.platform}-${process.arch}`) return process.execPath
  const file = join(cache, `node-${nodeVersion}-${target}${target.startsWith('win') ? '.exe' : ''}`)
  if (!existsSync(file)) run('curl', ['-fsSL', '--retry', '3', '-o', file, TARGETS[target].url])
  return file
}

/** Node 的许可证（各平台的 node 同一个版本，同一份）。 */
function nodeLicense() {
  const file = join(cache, `LICENSE.node-${nodeVersion}.txt`)
  if (!existsSync(file))
    run('curl', [
      '-fsSL',
      '--retry',
      '3',
      '-o',
      file,
      `https://raw.githubusercontent.com/nodejs/node/${nodeVersion}/LICENSE`,
    ])
  return file
}

/** 目录里的文件，按 zip 里的路径（正斜杠）。 */
function collect(directory, base = directory, into = {}) {
  for (const name of readdirSync(directory)) {
    const path = join(directory, name)
    if (statSync(path).isDirectory()) collect(path, base, into)
    else into[relative(base, path).split('\\').join('/')] = readFileSync(path)
  }
  return into
}

for (const target of targets) {
  const name = `katana-console-web-${version}-${target}`
  const staging = join(release, name)
  rmSync(staging, { recursive: true, force: true })
  mkdirSync(staging, { recursive: true })
  const exe = join(staging, TARGETS[target].exe)
  copyFileSync(nodeBinary(target), exe)
  chmodSync(exe, 0o755)
  await inject(exe, 'NODE_SEA_BLOB', blobData, { sentinelFuse: FUSE })
  cpSync(webBuild, join(staging, 'web'), { recursive: true })
  // 内置扩展包放在可执行文件旁边（packs/builtin-dir.ts 找这里）。
  cpSync(join(packageRoot, 'builtin-packs'), join(staging, 'builtin-packs'), { recursive: true })
  copyFileSync(join(packageRoot, 'kit', 'worker.py'), join(staging, 'kit-worker.py'))
  copyFileSync(join(packageRoot, 'kit', 'ashare_history_input.py'), join(staging, 'kit-history-input.py'))
  copyFileSync(join(packageRoot, 'kit', 'ashare_factors.py'), join(staging, 'ashare_factors.py'))
  for (const notice of ['LICENSE', 'NOTICE', 'THIRD_PARTY_NOTICES.md'])
    copyFileSync(join(repoRoot, notice), join(staging, notice))
  copyFileSync(nodeLicense(), join(staging, 'LICENSE.node.txt'))
  if (target.startsWith('win')) {
    const files = Object.fromEntries(Object.entries(collect(staging)).map(([path, data]) => [`${name}/${path}`, data]))
    writeFileSync(join(release, `${name}.zip`), zipSync(files, { level: 6 }))
  } else {
    // tar 保留可执行位（zip 里的权限位各家解压工具认得不一样）。
    run('tar', ['-czf', `${name}.tar.gz`, name], { cwd: release })
  }
  console.log(`网页版发布包：packages/service/release/${name}${target.startsWith('win') ? '.zip' : '.tar.gz'}`)
}
