// SPDX-License-Identifier: AGPL-3.0-only
import { Trans, useLingui } from '@lingui/react/macro'
import { resolveSettings } from '../../panels/kit/config'
import { specFor } from '../../panels/registry'
import { shortDay, weekdayNames } from '../../panels/chart/intraday/intraday-days'
import { intlLocale } from '../../i18n/intl-locale'
import { Button } from '../../ui/Button'
import { Segmented } from '../../ui/Segmented'
import { Toggle } from '../../ui/Toggle'
import { COMPARE_FRAMES, compareBarState } from '../../workspace/compare/compare-bar-model'
import type { ConsoleWorkspace } from '../../workspace/model'
import type { ConsoleController } from '../../workspace/store'

// 多股对比条（复盘吧 Z97，#3005）：多股对比的那一页（两张以上的图是多股对比成员）在画布上面多一条：
// 几只、全页周期（日 / 周 / 月 / 60 / 30 / 15 / 5 / 1 分，一处切所有日 K，分时不动）、十字线与时间同步的开关、分时看的是哪一天（回到今天，跟分时底栏的同名按钮一样）。
// 复盘吧的多股联动把周期按钮放在整页顶上（对齐表 Z97 的记录）；TSP 一次只看一只，周期在每张图自己的头上。我们两样都留：每张图仍能单独切，这里一处切全页。
// 改图一律经 controller.panelAction（跟界面、window.katana 同一个入口）；同步开关是工作区的「同步」里那两项，这里只是一个顺手的总开关。

export function CompareBar({ workspace, controller }: { workspace: ConsoleWorkspace; controller: ConsoleController }) {
  const { t } = useLingui()
  const state = compareBarState(workspace, (widget) => resolveSettings(specFor(widget.kind), widget.config.settings))
  if (!state) return null
  const first = state.candles[0] ?? state.intraday[0]
  // 分钟档写「60分」这样带单位（复盘吧只写数字，读屏念出来是光秃秃的数）。
  const names: Record<(typeof COMPARE_FRAMES)[number], string> = {
    D: t({ message: '日', context: '周期' }),
    W: t({ message: '周', context: '周期' }),
    MN: t({ message: '月', context: '周期' }),
    H1: t({ message: '60分', context: '周期' }),
    M30: t({ message: '30分', context: '周期' }),
    M15: t({ message: '15分', context: '周期' }),
    M5: t({ message: '5分', context: '周期' }),
    M1: t({ message: '1分', context: '周期' }),
  }
  const setFrame = (frame: string) => {
    for (const id of state.candles) {
      controller.panelAction(id, { type: 'set', key: 'barType', value: 'time' })
      controller.panelAction(id, { type: 'set', key: 'timeframe', value: frame })
    }
    // 工作区开着周期同步时，同组的分时会跟着日 K 换周期：拨回 1 分钟（分时只看 1 分钟线）。
    if (workspace.sync.interval)
      for (const id of state.intraday) controller.panelAction(id, { type: 'set', key: 'timeframe', value: 'M1' })
  }
  const setSynced = (on: boolean) => {
    controller.panelAction(first, { type: 'sync', flag: 'crosshair', value: on })
    controller.panelAction(first, { type: 'sync', flag: 'time', value: on })
  }
  const day = state.tradeDate === null ? null : shortDay(state.tradeDate, weekdayNames(intlLocale()))
  return (
    <div className="kc-compare-bar" role="region" aria-label={t`多股对比`}>
      <span className="kc-compare-bar-title">
        <Trans>多股对比 · {state.count} 只</Trans>
      </span>
      {state.candles.length > 0 && (
        <Segmented
          size="sm"
          label={t`全页周期`}
          value={state.frame}
          options={COMPARE_FRAMES.map((frame) => [frame, names[frame]] as const)}
          onValue={setFrame}
        />
      )}
      <label className="kc-compare-bar-sync">
        <Toggle checked={state.synced} onChange={setSynced} label={t`十字线与时间同步`} />
        <span aria-hidden="true">
          <Trans>十字线与时间同步</Trans>
        </span>
      </label>
      <span className="kc-compare-bar-day" role="status">
        {/* 点 K 线选日只在日线上能用（use-trade-day-pick.ts）：切到周、月、分钟线时提示换回「日」，不叫人去点点不动的图。 */}
        {day !== null ? (
          <Trans>分时：{day}</Trans>
        ) : state.frame === 'D' ? (
          <Trans>分时：最近交易日 · 点任一只日 K 换日子</Trans>
        ) : (
          <Trans>分时：最近交易日 · 切回「日」可点 K 线换日子</Trans>
        )}
      </span>
      {day !== null && (
        <Button size="sm" onClick={() => controller.panelAction(first, { type: 'set', key: 'tradeDate', value: '' })}>
          <Trans>回到今天</Trans>
        </Button>
      )}
    </div>
  )
}
