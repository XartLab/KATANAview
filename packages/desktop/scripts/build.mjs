// SPDX-License-Identifier: AGPL-3.0-only
// 打包外壳要用的文件：主进程、预加载脚本、服务进程三个入口（vp pack，配置在 ../vite.config.ts），
// 加上界面的静态文件（仓库根目录 pnpm build 的产物 dist/，拷到 dist/web）。electron-builder 只打包 dist/。
// --no-web：只打三个入口，不拷界面（开发时窗口载入开发服务器，用不着；CI 里验证能打包也用它）。
import { spawnSync } from 'node:child_process'
import { cp, rm, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const webBuild = join(packageRoot, '..', '..', 'dist')
const output = join(packageRoot, 'dist')

const exists = (path) =>
  stat(path).then(
    () => true,
    () => false,
  )

const withWeb = !process.argv.includes('--no-web')

if (withWeb && !(await exists(join(webBuild, 'index.html')))) {
  console.error('没有界面的构建产物：先在仓库根目录跑 pnpm build（或直接 pnpm desktop:build）。')
  process.exit(1)
}

await rm(output, { recursive: true, force: true })
const pack =
  process.platform === 'win32'
    ? spawnSync('pnpm exec vp pack', { cwd: packageRoot, stdio: 'inherit', shell: true })
    : spawnSync('pnpm', ['exec', 'vp', 'pack'], { cwd: packageRoot, stdio: 'inherit' })
if (pack.status !== 0) process.exit(pack.status ?? 1)
const bundle = spawnSync(process.execPath, [join(packageRoot, 'scripts', 'check-service-bundle.mjs')], {
  stdio: 'inherit',
})
if (bundle.status !== 0) process.exit(bundle.status ?? 1)
// 随应用发的内置扩展包（决策记录 0055）：服务进程在 service.cjs 旁边找 builtin-packs（packs/builtin-dir.ts）。
await cp(join(packageRoot, '..', 'service', 'builtin-packs'), join(output, 'builtin-packs'), { recursive: true })
await cp(join(packageRoot, '..', 'service', 'kit', 'worker.py'), join(output, 'kit-worker.py'))
await cp(join(packageRoot, '..', 'service', 'kit', 'ashare_history_input.py'), join(output, 'kit-history-input.py'))
await cp(join(packageRoot, '..', 'service', 'kit', 'ashare_factors.py'), join(output, 'ashare_factors.py'))
if (withWeb) await cp(webBuild, join(output, 'web'), { recursive: true })
console.log('外壳已构建：packages/desktop/dist')
