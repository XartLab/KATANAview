// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useEffectEvent } from 'react'
import { useResolvedSymbol } from '../../kit/symbol/resolve-symbol'
import type { ChartFeatureEnv } from '../feature-env'
import { studyMarket } from './study-market'

/** 把品种的交易规则交给图表包的指标（study-market.ts）：换了品种（或品种认出来了）就重给一次。 */
export function useStudyMarket({ api, ctx, symbol }: ChartFeatureEnv) {
  const resolved = useResolvedSymbol(symbol, ctx.instance.id)
  const instrument = resolved.state === 'ready' ? resolved.instrument : null
  const sync = useEffectEvent(() => {
    api?.applyOptions({ market: studyMarket(instrument, Date.now()) })
  })
  useEffect(() => {
    sync()
  }, [api, instrument?.ref])
}
