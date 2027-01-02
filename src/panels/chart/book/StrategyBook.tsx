// SPDX-License-Identifier: AGPL-3.0-only
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { ArrowUp, FileCode, FlaskConical, PencilLine, Play, Plus, TriangleAlert } from 'lucide-react'
import { useMemo, useState } from 'react'
import '../../../styles/strategy-book.css'
import { Button } from '../../../ui/Button'
import { IconButton } from '../../../ui/IconButton'
import { TextInput } from '../../../ui/TextInput'
import { askAgent } from '../../kit/ask-agent'
import { chartFrame } from '../../kit/chart-interval'
import { usePanelHost } from '../../kit/host'
import { signed } from '../../kit/number-text'
import { applyFile, scriptLayer } from '../../kit/run-script'
import { ScriptImports } from '../../kit/ScriptImports'
import type { PanelContext, PanelDialogProps, PanelInstance } from '../../kit/types'
import { nearestCurve, versionCurves, type VersionResult } from '../../kit/version-curves'
import { bookRows, editRequest, toneOf, type BookRow } from './book'
import { useBars, useResults, useVersions } from './use-book'

// 我的策略：一行一个，曲线是现在这版，底下淡的是以前几版，一眼看出越改越好还是越改越差。
// 点一行，图、代码、报告一起换成它；底下那一格直接跟 AI 说怎么改。

function Book({ ctx, onClose }: { ctx: PanelContext; onClose: () => void }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const files = useSelector(host.store, (s) => s.prefs.scripts)
  const chart = ctx.instance
  const live = useSelector(host.execution.store, (s) => s.paperInstances)
  const versions = useVersions(files)
  const rows = useMemo(() => bookRows(files, versions, live ?? []), [files, versions, live])
  const strategies = rows.filter((row) => row.strategy)
  const indicators = rows.filter((row) => !row.strategy)
  const codes = useMemo(() => rows.filter((row) => row.strategy).map((row) => row.codes), [rows])
  const results = useResults(codes, useBars(chart), chart)
  const [wish, setWish] = useState('')
  const [problem, setProblem] = useState('')
  const current = rows.find((row) => scriptLayer(chart, row.file))
  const market = chart.symbol ? `${chart.symbol} ${chartFrame(chart.config.settings) ?? ''}`.trim() : ''

  const edit = (id?: string) => {
    const shown = host.showScriptPanel(chart.id, 'editor', id)
    if (shown.ok) onClose()
    else setProblem(shown.message)
  }
  const open = ({ file }: BookRow) => {
    const applied = applyFile(host, ctx.workspaceId, chart.id, file)
    if (!applied.ok) return setProblem(applied.message)
    edit(file.id)
  }
  const ask = () => {
    if (!current || !wish.trim()) return
    const asked = askAgent(host, ctx.openDialog, editRequest(current.file, wish.trim(), market || t`图上的品种`))
    setProblem(asked.ok ? '' : asked.message)
    if (asked.ok) onClose()
  }

  return (
    <div className="kc-book">
      <header>
        <span>{strategies.length > 1 && t`同一段行情里比`}</span>
        <IconButton label={t`写一个新的`} onClick={() => edit()}>
          <Plus />
        </IconButton>
      </header>
      <div className="kc-book-list">
        {rows.length === 0 && (
          <div className="kc-book-empty">
            <p>{t`还没有策略。写一个、导入一个，或者让 AI 写一个。`}</p>
            <ScriptImports open={edit} onError={setProblem} template="strategy" />
          </div>
        )}
        {strategies.map((row) => (
          <StrategyRow
            key={row.file.id}
            row={row}
            chart={chart}
            results={row.codes.map((code) => results.get(code))}
            picked={row === current}
            onOpen={() => open(row)}
          />
        ))}
        {indicators.length > 0 && <h3>{t`指标`}</h3>}
        {indicators.map((row) => (
          <Button
            variant="ghost"
            key={row.file.id}
            className="kc-book-indicator"
            aria-pressed={row === current}
            onClick={() => open(row)}
          >
            <FileCode aria-hidden />
            <b>{row.file.name}</b>
            <span>{row.last?.why ?? (row.edits > 0 && t`改过 ${row.edits} 版`)}</span>
            {scriptLayer(chart, row.file) && <em>{t`图上`}</em>}
          </Button>
        ))}
      </div>
      {problem && <p role="alert">{problem}</p>}
      {current && (
        <form
          onSubmit={(event) => {
            event.preventDefault()
            ask()
          }}
        >
          <TextInput
            aria-label={t`让 AI 改 ${current.file.name}`}
            placeholder={t`让 AI 改「${current.file.name}」，比如：亏损单拿短一点`}
            value={wish}
            onChange={(event) => setWish(event.target.value)}
          />
          <Button size="sm" variant="primary" type="submit" disabled={!wish.trim()} aria-label={t`交给 AI`}>
            <ArrowUp />
          </Button>
        </form>
      )}
    </div>
  )
}

function StrategyRow({
  row,
  chart,
  results,
  picked,
  onOpen,
}: {
  row: BookRow
  chart: PanelInstance | undefined
  /** 跟 codes 对着；undefined 还没算到，null 算不出来。 */
  results: readonly (VersionResult | null | undefined)[]
  picked: boolean
  onOpen: () => void
}) {
  const { t } = useLingui()
  const [hover, setHover] = useState(0)
  const curves = versionCurves(results.map((result) => result ?? null))
  const { low, high } = curves
  const y = (value: number) => 100 - ((value - low) / (high - low || 1)) * 100
  const at = curves.curves[hover] ? hover : 0
  const shown = results[at]
  const before = results[1]
  const now = results[0]
  const stage = row.live
    ? { Icon: Play, text: row.live.state === 'retrying' ? t`模拟户，正在重连` : t`模拟户在跑`, tone: 'live' }
    : now === null
      ? { Icon: TriangleAlert, text: t`跑不起来`, tone: 'bad' }
      : chart && scriptLayer(chart, row.file)
        ? { Icon: FlaskConical, text: t`图上回测`, tone: undefined }
        : { Icon: PencilLine, text: t`没放到图上`, tone: undefined }
  const delta = now && before ? now.cell.net - before.cell.net : null
  return (
    <Button variant="ghost" className="kc-book-row" aria-pressed={picked} onClick={onOpen}>
      <b>{row.file.name}</b>
      <strong data-tone={shown ? toneOf(shown.cell.net) : undefined}>
        {shown ? signed(shown.cell.net) : shown === null ? '—' : ''}
      </strong>
      <svg
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        aria-hidden
        onPointerMove={(event) => {
          const box = event.currentTarget.getBoundingClientRect()
          setHover(
            nearestCurve(curves, (event.clientX - box.left) / box.width, 1 - (event.clientY - box.top) / box.height) ??
              0,
          )
        }}
        onPointerLeave={() => setHover(0)}
      >
        {now && <line x1="0" x2="100" y1={y(0)} y2={y(0)} />}
        {curves.curves
          .map((curve, i) => ({ curve, i }))
          .sort((a, b) => Number(a.i === at) - Number(b.i === at) || b.i - a.i)
          .map(
            ({ curve, i }) =>
              curve && (
                <polyline
                  key={i}
                  data-lit={i === at || undefined}
                  data-tone={toneOf(results[i]!.cell.net)}
                  points={curve.map((value, x) => `${(x / (curve.length - 1)) * 100},${y(value)}`).join(' ')}
                />
              ),
          )}
      </svg>
      <span data-tone={stage.tone}>
        <stage.Icon aria-hidden />
        {stage.text}
      </span>
      <small>
        {at > 0
          ? t`往前第 ${at} 版，${shown?.cell.trades ?? 0} 笔`
          : row.last
            ? `${row.last.why}${row.last.verdict ? ` · ${row.last.verdict.useful ? t`有用` : t`没用`}` : ''}`
            : delta !== null
              ? t`比上一版 ${signed(delta)}`
              : now && t`${now.cell.trades} 笔`}
      </small>
    </Button>
  )
}

/** 图表上的「策略」：浮在图上，挑一个就走，图、代码、报告一起换成它。 */
export function StrategyBook({ open, onClose, ctx }: PanelDialogProps) {
  const { t } = useLingui()
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent bare overlayClassName="kc-book-backdrop" className="kc-book-window k-glass">
        <DialogTitle bare className="kc-visually-hidden">{t`我的策略`}</DialogTitle>
        <DialogDescription
          bare
          className="kc-visually-hidden"
        >{t`点一个，图、代码和报告一起换成它。`}</DialogDescription>
        <Book ctx={ctx} onClose={onClose} />
      </DialogContent>
    </Dialog>
  )
}
