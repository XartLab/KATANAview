// SPDX-License-Identifier: AGPL-3.0-only
import type { CompileResult } from '@katanaview/script/engine'
import type { FromScript, ToScript } from './analysis/script/protocol'
import { reportWorkerErrors } from './logging/worker-errors'

// 指标脚本 Worker 的入口（决策记录 0036）：编译（按源码缓存）、跑一遍、交回每个槽一列。
// 主线程在 analysis/script/client.ts 里第一次用到脚本时建它，跑超时就整个结束重建。
// 编译器（AssemblyScript）的模块顶层有 await：静态引入的话，模块求值完之前到的消息没有 onmessage 接，会丢。
// 所以先同步挂上 onmessage，编译器在第一条消息到时再动态引入。

type Scope = {
  postMessage(message: FromScript, transfer?: Transferable[]): void
  onmessage: ((event: MessageEvent<ToScript>) => void) | null
}
const scope = self as unknown as Scope
reportWorkerErrors('script')

let initReported = false
const reportInitError = (error: unknown) => {
  if (initReported) return
  initReported = true
  scope.postMessage({ type: 'init-error', error: error instanceof Error ? error.message : String(error) })
}

const engine = import('@katanaview/script/engine')
void engine.catch(reportInitError)
const compiled = new Map<string, Promise<CompileResult>>()

scope.onmessage = async ({ data }) => {
  let loaded: Awaited<typeof engine>
  try {
    loaded = await engine
  } catch (error) {
    reportInitError(error)
    return
  }
  const { compileScript, runScript } = loaded
  let result = compiled.get(data.source)
  if (!result) {
    result = compileScript(data.source)
    compiled.set(data.source, result)
  }
  const module = await result
  if (!module.ok) {
    scope.postMessage({ type: 'error', id: data.id, error: module.error })
    return
  }
  scope.postMessage({ type: 'started', id: data.id })
  try {
    const { outputs, objects } = runScript(module.module, data.bars, data.slots, data.inputs, data.objectKinds)
    scope.postMessage(
      { type: 'result', id: data.id, outputs, objects },
      outputs.map((column) => column.buffer),
    )
  } catch (error) {
    scope.postMessage({ type: 'error', id: data.id, error: error instanceof Error ? error.message : String(error) })
  }
}
