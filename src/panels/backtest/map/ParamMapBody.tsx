// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { spotsOf, type Knob } from '../../../analysis/pine/knobs'
import { applyKnobs, layerOf } from '../apply-knobs'
import { useKnobTrial } from '../use-knob-trial'
import { useKnobs, useSweep } from '../use-sweep'
import { usePanelHost } from '../../kit/host'
import { useReportShown } from '../../kit/order/report-request'
import type { StrategyRun } from '../../kit/order/strategy-runs'
import { useReviewedRuns } from '../../kit/order/trade-focus'
import { setTuning } from '../../kit/order/tuning'
import type { PanelContext } from '../../kit/types'
import { ParamMap } from './ParamMap'
import '../../../styles/param-map.css'

/** 每份策略上次铺的是哪两个数。 */
const chosen = new Map<string, readonly string[]>()

/** 参数地图：图上那份策略换着参数跑几百遍，铺成一片能拖的地形。 */
export function ParamMapBody({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const runs = useReviewedRuns(ctx.workspaceId)
  const shown = useReportShown(ctx.workspaceId)
  // 报告翻到哪份就是哪份：它铺不出来也不换成别的，不然「用这组」会写到别的脚本里。
  const run = runs.find((entry) => entry.key === shown) ?? runs.at(-1)
  const ready = run?.pineScript && run.pineMarket ? run : null
  const [held, setHeld] = useState(ready)
  if (ready && ready !== held) setHeld(ready)
  // 正在重跑的那一下还没有行情，先留着上一遍的。
  const land = ready ?? (run?.status.kind === 'running' && held?.key === run.key ? held : null)
  return (
    <div className="kc-param-map">
      {land ? (
        <MapOf key={land.key} run={land} name={runs.length > 1 ? land.title : undefined} />
      ) : (
        <p className="kc-map-empty">
          {!run ? t`先把一份策略加到图表` : run.status.kind === 'running' ? '' : t`${run.title} 铺不出参数地图`}
        </p>
      )}
    </div>
  )
}

/** name：图上不止一份策略时才写明铺的是哪份。 */
function MapOf({ run, name }: { run: StrategyRun; name?: string }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const all = useKnobs(run)
  const [ids, setIds] = useState(() => chosen.get(run.key) ?? [])
  const knobs = useMemo(() => {
    const picked = ids.flatMap((id) => all.find((knob) => knob.id === id) ?? [])
    return picked.length > 0 ? picked : all.slice(0, 2)
  }, [all, ids])
  const sweep = useSweep(run, knobs)
  // 试的那组记着它是从哪一组拖出来的；脚本里的数一变就作废。
  const base = knobs.map(({ id, value }) => `${id}=${value}`).join()
  const [tried, setTried] = useState<{ base: string; at: readonly number[] } | null>(null)
  if (tried && tried.base !== base) setTried(null)
  const at = tried?.base === base ? tried.at : null
  const setAt = useCallback((next: readonly number[] | null) => setTried(next && { base, at: next }), [base])
  const [failure, setFailure] = useState('')
  const turns = useMemo(
    () =>
      at && at.length === knobs.length && at.some((value, index) => value !== knobs[index]!.value)
        ? knobs.map((knob, index) => [knob, at[index]!] as const)
        : null,
    [at, knobs],
  )
  const { failed } = useKnobTrial(run, turns, true)
  const script = layerOf(host, run)?.layer.script
  const schema = run.pineScript?.schema
  useEffect(() => {
    if (!script || !schema) return
    // 编辑器里一个换行只占一位，按它的数法找位置。
    const spots = spotsOf(script.replace(/\r\n?/g, '\n'), schema, knobs).flatMap((spot, index) => {
      const next = turns?.[index]?.[1]
      const trying = next === undefined || next === knobs[index]!.value ? null : next
      return spot ? [{ start: spot.start, end: spot.end, trying }] : []
    })
    setTuning({ script, spots })
  }, [script, schema, knobs, turns])
  useEffect(() => () => setTuning(null), [])
  const choose = useCallback(
    (next: readonly Knob[]) => {
      const list = next.map(({ id }) => id)
      chosen.set(run.key, list)
      setIds(list)
      setTried(null)
    },
    [run.key],
  )
  const apply = async () => {
    if (!turns) return
    const done = await applyKnobs(host, run, turns)
    setFailure(done.ok ? '' : done.message || t`没写回去，图上找不到这份脚本`)
  }
  if (!sweep) return <p className="kc-map-empty">{all.length > 0 ? '' : t`这份策略里没有能调的数`}</p>
  return (
    <ParamMap
      name={name}
      sweep={sweep}
      all={all}
      knobs={knobs}
      at={turns ? turns.map(([, value]) => value) : null}
      onKnobs={choose}
      onAt={setAt}
      onApply={() => void apply()}
      failure={failure || (failed ? t`这组没算出来` : '')}
    />
  )
}
