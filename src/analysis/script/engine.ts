// SPDX-License-Identifier: AGPL-3.0-only
import asc from 'assemblyscript/asc'
import { BAR_FIELDS } from './protocol'

// 指标脚本的编译与运行（决策记录 0036），跑在专用 Worker 里（单测在 Node 里直接调）。
// - 编译：AssemblyScript（Apache-2.0，https://github.com/AssemblyScript/assemblyscript ）编译成 WASM。
//   `out(slot, value)` 与 `input(index)` 由一个全局的库文件声明成 `katana.out`、`katana.input` 导入，脚本直接调（用到才导入）；
//   不要 abort（`--use abort=`），所以合法的模块只导入这两个函数。
//   运行时用 stub（只分配不回收，脚本一次运行完就扔）；内存最多 64 页 = 4 MiB（同 OpenMarket wrun）。
// - 运行：每次新建一个实例（状态从零开始），先调 onStart（有的话），再从最早一根起逐根调 onBar；没写的槽是 NaN。
// 模块要别的导入（Math.random 的 env.seed、trace…）一律不实例化：脚本只碰得到递进去的 K 线和输出槽，算出来的东西也可复现。

const LIBRARY =
  `@global @external("katana", "out") export declare function out(slot: i32, value: f64): void\n` +
  `@global @external("katana", "input") export declare function input(index: i32): f64\n`
const FLAGS = [
  'script.ts',
  '--lib',
  'lib',
  '--outFile',
  'script.wasm',
  '-O3',
  '--runtime',
  'stub',
  '--noAssert',
  '--use',
  'abort=',
  '--initialMemory',
  '1',
  '--maximumMemory',
  '64',
]

export type CompileResult = { ok: true; module: WebAssembly.Module } | { ok: false; error: string }

// oxlint-disable-next-line no-control-regex -- 去掉编译器输出里的终端颜色码
const ANSI = /\u001b\[[0-9;]*m/g

/** 编译器的报错只留前几条、去掉颜色码，图例与卡片上放得下。 */
function compileError(text: string): string {
  const lines = text
    .replace(ANSI, '')
    .split('\n')
    .map((line) => line.trimEnd())
  const kept = lines.filter((line) => line.trim() !== '').slice(0, 12)
  return kept.join('\n') || 'compile failed'
}

export async function compileScript(source: string): Promise<CompileResult> {
  const files: Record<string, string> = { 'script.ts': source, 'lib/katana.ts': LIBRARY }
  let binary: Uint8Array | null = null
  let errors = ''
  const { error } = await asc.main(FLAGS, {
    readFile: (name, dir) => files[dir && dir !== '.' ? `${dir}/${name}` : name] ?? null,
    writeFile: (name, contents) => {
      if (name === 'script.wasm' && contents instanceof Uint8Array) binary = contents
    },
    listFiles: (dir) => (dir === 'lib' ? ['katana.ts'] : []),
    stdout: { write: () => true },
    stderr: {
      write: (chunk: string | Uint8Array) => {
        errors += typeof chunk === 'string' ? chunk : new TextDecoder().decode(chunk)
        return true
      },
    },
  })
  if (error || !binary) return { ok: false, error: compileError(errors || (error?.message ?? '')) }
  const module = await WebAssembly.compile(binary)
  const check = checkModule(module)
  return check ? { ok: false, error: check } : { ok: true, module }
}

const ALLOWED = new Set(['out', 'input'])

/** 模块只许导入 katana.out、katana.input，必须导出 onBar；不合规时返回原因。 */
export function checkModule(module: WebAssembly.Module): string | null {
  const extra = WebAssembly.Module.imports(module).filter(
    (item) => !(item.module === 'katana' && ALLOWED.has(item.name)),
  )
  if (extra.length > 0) return `not allowed: ${extra.map((item) => `${item.module}.${item.name}`).join(', ')}`
  const exports = WebAssembly.Module.exports(module)
  if (!exports.some((item) => item.name === 'onBar' && item.kind === 'function')) return 'missing export: onBar'
  return null
}

/** 跑一遍：bars 每根 BAR_FIELDS 格，inputs 是参数的值（声明的先后，`input(i)` 读第 i 个，越界读到 NaN）；返回每个槽一列，长度等于根数。 */
export function runScript(
  module: WebAssembly.Module,
  bars: Float64Array,
  slots: number,
  inputs: Float64Array = new Float64Array(0),
): Float64Array[] {
  const count = Math.floor(bars.length / BAR_FIELDS)
  const outputs = Array.from({ length: slots }, () => new Float64Array(count).fill(Number.NaN))
  let index = 0
  const instance = new WebAssembly.Instance(module, {
    katana: {
      out: (slot: number, value: number) => {
        if (slot >= 0 && slot < slots) outputs[slot][index] = value
      },
      input: (at: number) => inputs[at] ?? Number.NaN,
    },
  })
  const exports = instance.exports as { onStart?: () => void; onBar: (...bar: number[]) => void }
  exports.onStart?.()
  for (index = 0; index < count; index++) {
    const at = index * BAR_FIELDS
    exports.onBar(bars[at], bars[at + 1], bars[at + 2], bars[at + 3], bars[at + 4], bars[at + 5])
  }
  return outputs
}
