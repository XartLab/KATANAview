// SPDX-License-Identifier: AGPL-3.0-only
import asc from 'assemblyscript/asc'
import {
  BAR_FIELDS,
  MAX_INTENTS_PER_BAR,
  MAX_OBJECTS,
  type ObjectKind,
  type ScriptObject,
  type StrategyIntent,
} from './index.ts'

// 脚本的编译与运行（决策记录 0036），跑在专用 Worker 里：浏览器的脚本 Worker 与本机服务的 Worker 线程加载同一份（单测在 Node 里直接调）。
// - 编译：AssemblyScript（Apache-2.0，https://github.com/AssemblyScript/assemblyscript ）编译成 WASM。
//   `out(slot, value)`、`input(index)` 与画跨根对象的 `seg`、`rect`、`stop`、`remove`（#1315）由一个全局的库文件声明成 `katana.*` 导入，
//   脚本直接调（用到才导入）；策略的三个（`strategyEntry`、`strategyClose`、`strategyCloseAll`，决策记录 2026-11-15「脚本策略接口」）只记成意图。
//   不要 abort（`--use abort=`），所以合法的模块只导入这九个函数。
//   运行时用 stub（只分配不回收，脚本一次运行完就扔）；内存最多 64 页 = 4 MiB（同 OpenMarket wrun）。
// - 运行：每次新建一个实例（状态从零开始），先调 onStart（有的话），再从最早一根起逐根调 onBar；没写的槽是 NaN；对象表每次运行开始时是空的。
// 模块要别的导入（Math.random 的 env.seed、trace…）一律不实例化：脚本只碰得到递进去的 K 线和输出槽，算出来的东西也可复现。

const LIBRARY =
  `@global @external("katana", "out") export declare function out(slot: i32, value: f64): void\n` +
  `@global @external("katana", "input") export declare function input(index: i32): f64\n` +
  `@global @external("katana", "seg") export declare function seg(kind: i32, id: i32, fromAgo: i32, fromPrice: f64, toAgo: i32, toPrice: f64): void\n` +
  `@global @external("katana", "rect") export declare function rect(kind: i32, id: i32, fromAgo: i32, top: f64, bottom: f64): void\n` +
  `@global @external("katana", "stop") export declare function stop(kind: i32, id: i32, ago: i32): void\n` +
  `@global @external("katana", "remove") export declare function remove(kind: i32, id: i32): void\n` +
  `@global @external("katana", "entry") export declare function strategyEntry(signal: i32, direction: i32, qty: f64): void\n` +
  `@global @external("katana", "close") export declare function strategyClose(signal: i32): void\n` +
  `@global @external("katana", "close_all") export declare function strategyCloseAll(): void\n`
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

const ALLOWED_IMPORTS: ReadonlySet<string> = new Set([
  'out',
  'input',
  'seg',
  'rect',
  'stop',
  'remove',
  'entry',
  'close',
  'close_all',
])

/** 模块只许导入 katana 下的这九个函数，必须导出 onBar；不合规时返回原因。 */
export function checkModule(module: WebAssembly.Module): string | null {
  const extra = WebAssembly.Module.imports(module).filter(
    (item) => !(item.module === 'katana' && ALLOWED_IMPORTS.has(item.name)),
  )
  if (extra.length > 0) return `not allowed: ${extra.map((item) => `${item.module}.${item.name}`).join(', ')}`
  const exports = WebAssembly.Module.exports(module)
  if (!exports.some((item) => item.name === 'onBar' && item.kind === 'function')) return 'missing export: onBar'
  return null
}

export type RunOutput = {
  /** 每个输出槽一列，长度等于根数。 */
  outputs: Float64Array[]
  /** 每个 kind 一组对象，按建的先后；长度等于 kinds 的长度。 */
  objects: ScriptObject[][]
  /** 策略的意图，按调用的先后；指标脚本（没调过策略函数）是空数组。 */
  intents: StrategyIntent[]
}

/**
 * 跑一遍：bars 每根 BAR_FIELDS 格，inputs 是参数的值（声明的先后，`input(i)` 读第 i 个，越界读到 NaN）；kinds 是声明里各种对象的 kind（`seg(kind, …)` 的 kind 是它的序号）。
 * 对象的规矩（决策记录 0036 的修订）：同一个 (kind, id) 再调 seg / rect 是改（几何整个换掉、stop 清掉）；`ago` 是往回几根（0 是正在算的这一根），
 * 换算成序号 = 当前根 − ago，小于 0 的按 0；ago 为负、kind 越界、kind 不是 seg / rect 对应的那一种、价格不是有限数的调用直接忽略；
 * 每个 kind 同时最多 MAX_OBJECTS 个，超了删最早建的那个。
 */
export function runScript(
  module: WebAssembly.Module,
  bars: Float64Array,
  slots: number,
  inputs: Float64Array = new Float64Array(0),
  kinds: readonly ObjectKind[] = [],
): RunOutput {
  const count = Math.floor(bars.length / BAR_FIELDS)
  const outputs = Array.from({ length: slots }, () => new Float64Array(count).fill(Number.NaN))
  // Map 保持建的先后：改已有的 id 不挪位置，超限时删第一个就是最早建的。
  const tables = kinds.map(() => new Map<number, ScriptObject>())
  const intents: StrategyIntent[] = []
  let index = 0
  let intentsHere = 0
  // 每根最多 MAX_INTENTS_PER_BAR 条，超了丢掉：脚本在一根里循环调也撑不满内存。
  const intent = (item: StrategyIntent) => {
    if (intentsHere >= MAX_INTENTS_PER_BAR) return
    intentsHere++
    intents.push(item)
  }
  const barAt = (ago: number) => (ago >= 0 ? Math.max(0, index - ago) : null)
  const table = (kind: number, want: ObjectKind) => (kinds[kind] === want ? tables[kind] : undefined)
  const put = (map: Map<number, ScriptObject>, id: number, object: Omit<ScriptObject, 'id' | 'stop'>) => {
    const old = map.get(id)
    if (!old && map.size >= MAX_OBJECTS) map.delete(map.keys().next().value as number)
    map.set(id, { id, ...object, stop: null })
  }
  const instance = new WebAssembly.Instance(module, {
    katana: {
      out: (slot: number, value: number) => {
        const column = slot >= 0 && slot < slots ? outputs[slot] : undefined
        if (column) column[index] = value
      },
      input: (position: number) => inputs[position] ?? Number.NaN,
      seg: (kind: number, id: number, fromAgo: number, fromPrice: number, toAgo: number, toPrice: number) => {
        const map = table(kind, 'segment')
        const [from, to] = [barAt(fromAgo), barAt(toAgo)]
        if (!map || from === null || to === null || !Number.isFinite(fromPrice) || !Number.isFinite(toPrice)) return
        put(map, id, { from, fromPrice, to, toPrice })
      },
      rect: (kind: number, id: number, fromAgo: number, top: number, bottom: number) => {
        const map = table(kind, 'rect')
        const from = barAt(fromAgo)
        if (!map || from === null || !Number.isFinite(top) || !Number.isFinite(bottom)) return
        put(map, id, { from, fromPrice: top, to: from, toPrice: bottom })
      },
      stop: (kind: number, id: number, ago: number) => {
        const object = tables[kind]?.get(id)
        const to = barAt(ago)
        if (object && to !== null) object.stop = to
      },
      remove: (kind: number, id: number) => {
        tables[kind]?.delete(id)
      },
      entry: (signal: number, direction: number, qty: number) => {
        if (direction !== 1 && direction !== -1) return
        intent({
          bar: index,
          kind: 'entry',
          signal,
          direction,
          qty: Number.isFinite(qty) && qty > 0 ? qty : null,
        })
      },
      close: (signal: number) => intent({ bar: index, kind: 'close', signal }),
      close_all: () => intent({ bar: index, kind: 'closeAll' }),
    },
  })
  const exports = instance.exports as { onStart?: () => void; onBar: (...bar: number[]) => void }
  exports.onStart?.()
  for (index = 0; index < count; index++) {
    intentsHere = 0
    const bar = index * BAR_FIELDS
    exports.onBar(
      at(bars, bar),
      at(bars, bar + 1),
      at(bars, bar + 2),
      at(bars, bar + 3),
      at(bars, bar + 4),
      at(bars, bar + 5),
    )
  }
  return { outputs, objects: tables.map((map) => [...map.values()]), intents }
}

/** 下标一定在范围内的取值；越界是我们的 bug，别悄悄变成 undefined。 */
function at(values: ArrayLike<number>, index: number): number {
  const value = values[index]
  if (value === undefined) throw new RangeError(`index ${index} out of range ${values.length}`)
  return value
}
