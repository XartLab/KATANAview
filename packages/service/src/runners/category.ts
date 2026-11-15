// SPDX-License-Identifier: AGPL-3.0-only
// 清单类别 contributes.runners，接扩展包装载层（M1，#2057）的类别注册表：一个类别 = schema + load(段, 上下文) 返回登记项与撤销。
// 下面三个类型是 M1 在 agent/2057-pack-loader 的提交 fc48413 里 packs/types.ts 的 PackCategory、LoadContext、LoadResult 的形状（2026-11-15 读），
// 结构一致，所以 runnersCategory() 的结果能直接交给 PackRegistry.registerCategory。本模块不碰 packs/，M1 合进 main 后把这三个类型换成从 ../packs/types.ts 引入（机械改动）。

import { z } from 'zod'
import { createRunnerHost, sourceIdOf, type Revoke, type RunnerHost } from './host.ts'
import { runnerEntrySchema, type RunnerEntry } from './manifest.ts'

type LoadContext = { readonly pack: { readonly id: string; readonly dir: string } }
type LoadResult = { items: readonly { id: string; data: unknown }[]; dispose?: () => Promise<void> }
type PackCategory<Value> = {
  name: string
  schema: z.ZodType<Value>
  after?: readonly string[]
  needs?(value: Value): { network?: readonly string[]; runner?: readonly string[] }
  load(value: Value, context: LoadContext): Promise<LoadResult>
}

const sectionSchema = z
  .array(runnerEntrySchema)
  .max(32)
  .refine((entries) => new Set(entries.map((entry) => entry.id)).size === entries.length, 'runner ids must be unique')

export function runnersCategory(
  host: RunnerHost = createRunnerHost(),
): PackCategory<RunnerEntry[]> & { host: RunnerHost } {
  return {
    name: 'runners',
    schema: sectionSchema,
    // 装的时候给人看（#2056 第 7 条）：要连哪些域名、要起哪些命令。
    needs: (entries) => ({
      network: [...new Set(entries.flatMap((entry) => entry.network))],
      runner: [...new Set(entries.map((entry) => entry.command))],
    }),
    async load(entries, { pack }) {
      const revokes: Revoke[] = []
      const undo = async () => {
        for (const revoke of revokes.splice(0).reverse()) await revoke()
      }
      try {
        for (const entry of entries) revokes.push(await host.load(entry, { packId: pack.id, packDir: pack.dir }))
      } catch (error) {
        await undo()
        throw error
      }
      const items = entries.map((entry) => {
        const source = sourceIdOf(pack.id, entry.id)
        const found = host.runners().find((one) => one.source === source)
        const failure = found?.runner.failure()
        return {
          id: source,
          data: {
            source,
            runner: entry.id,
            command: entry.command,
            network: entry.network,
            datasets: found?.runner.datasets().map((spec) => spec.id) ?? [],
            ...(failure ? { failure: failure.message } : {}),
          },
        }
      })
      return { items, dispose: undo }
    },
    host,
  }
}
