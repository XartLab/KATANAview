// SPDX-License-Identifier: AGPL-3.0-only
import { Trans, useLingui } from '@lingui/react/macro'
import { Button } from '../../../ui/Button'
import { PanelState } from '../../kit/PanelState'
import type { PanelContext } from '../../kit/types'
import { intlLocale } from '../../../i18n/intl-locale'
import { shortDay, weekdayNames } from './intraday-days'
import { isIntradayMode, useIntradayView } from './intraday-view'

// 分时要看的那天取不到时（比数据源最早的还早、那天没有柱；K16，#2671）：中性的限制态，不是出错，不用红色。
// 写清哪天、为什么，给「回到今天」，以及：比最早的还早时「看最早的那天」，那天没有柱时「后一个交易日」。
// 图盖一层底，不让后面还摆着的别的时段被当成那一天。
export function IntradayLimit({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const view = useIntradayView(ctx.instance.id)
  if (!view?.limit || !isIntradayMode(ctx.settings)) return null
  const setDate = (date: string | null) => ctx.dispatch({ type: 'set', key: 'tradeDate', value: date ?? '' })
  const earliest = view.earliest
  const newest = view.dates[view.dates.length - 1]
  const before = earliest !== null && view.target !== null && view.target < earliest
  return (
    <div className="kc-intraday-limit">
      <PanelState
        tag={t({ message: '限制', context: '状态' })}
        title={view.limit.title}
        actions={
          <>
            <Button onClick={() => setDate(null)}>
              <Trans>回到今天</Trans>
            </Button>
            {before && earliest !== null ? (
              <Button onClick={() => setDate(earliest === newest ? null : earliest)}>
                <Trans>看最早的 {shortDay(earliest, weekdayNames(intlLocale()), newest?.slice(0, 4))}</Trans>
              </Button>
            ) : (
              view.next !== undefined &&
              view.next !== null && (
                <Button onClick={() => setDate(view.next ?? null)}>
                  <Trans>后一个交易日</Trans>
                </Button>
              )
            )}
          </>
        }
      >
        {view.limit.detail && <p>{view.limit.detail}</p>}
      </PanelState>
    </div>
  )
}
