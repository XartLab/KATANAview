// SPDX-License-Identifier: AGPL-3.0-only
// 清单类别 contributes.runners 接到扩展包装载层（M1，#2057）的窄接口：一个类别 = schema + load(登记项, ctx) 返回撤销函数。
// 先按这个形状写，M1 的类别注册表落地后对上它的真实签名（只改这个文件）；本模块不碰 packs/。

import type { ZodType } from 'zod'
import { createRunnerHost, type PackContext, type Revoke, type RunnerHost } from './host.ts'
import { runnerEntrySchema, type RunnerEntry } from './manifest.ts'

export type PackCategory<Entry> = {
  /** 清单里 contributes 下的键。 */
  id: string
  schema: ZodType<Entry, unknown>
  load(entry: Entry, ctx: PackContext): Promise<Revoke>
}

export const runnersCategory = (
  host: RunnerHost = createRunnerHost(),
): PackCategory<RunnerEntry> & { host: RunnerHost } => ({
  id: 'runners',
  schema: runnerEntrySchema,
  load: (entry, ctx) => host.load(entry, ctx),
  host,
})
