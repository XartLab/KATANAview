// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Mountain } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { spotsOf, type Knob } from '../../analysis/pine/knobs'
import type { BacktestResult, BacktestTrade } from '../../connections/sources/research'
import { IconButton } from '../../ui/IconButton'
import { usePanelHost } from '../kit/host'
import type { StrategyRun } from '../kit/order/strategy-runs'
import { setTuning } from '../kit/order/tuning'
import { applyKnobs, layerOf } from './apply-knobs'
import { Terrain } from './Terrain'
import { showTerrain, useTerrainShown } from './terrain-shown'
import { TradeField } from './TradeField'
import { useKnobTrial } from './use-knob-trial'
import { useKnobs, useSweep } from './use-sweep'

/** 每份策略上次拧的是哪两个数。 */
const chosen = new Map<string, readonly string[]>()

const NONE: readonly Knob[] = []

/** 「复盘」页：先在地形上找参数，旁边就是那一组的每一笔。 */
export function Recap({
  run,
  result,
  detached,
  onTrade,
  onTime,
}: {
  run: StrategyRun
  result: BacktestResult
  /** 报告不在图上：能试，不能写回去。 */
  detached: boolean
  onTrade?: ((trade: BacktestTrade) => void) | undefined
  onTime?: ((time: number | null) => void) | undefined
}) {
  const { t } = useLingui()
  const host = usePanelHost()
  const all = useKnobs(run)
  const [ids, setIds] = useState(() => chosen.get(run.key) ?? [])
  const knobs = useMemo(() => {
    const picked = ids.flatMap((id) => all.find((knob) => knob.id === id) ?? [])
    return picked.length > 0 ? picked : all.slice(0, 2)
  }, [all, ids])
  const shown = useTerrainShown()
  const sweep = useSweep(run, shown ? knobs : NONE)
  const [at, setAt] = useState<readonly number[] | null>(null)
  const [failure, setFailure] = useState('')
  const turns = useMemo(
    () =>
      at && at.length === knobs.length && at.some((value, index) => value !== knobs[index]!.value)
        ? knobs.map((knob, index) => [knob, at[index]!] as const)
        : null,
    [at, knobs],
  )
  const { result: trial, failed } = useKnobTrial(run, turns, !detached)
  const script = layerOf(host, run)?.layer.script
  const schema = run.pineScript?.schema
  useEffect(() => {
    if (!shown || !script || !schema) return
    // 编辑器里一个换行只占一位，按它的数法找位置。
    const spots = spotsOf(script.replace(/\r\n?/g, '\n'), schema, knobs).flatMap((spot, index) => {
      const next = turns?.[index]?.[1]
      const trying = next === undefined || next === knobs[index]!.value ? null : next
      return spot ? [{ start: spot.start, end: spot.end, trying }] : []
    })
    setTuning({ script, spots })
  }, [shown, script, schema, knobs, turns])
  useEffect(() => () => setTuning(null), [shown])
  const choose = useCallback(
    (next: readonly Knob[]) => {
      const list = next.map(({ id }) => id)
      chosen.set(run.key, list)
      setIds(list)
      setAt(null)
    },
    [run.key],
  )
  const apply = async () => {
    if (!turns) return
    const done = await applyKnobs(host, run, turns)
    setFailure(done.ok ? '' : done.message || t`没写回去，图上找不到这份脚本`)
  }
  return (
    <div className="kc-recap" data-terrain={sweep !== null || undefined}>
      {sweep && (
        <Terrain
          sweep={sweep}
          all={all}
          knobs={knobs}
          at={turns ? turns.map(([, value]) => value) : null}
          onKnobs={choose}
          onAt={setAt}
          onApply={detached ? undefined : () => void apply()}
          failure={failure || (failed ? t`这组没算出来，图上还是原来那组` : '')}
        />
      )}
      <TradeField run={run} result={trial ?? result} onTrade={trial ? undefined : onTrade} onTime={onTime}>
        {all.length > 0 && (
          <IconButton
            label={shown ? t`收起参数地形` : t`打开参数地形`}
            aria-pressed={shown}
            onClick={() => {
              setAt(null)
              showTerrain(!shown)
            }}
          >
            <Mountain />
          </IconButton>
        )}
      </TradeField>
    </div>
  )
}
