// SPDX-License-Identifier: AGPL-3.0-only
// 清单类别 contributes.runners，接扩展包装载层（M1，#2057）的类别注册表（packs/types.ts 的 PackCategory）：schema 校验清单里这一段，
// needs 列出要连的域名与要起的命令（装的时候给人看，没声明的一律拒），load 装运行器、登记项（卸载时注册表自己摘），dispose 杀进程。

import { z } from 'zod'
import type { PackCategory } from '../packs/types.ts'
import { createRunnerHost, sourceIdOf, type Revoke, type RunnerHost } from './host.ts'
import type { DatasetStatus } from './runner.ts'
import type { DatasetSpec } from '@katanaview/market/wire'
import { runnerEntrySchema, type RunnerEntry } from './manifest.ts'

const sectionSchema = z
  .array(runnerEntrySchema)
  .max(32)
  .refine((entries) => new Set(entries.map((entry) => entry.id)).size === entries.length, 'runner ids must be unique')

/** 登记表里一个运行器的一行：数据集的完整说明与现在的状态（计算中 / 完成于 / 失败：原因），M2 的数据集层读它。 */
export type RunnerItemData = {
  source: string
  runner: string
  command: string
  network: readonly string[]
  datasets: readonly { spec: DatasetSpec; status: DatasetStatus }[]
  failure?: string
}

function itemOf(host: RunnerHost, packId: string, entry: RunnerEntry): { id: string; data: RunnerItemData } {
  const source = sourceIdOf(packId, entry.id)
  const runner = host.runners().find((one) => one.source === source)?.runner
  const failure = runner?.failure()
  return {
    id: source,
    data: {
      source,
      runner: entry.id,
      command: entry.command,
      network: entry.network,
      datasets: (runner?.datasets() ?? []).map((spec) => ({
        spec,
        status: runner?.status(spec.id) ?? { state: 'idle' },
      })),
      ...(failure ? { failure: failure.message } : {}),
    },
  }
}

/** 服务的数据集层读 runners 类别的登记项（与 datasets 类别并列）：每个运行器登记的数据集，带数据源编号与状态。 */
export function runnerDatasets(
  items: readonly { category: string; data: unknown }[],
): Array<{ source: string; spec: DatasetSpec; status: DatasetStatus }> {
  return items
    .filter((item) => item.category === 'runners')
    .flatMap((item) => {
      const data = item.data as RunnerItemData
      return data.datasets.map((one) => ({ source: data.source, ...one }))
    })
}

export function runnersCategory(host: RunnerHost = createRunnerHost()): PackCategory<RunnerEntry[]> {
  return {
    name: 'runners',
    schema: sectionSchema,
    // 装的时候给人看（#2056 第 7 条）：要连哪些域名、要起哪些命令。
    needs: (entries) => ({
      network: [...new Set(entries.flatMap((entry) => entry.network))],
      runner: [...new Set(entries.map((entry) => entry.command))],
    }),
    async load(entries, context) {
      const { pack } = context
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
      const items = () => entries.map((entry) => itemOf(host, pack.id, entry))
      // 崩溃、恢复、任务完成时（数据集状态变了）用注册表给的 update 原子替换本包 runners 类别下的项；
      // update 是 #2064 独立审后加进 LoadContext 的（还没推时没有，那就只在装载时登记一次）。
      const sources = new Set(entries.map((entry) => sourceIdOf(pack.id, entry.id)))
      const update = (context as { update?: (items: readonly { id: string; data: unknown }[]) => unknown }).update
      const stop = host.watch((event) => {
        if (event.type === 'status' && sources.has(event.source))
          void Promise.resolve(update?.(items())).catch(() => {})
      })
      return {
        items: items(),
        dispose: async () => {
          stop()
          await undo()
        },
      }
    },
  }
}
