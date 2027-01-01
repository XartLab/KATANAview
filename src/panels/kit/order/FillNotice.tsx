// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useMemo, useState } from 'react'
import { verifyEquitySizing, withEquitySizing } from '../../../analysis/pine/costs'
import { Button } from '../../../ui/Button'
import { usePanelHost } from '../host'
import { checkPine, hasNewDraft } from '../run-script'
import type { ActionResult, PanelInstance } from '../types'
import { reportState } from './current-report'
import { useReviewedRuns } from './trade-focus'
import type { StrategyRun } from './strategy-runs'
import { fillIssue } from './fill-issue'
import '../../../styles/fill-notice.css'

export async function applyEquitySizing({
  source,
  script,
  verify,
  isCurrent,
  save,
}: {
  source: string | undefined
  script: string
  verify: (source: string, script: string) => Promise<boolean>
  isCurrent: () => boolean
  save: (script: string, isCurrent: () => boolean) => Promise<ActionResult>
}): Promise<{ ok: true } | { ok: false; kind: 'verify' | 'stale' } | { ok: false; kind: 'save'; message: string }> {
  if (!source || !(await verify(source, script))) return { ok: false, kind: 'verify' }
  if (!isCurrent()) return { ok: false, kind: 'stale' }
  const changed = await save(script, isCurrent)
  if (!changed.ok) return { ok: false, kind: 'save', message: changed.message }
  return { ok: true }
}

export function ChartFillNotices({ chart, workspaceId }: { chart: PanelInstance; workspaceId: string }) {
  const runs = useReviewedRuns(workspaceId)
  return (
    <div className="kc-chart-fill-notices">
      {runs.map((run) => run.chartId === chart.id && <FillNotice key={run.key} chart={chart} run={run} onChart />)}
    </div>
  )
}

export function FillNotice({ chart, run, onChart }: { chart: PanelInstance; run: StrategyRun; onChart?: boolean }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const [failure, setFailure] = useState<{ run: StrategyRun; message: string } | null>(null)
  const layer = chart.config.layers.find((item) => item.id === run.layerId)
  const issue = useMemo(() => (run.status.kind === 'done' ? fillIssue(run.status.result) : null), [run.status])
  const source = layer?.script
  const replacement = useMemo(
    () => (run.origin === 'pine' && issue?.kind === 'cash' && source ? withEquitySizing(source) : null),
    [run.origin, issue, source],
  )
  if (!issue || !layer || layer.hidden || reportState(run, chart) !== 'current') return null
  const fileId = layer.scriptId
  async function changeSize(script: string) {
    const result = await applyEquitySizing({
      source,
      script,
      verify: (before, after) => verifyEquitySizing(before, after, checkPine),
      isCurrent: () => !fileId || !source || !hasNewDraft(fileId, source),
      save: (next, isCurrent) => host.saveStrategyLayer(chart, run.layerId, next, isCurrent),
    })
    if (result.ok) return
    if (result.kind === 'save') return result.message
    if (result.kind === 'verify') return t`无法确认策略声明，仓位未改`
    return t`代码已改，请先重新运行`
  }
  const edit = () => {
    const opened = host.showScriptPanel(chart.id, 'editor', fileId)
    if (!opened.ok) setFailure({ run, message: opened.message })
  }
  const reason = () => {
    switch (issue.kind) {
      case 'cash':
        return t`${issue.count} 笔因本金不够没成交`
      case 'limit-up':
        return t`${issue.count} 笔因涨停没成交`
      case 'last-bar':
        return t`最后一根才有信号，延长回测区间`
      case 'unfilled':
        return t`成交量不足，换个回测区间`
      case 'zero-qty':
        return t`下单量为零，请调整仓位`
      case 'no-short':
        return t`这个品种不能做空，请改入场条件`
      case 'empty':
        return t`这段时间没有成交，检查入场条件或回测区间`
    }
  }
  if (onChart)
    return (
      <Button
        variant="ghost"
        size="sm"
        className="kc-fill-notice"
        title={reason()}
        onClick={() => host.showScriptPanel(chart.id, 'backtest', run.layerId)}
      >
        {issue.kind === 'cash' ? t`本金不足 · ${issue.count}` : reason()}
      </Button>
    )
  return (
    <div className="kc-fill-notice" role="status">
      {reason()}
      {replacement ? (
        <Button
          size="sm"
          title={t`按本金的 50% 回测`}
          onClick={async () => {
            const message = await changeSize(replacement)
            if (message) setFailure({ run, message })
          }}
        >{t`改成按本金比例下单`}</Button>
      ) : fileId ? (
        <Button size="sm" onClick={edit}>
          {issue.kind === 'cash' ? t`修改下单数量` : t`编辑策略`}
        </Button>
      ) : null}
      {failure?.run === run && <span role="alert">{failure.message}</span>}
    </div>
  )
}
