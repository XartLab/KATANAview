// SPDX-License-Identifier: AGPL-3.0-only
// 编本机这个平台的原生模块，放到 native/data-engine.<平台>-<架构>.node。要 Rust 1.94 以上（rustup）。
// 改了 src/**/*.rs 或 Cargo.toml 以后跑。别的平台的产物在各自的机器上编（见 README「预编译产物」）。
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
execFileSync('cargo', ['build', '--release', '--features', 'node'], { cwd: root, stdio: 'inherit' })

// cargo 给动态库起的名字按平台不同。
const built = {
  linux: 'libkatana_data_engine.so',
  darwin: 'libkatana_data_engine.dylib',
  win32: 'katana_data_engine.dll',
}[process.platform]
if (!built) throw new Error(`不认识的平台：${process.platform}`)
const target = join(root, 'native', `data-engine.${process.platform}-${process.arch}.node`)
mkdirSync(dirname(target), { recursive: true })
copyFileSync(join(root, 'target', 'release', built), target)
console.log(`${target}  ${(statSync(target).size / 1_048_576).toFixed(1)} MB`)
