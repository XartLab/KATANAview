// SPDX-License-Identifier: AGPL-3.0-only
import { Progress, Tag } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import '../../styles/data-status.css'
import '../../styles/close-pipeline.css'
import type { PipelineRun, PipelineStage } from '../../connections/sources/close-pipeline'
import { formatDateTime, formatTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { PanelState } from '../kit/PanelState'
import { activeStage, datasetCounts, defaultOpen, stageProgress, stageTone, statusTone } from './close-pipeline-model'
import { useClosePipeline } from './use-close-pipeline'
import { usePipelineText } from './use-pipeline-text'

// 「数据 › 盘后」（#2998，TSP I07）：本机服务收盘后的管道（取数 → 校验 → 重算增强表）现在在干什么、最后一次成功是什么时候、
// 每次运行每一阶段的进度与说明，和「现在跑」。界面思路参考 tick-stock-panel（MIT，2fcd397）同步历史里的阶段卡片与进度（只看了它的
// 数据结构：job_store 的 stage / progress / log），按我们的件写。比它多的：每阶段各记状态（部分成功不算失败）、说明写清几只、哪几只、为什么。

export function ClosePipelineBody() {
  const { t } = useLingui()
  const text = usePipelineText()
  useDisplayZone()
  const view = useClosePipeline()
  const state = view.state
  const running = state?.running ?? null
  const [open, setOpen] = useState<string | null | undefined>(undefined)
  const [notice, setNotice] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)

  if (!state)
    return (
      <div className="kc-data">
        {view.failed ? (
          <PanelState title={t`没有连上本机服务`}>
            <p>{t`盘后管道在本机服务里跑：用桌面版，或用 pnpm dev:all 起的界面与服务。`}</p>
          </PanelState>
        ) : (
          <PanelState title={t`正在读盘后管道`} />
        )}
      </div>
    )

  // 用户没点过就展开在跑的那条或最新一条
  const opened = open === undefined ? defaultOpen(state) : open
  const runNow = async (date?: string) => {
    setStarting(true)
    const error = await view.start(date)
    setStarting(false)
    setNotice(
      error === null
        ? null
        : error === 'busy'
          ? t`已经有一次在跑，跑完再点`
          : error === 'invalid_date'
            ? date
              ? t`${date} 不能重跑：只能跑最近 30 天里收了盘的交易日`
              : t`现在没有能跑的交易日：最近一个交易日还没到 15:35`
            : error === 'offline'
              ? t`读不到本机服务`
              : t`没跑起来（${error}）`,
    )
    if (error === null) setOpen(undefined)
  }

  const last = state.lastSuccess
  const active = activeStage(running)
  return (
    <div className="kc-data kc-close" aria-busy={running !== null}>
      <div className="kc-data-bar">
        <span className="kc-data-summary">
          {last ? (
            <>
              {t`最后一次成功：${last.date} 的盘后，${formatDateTime(last.endedAt)} 跑完`}
              {last.status === 'partial' && <span className="kc-data-muted">{t`（部分成功）`}</span>}
            </>
          ) : (
            t`还没有成功跑过`
          )}
          {state.source && <span className="kc-data-muted">{t` · 数据源 ${state.source}`}</span>}
        </span>
        {view.failed && view.at !== null && (
          <span className="kc-data-stale" role="alert">
            {t`读不到本机服务。停在 ${formatTime(view.at)}`}
          </span>
        )}
        <Button size="sm" variant="primary" onClick={() => void runNow()} disabled={starting || running !== null}>
          {running ? t`正在跑…` : t`现在跑`}
        </Button>
      </div>
      {notice && (
        <p className="kc-close-notice" role="alert">
          {notice}
        </p>
      )}
      <div className="kc-close-scroll">
        <section className="kc-close-now" aria-label={t`现在`} data-tone={running ? 'neutral' : 'idle'}>
          {running ? (
            <>
              <strong>{t`正在跑 ${running.date} 的盘后 · ${text.via(running.via)}`}</strong>
              <span>
                {active
                  ? t`第 ${running.stages.indexOf(active) + 1} / ${running.stages.length} 步 ${text.stage(active.id)}：${active.done} / ${active.total} 只`
                  : t`准备中`}
              </span>
              {active && (
                <Progress
                  className="kc-close-now-bar"
                  value={Math.min(active.done, active.total)}
                  max={Math.max(active.total, 1)}
                  aria-label={t`${text.stage(active.id)}的进度`}
                />
              )}
            </>
          ) : state.waiting ? (
            <span>{text.waiting(state.waiting)}</span>
          ) : (
            <span>{t`最近 30 天的交易日都跑过了；下一个交易日收盘后再跑`}</span>
          )}
        </section>
        {state.runs.length === 0 ? (
          <PanelState title={t`还没有运行记录`}>
            <p>{t`每个交易日收盘后（不早于 15:35、那天的全市场日线就绪后）自动跑一次；服务没开的日子开机补跑最近 30 天的。也可以点「现在跑」。`}</p>
          </PanelState>
        ) : (
          <ol className="kc-close-runs" aria-label={t`运行记录`}>
            {state.runs.map((run) => (
              <RunItem
                key={run.id}
                run={run}
                open={opened === run.id}
                onToggle={() => setOpen(opened === run.id ? null : run.id)}
                onRerun={running || starting ? null : () => void runNow(run.date)}
              />
            ))}
          </ol>
        )}
      </div>
    </div>
  )
}

function RunItem({
  run,
  open,
  onToggle,
  onRerun,
}: {
  run: PipelineRun
  open: boolean
  onToggle: () => void
  /** 重跑这一天；在跑时是 null（按钮灰着）。 */
  onRerun: (() => void) | null
}) {
  const { t } = useLingui()
  const text = usePipelineText()
  const panelId = `kc-close-run-${run.id}`
  return (
    <li className="kc-close-run" data-status={run.status}>
      <button
        type="button"
        className="kc-close-run-head"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={onToggle}
      >
        <span className="kc-close-date">{run.date}</span>
        <Tag tone={statusTone(run.status)}>{text.status(run.status)}</Tag>
        <span className="kc-data-muted">{text.via(run.via)}</span>
        <span className="kc-close-when">{formatDateTime(run.startedAt)}</span>
        <span className="kc-close-took">{run.tookMs === null ? '' : text.duration(run.tookMs)}</span>
      </button>
      {open && (
        <div id={panelId} className="kc-close-detail">
          <ol className="kc-close-stages" aria-label={t`${run.date} 的各阶段`}>
            {run.stages.map((stage) => (
              <StageItem key={stage.id} stage={stage} history={run.history} />
            ))}
          </ol>
          {run.status !== 'running' && (
            <div className="kc-close-actions">
              <Button size="sm" onClick={onRerun ?? undefined} disabled={onRerun === null}>
                {t`重跑 ${run.date}`}
              </Button>
              <span className="kc-data-muted">{t`按现在的数据把这一天再跑一遍，覆盖那天的增强表`}</span>
            </div>
          )}
        </div>
      )}
    </li>
  )
}

function StageItem({ stage, history }: { stage: PipelineStage; history: number | null }) {
  const { t } = useLingui()
  const text = usePipelineText()
  const { done, total } = stageProgress(stage)
  const counts: string[] = []
  if (stage.id === 'fetch' && stage.counts.members !== undefined)
    counts.push(t`${stage.counts.loaded ?? 0} / ${stage.counts.members} 只取到日线`)
  if (stage.id === 'fetch')
    for (const dataset of datasetCounts(stage)) counts.push(t`${text.dataset(dataset.id)} ${dataset.rows} 行`)
  if (stage.id === 'validate' && stage.counts.usable !== undefined) counts.push(t`${stage.counts.usable} 只可用`)
  if (stage.id === 'compute' && stage.counts.rows !== undefined) counts.push(t`增强表 ${stage.counts.rows} 行 × 37 列`)
  if (stage.id === 'compute' && history !== null) counts.push(t`按最多 ${history} 根日线算`)
  const showBar = stage.state === 'running' || total > 0
  return (
    <li className="kc-close-stage" data-state={stage.state}>
      <div className="kc-close-stage-head">
        <span className="kc-close-stage-name" title={text.stageHint(stage.id)}>
          {text.stage(stage.id)}
        </span>
        <Tag tone={stageTone(stage.state)} outlined={stage.state === 'pending' || stage.state === 'skipped'}>
          {text.stageState(stage.state)}
        </Tag>
        {showBar && (
          <Progress
            className="kc-close-bar"
            value={done}
            max={Math.max(total, 1)}
            tone={stageTone(stage.state)}
            aria-label={t`${text.stage(stage.id)}的进度`}
          />
        )}
        <span className="kc-close-count">{total > 0 ? `${done} / ${total}` : ''}</span>
        <span className="kc-close-took">{stage.tookMs === null ? '' : text.duration(stage.tookMs)}</span>
      </div>
      {counts.length > 0 && <p className="kc-close-counts">{counts.join(' · ')}</p>}
      {stage.notes.length > 0 && (
        <ul className="kc-close-notes">
          {stage.notes.map((note, i) => (
            <li key={`${note.code}-${i}`} data-level={note.level}>
              {text.note(note)}
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}
