// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Mountain } from 'lucide-react'
import type { BacktestResult, BacktestTrade } from '../../connections/sources/research'
import { IconButton } from '../../ui/IconButton'
import { usePanelHost } from '../kit/host'
import type { StrategyRun } from '../kit/order/strategy-runs'
import { useTesterView } from '../kit/order/tester-view'
import { TradeField } from './TradeField'
import { useKnobs } from './use-sweep'

/** 「复盘」页：每一笔。「参数地图」里正在试别的一组时，这里跟着换成那一组。 */
export function Recap({
  run,
  result,
  detached,
  onTrade,
  onTime,
}: {
  run: StrategyRun
  result: BacktestResult
  /** 报告不在图上：没有图可以对着调参数。 */
  detached: boolean
  onTrade?: ((trade: BacktestTrade) => void) | undefined
  onTime?: ((time: number | null) => void) | undefined
}) {
  const { t } = useLingui()
  const host = usePanelHost()
  const tunable = useKnobs(run).length > 0
  const { trial } = useTesterView(run.chartId)
  const tried = trial?.key === run.key ? trial.result : null
  return (
    <div className="kc-recap">
      <TradeField run={run} result={tried ?? result} onTrade={tried ? undefined : onTrade} onTime={onTime}>
        {tunable && !detached && (
          <IconButton label={t`打开参数地图`} onClick={() => host.showScriptPanel(run.chartId, 'paramMap')}>
            <Mountain />
          </IconButton>
        )}
      </TradeField>
    </div>
  )
}
