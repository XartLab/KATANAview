// SPDX-License-Identifier: AGPL-3.0-only
// scripts：指标与策略脚本（决策记录 0036 + 2026-11-15 策略接口）：一份 JSON 声明加一个 WASM 模块。
// WASM 在装的时候就查两件事（0036 的「构造上的安全」）：能编译；只导入 katana 下允许的九个名字（真源在 @katanaview/script），并导出 onBar。
// 要了别的导入的模块，前端实例化时也会被拒，这里提前拒，装的人立刻看到原因。
import { SCRIPT_WASM_IMPORTS } from '@katanaview/script'
import { z } from 'zod'
import { LIMITS } from '../limits.ts'
import { PackError, type PackCategory } from '../types.ts'
import { itemId, packPath, parseFile, readJson } from './shared.ts'

const schema = z
  .array(z.object({ id: itemId, declaration: packPath, wasm: packPath }).strict())
  .min(1)
  .max(LIMITS.scriptEntries)

/** 0036 + 2026-11-15 策略接口：与 @katanaview/script/engine 共用同一份九个宿主导入白名单。 */
export const SCRIPT_IMPORTS: readonly string[] = SCRIPT_WASM_IMPORTS

// 服务的 tsconfig 只带 ES2023 与 node 的类型，不含 DOM 里的 WebAssembly 声明；Node 运行时自带，这里只声明用到的三个。
declare const WebAssembly: {
  Module: {
    new (bytes: Uint8Array): object
    imports(module: object): { module: string; name: string; kind: string }[]
    exports(module: object): { name: string; kind: string }[]
  }
}

const declaration = z.object({ title: z.string().min(1).max(LIMITS.title) }).passthrough()

export function checkWasm(bytes: Uint8Array, path: string): void {
  let module: object
  try {
    module = new WebAssembly.Module(bytes)
  } catch (error) {
    throw new PackError(`${path} 不是合法的 WASM 模块：${error instanceof Error ? error.message : String(error)}`)
  }
  for (const item of WebAssembly.Module.imports(module))
    if (item.module !== 'katana' || !SCRIPT_IMPORTS.includes(item.name))
      throw new PackError(
        `${path} 要了不允许的导入 ${item.module}.${item.name}（只许 katana 的 ${SCRIPT_IMPORTS.join('、')}）`,
      )
  if (!WebAssembly.Module.exports(module).some((item) => item.name === 'onBar' && item.kind === 'function'))
    throw new PackError(`${path} 没有导出 onBar 函数`)
}

export const scriptsCategory: PackCategory<z.infer<typeof schema>> = {
  name: 'scripts',
  schema,
  async load(value, { files }) {
    const items = []
    for (const entry of value) {
      const parsed = parseFile(declaration, await readJson(files, entry.declaration), entry.declaration)
      const bytes = await files.readBytes(entry.wasm)
      checkWasm(bytes, entry.wasm)
      items.push({
        id: entry.id,
        data: { id: entry.id, declaration: parsed, wasm: Buffer.from(bytes).toString('base64') },
      })
    }
    return { items }
  },
}
