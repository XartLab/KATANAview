// SPDX-License-Identifier: AGPL-3.0-only
// packages/ui/pnpm-lock.yaml 与 package.json 同步检查（#1881）：组件库要能单独成仓库（镜像 XartLab/KatanaUI），镜像里
// `pnpm install --frozen-lockfile` 读的是这份锁，不是根目录的。包的依赖改了而这份锁没跟着更新，镜像的安装就会红。
// 做法：把包的 package.json 与锁拷到临时目录，`pnpm install --lockfile-only --ignore-workspace` 重新解析一遍，
// 结果与已提交的锁不一样就红（不改仓库里的文件）。修法：在 packages/ui 里跑同一条命令，提交生成的锁。
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const pkgDir = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'packages', 'ui')
const tmp = mkdtempSync(join(tmpdir(), 'ui-lock-'))
try {
  for (const file of ['package.json', 'pnpm-lock.yaml']) copyFileSync(join(pkgDir, file), join(tmp, file))
  mkdirSync(join(tmp, 'src'))
  const args = ['install', '--lockfile-only', '--ignore-workspace']
  const self = process.env.npm_execpath
  const viaNode = self && /pnpm/i.test(self) && /\.[cm]?js$/.test(self)
  const run = spawnSync(viaNode ? process.execPath : 'pnpm', viaNode ? [self, ...args] : args, {
    cwd: tmp,
    encoding: 'utf8',
    shell: process.platform === 'win32' && !viaNode,
  })
  if (run.status !== 0) {
    console.error(run.stdout + run.stderr)
    process.exit(1)
  }
  const fresh = readFileSync(join(tmp, 'pnpm-lock.yaml'), 'utf8')
  if (fresh !== readFileSync(join(pkgDir, 'pnpm-lock.yaml'), 'utf8')) {
    console.error(
      'packages/ui/pnpm-lock.yaml 与 packages/ui/package.json 不同步。在 packages/ui 里跑\n' +
        '  pnpm install --lockfile-only --ignore-workspace\n并提交生成的锁。',
    )
    process.exit(1)
  }
  console.log('组件库锁文件检查通过')
} finally {
  rmSync(tmp, { recursive: true, force: true })
}
