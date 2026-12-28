// SPDX-License-Identifier: AGPL-3.0-only
import type { Severity } from '@katana-ui/react'
import type {
  PipelineRun,
  PipelineStage,
  PipelineState,
  RunStatus,
  StageState,
} from '../../connections/sources/close-pipeline'

// 「数据 › 盘后」（#2998）的纯逻辑：状态的语气、耗时、轮询间隔、默认展开哪条。界面只拼字。

/** 有在跑的时候多久读一次：同无人值守任务（TASKS_POLL_MS，起步值 1 秒，#1981）——看得到进度一格格涨，本机往返很快。 */
export const RUNNING_POLL_MS = 1000
/** 没在跑的时候多久读一次：服务每分钟才看一次该不该跑（close-pipeline/service.ts），再勤也看不到新东西。 */
export const IDLE_POLL_MS = 60_000

/** 在跑或服务正在看该不该跑（看完可能马上起一次补跑）时勤读。 */
export const pollMs = (state: PipelineState | null): number =>
  state?.running || state?.checking ? RUNNING_POLL_MS : IDLE_POLL_MS

/** 整次的语气：成功 ok、部分成功 warn、失败 danger、在跑 neutral。颜色只重复字的意思，不是涨跌（不走涨红跌绿）。 */
export const statusTone = (status: RunStatus): Severity =>
  status === 'done' ? 'ok' : status === 'partial' ? 'warn' : status === 'failed' ? 'danger' : 'neutral'

export const stageTone = (state: StageState): Severity =>
  state === 'done' ? 'ok' : state === 'partial' ? 'warn' : state === 'failed' ? 'danger' : 'neutral'

/** 毫秒 → 「1 分 05 秒」这种的两段：分钟与秒（不到一分钟只给秒）。 */
export function minutesSeconds(ms: number): { minutes: number; seconds: number } {
  const total = Math.round(ms / 1000)
  return { minutes: Math.floor(total / 60), seconds: total % 60 }
}

/** 进度条读数：没开始的阶段 0 / 0 也画成空条，不画满。 */
export const stageProgress = (stage: PipelineStage): { done: number; total: number } => ({
  done: Math.min(stage.done, stage.total),
  total: stage.total,
})

/** 正在跑的那一阶段；没在跑是 null。 */
export const activeStage = (run: PipelineRun | null): PipelineStage | null =>
  run?.stages.find((stage) => stage.state === 'running') ?? null

/** 默认展开哪一条：最上面那条（最新的交易日）。在跑的进度另在「现在」一栏写（补跑的老日子排在下面，展开它会在看不见的地方）。 */
export const defaultOpen = (state: PipelineState | null): string | null => state?.runs[0]?.id ?? null

/** 取数阶段里读到的那天的数据集：编号与行数，按服务给的次序。 */
export function datasetCounts(stage: PipelineStage): { id: string; rows: number }[] {
  return Object.entries(stage.counts)
    .filter(([key]) => key.startsWith('dataset:'))
    .map(([key, rows]) => ({ id: key.slice('dataset:'.length), rows }))
}
