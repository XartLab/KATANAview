// SPDX-License-Identifier: AGPL-3.0-only
import { unifiedMergeView } from '@codemirror/merge'
import { EditorState } from '@codemirror/state'
import { EditorView, lineNumbers } from '@codemirror/view'
import { useLingui } from '@lingui/react/macro'
import { ThumbsDown, ThumbsUp, X } from 'lucide-react'
import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { readVersions, subscribeVersions, type ScriptVersion } from '../../analysis/script/history'
import { formatDateTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { IconButton } from '../../ui/IconButton'
import { signed } from '../kit/number-text'
import type { StrategyRun } from '../kit/order/strategy-runs'
import { pineLanguage } from './pine-language'
import { tryVersion } from './try-version'
import { nearestCurve, versionCurves, type VersionResult } from '../kit/version-curves'
import { RowButton } from './RowButton'

/** 从那一版改到现在：删掉的红，加上的绿，没动的折起来。 */
function Changes({ from, to, label }: { from: string; to: string; label: string }) {
  const { t } = useLingui()
  const parent = useRef<HTMLDivElement>(null)
  const same = t`… 没改的 $ 行`
  useEffect(() => {
    const view = new EditorView({
      parent: parent.current!,
      doc: to,
      extensions: [
        lineNumbers(),
        pineLanguage,
        EditorState.readOnly.of(true),
        EditorState.phrases.of({ '$ unchanged lines': same }),
        EditorView.darkTheme.of(true),
        EditorView.contentAttributes.of({ 'aria-label': label }),
        unifiedMergeView({
          original: from,
          mergeControls: false,
          highlightChanges: true,
          collapseUnchanged: {},
        }),
      ],
    })
    return () => view.destroy()
  }, [from, to, label, same])
  return <div className="kc-editor-area" ref={parent} />
}

/** 历史版本：每一版在同一段行情里怎么走，一条线一版；点线或点名单看它改了什么，能恢复。 */
export function HistoryPane({
  script,
  text,
  run,
  restore,
  close,
}: {
  script: string
  text: string
  /** 图上这份策略的报告；没放到图上就只比代码。 */
  run: StrategyRun | undefined
  restore: (code: string) => void
  close: () => void
}) {
  const { t } = useLingui()
  useDisplayZone()
  const [versions, setVersions] = useState<ScriptVersion[] | null>(null)
  const [chosen, setChosen] = useState<number | null>(null)
  const [hover, setHover] = useState<number | null>(null)
  useEffect(() => {
    let live = true
    const unsubscribe = subscribeVersions((id, list) => {
      if (id !== script) return
      live = false
      setVersions([...list].reverse())
    })
    void readVersions(script).then((list) => {
      if (live) setVersions([...list].reverse())
    })
    return () => {
      live = false
      unsubscribe()
    }
  }, [script])
  const [results, setResults] = useState<ReadonlyMap<string, VersionResult | null>>(new Map())
  const market = run?.pineMarket
  // run 每次发布都是新对象，只有换了行情才重算。
  const trial = useEffectEvent((code: string) => (run ? tryVersion(code, run) : null))
  useEffect(() => {
    if (!versions || !market) return
    let live = true
    void (async () => {
      const done = new Map<string, VersionResult | null>()
      for (const code of new Set([text, ...versions.map((item) => item.code)])) {
        const result = await trial(code)
        if (!live) return
        done.set(code, result)
        setResults(new Map(done))
      }
    })()
    return () => {
      live = false
    }
  }, [versions, text, market])

  const list = useMemo(() => versions ?? [], [versions])
  const at = chosen ?? list.findIndex((item) => item.code !== text)
  const picked = list[at]
  const curves = useMemo(
    () => versionCurves([text, ...list.map((item) => item.code)].map((code) => results.get(code) ?? null)),
    [results, list, text],
  )
  const { low, high } = curves
  const y = (value: number) => 100 - ((value - low) / (high - low || 1)) * 100
  const path = (curve: number[]) =>
    curve.map((value, i) => `${i ? 'L' : 'M'}${(i / (curve.length - 1)) * 100} ${y(value)}`).join('')
  // 线的序号里 0 是现在这份，名单从 1 排起；压在最上面的最后画。
  const lit = hover ?? (picked ? at + 1 : 0)
  const order = curves.curves.map((_, i) => i).sort((a, b) => Number(a === lit) - Number(b === lit) || b - a)
  const net = (code: string) => {
    const result = results.get(code)
    return result ? (
      <em data-pnl={result.cell.net > 0 ? 'up' : result.cell.net < 0 ? 'down' : undefined}>
        {signed(result.cell.net)}
      </em>
    ) : null
  }
  const reason = { save: t`保存`, chart: t`放到图上`, restore: t`恢复前`, auto: t`自动留的` }
  return (
    <section className="kc-editor-history" aria-label={t`历史版本`}>
      <header>
        <b>{t`历史版本`}</b>
        {picked && picked.code !== text && (
          <Button size="sm" variant="primary" onClick={() => restore(picked.code)}>{t`恢复这一版`}</Button>
        )}
        <IconButton label={t`回到代码`} onClick={close}>
          <X />
        </IconButton>
      </header>
      {curves.curves.some(Boolean) && (
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          role="img"
          aria-label={t`每一版的盈亏曲线`}
          onPointerMove={(event) => {
            const box = event.currentTarget.getBoundingClientRect()
            setHover(
              nearestCurve(curves, (event.clientX - box.left) / box.width, 1 - (event.clientY - box.top) / box.height),
            )
          }}
          onPointerLeave={() => setHover(null)}
          onClick={() => {
            if (hover) setChosen(hover - 1)
          }}
        >
          <line x1="0" x2="100" y1={y(0)} y2={y(0)} />
          {order.map((i) => {
            const curve = curves.curves[i]
            return (
              curve && (
                <path key={i} d={path(curve)} data-now={i === 0 || undefined} data-lit={i === lit || undefined} />
              )
            )
          })}
        </svg>
      )}
      <div className="kc-editor-versions">
        <ol>
          <li data-lit={lit === 0 || undefined}>
            <span>
              {t`现在`}
              {net(text)}
            </span>
          </li>
          {list.map((item, i) => (
            <li key={item.at} data-lit={lit === i + 1 || undefined}>
              <RowButton
                aria-current={i === at ? 'true' : undefined}
                onClick={() => setChosen(i)}
                onPointerEnter={() => setHover(i + 1)}
                onPointerLeave={() => setHover(null)}
              >
                {formatDateTime(item.at)}
                {net(item.code)}
                <small>{reason[item.reason]}</small>
                {(item.why || item.verdict) && (
                  <small className="kc-editor-version-note">
                    {item.verdict && (
                      <span title={item.verdict.why}>
                        {item.verdict.useful ? <ThumbsUp aria-hidden /> : <ThumbsDown aria-hidden />}
                        {item.verdict.useful ? t`有用` : t`没用`}
                      </span>
                    )}
                    <span title={item.why}>{item.why}</span>
                  </small>
                )}
              </RowButton>
            </li>
          ))}
        </ol>
        {picked ? (
          <Changes key={picked.at} from={picked.code} to={text} label={t`从这一版改到现在`} />
        ) : (
          <p>{versions && t`保存或放到图上时会留一版`}</p>
        )}
      </div>
    </section>
  )
}
