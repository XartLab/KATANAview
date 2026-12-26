// SPDX-License-Identifier: AGPL-3.0-only
import { frameLabel, parseFrame } from '@katanaview/market/frames'
import type { EngineInstance } from '@katanaview/market/wire/engine'
import type { EngineBudgetState } from '@katanaview/market/wire/engine-budget'
import type { LaunchRecord } from '@katanaview/market/wire/engine-launch'
import type { ParamsSchema } from '@katanaview/market/wire/engine-params'
import { useLingui } from '@lingui/react/macro'
import { useContext, useState } from 'react'
import { useServiceSources } from '../../connections/sources/data-sources'
import { textOf } from '../../i18n/text'
import { translateText } from '../../i18n/translate-message'
import { formatDateTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { PanelHostContext } from '../kit/host'
import { money, percent, signed } from '../kit/number-text'
import { useCostText } from '../kit/order/use-cost-text'
import { launchParams, launchVersion, paramLabel, quoteCurrencyOf } from './run-center-model'

/** 实例是从哪份回测启动的：点了回到那份报告，图上已经不是那份了就看当时存下的摘要。 */
export function LaunchBacktest({
  budget,
  instance,
  schema,
}: {
  /** launch 是 null 就是没有记录；没带是不知道有没有，为什么在 unknown 里。 */
  budget: EngineBudgetState | undefined
  /** 引擎现在报的参数、策略版本从这里取。 */
  instance: EngineInstance
  schema: ParamsSchema | null
}) {
  const { t } = useLingui()
  const host = useContext(PanelHostContext)
  const [open, setOpen] = useState(false)
  const launch = budget?.launch
  if (!launch) {
    const why =
      launch === null ? t`没有回测记录` : budget?.unknown === 'account' ? t`等引擎报账户` : t`记录暂时读不出来`
    return (
      <div className="kc-ins-launch kc-ins-sub" title={t`启动时的回测：${why}`}>
        {why}
      </div>
    )
  }
  const { result, report } = launch.backtest
  const params = launchParams(launch, instance.params, schema)
  const version = launchVersion(launch, instance.catalogVersion)
  // 短字排在数字旁边，整句在悬停里；改过的在前，没核对的在后。
  const notes = [
    params === 'changed' && { warn: true, text: t`参数改过`, full: t`参数改过，跟启动时不同` },
    version === 'changed' && { warn: true, text: t`策略版本变了`, full: t`策略版本变了，跟启动时不同` },
    params === 'unknown' && { warn: false, text: t`参数没核对`, full: t`启动后没核对参数` },
    version === 'unknown' && { warn: false, text: t`版本没核对`, full: t`启动时没记下策略版本，没法核对` },
  ].filter((note) => note !== false)
  const [profit, drawdown] = [percent(result.profitRate), percent(result.drawdownRate)]
  return (
    <div className="kc-ins-launch" onClick={(event) => event.stopPropagation()}>
      <Button
        variant="link"
        size="sm"
        className="kc-run-launch-link"
        aria-label={t`启动时的回测：收益 ${profit}，最大回撤 ${drawdown}`}
        title={t`启动时的回测：收益 ${profit}，最大回撤 ${drawdown}，点开看报告`}
        onClick={() => setOpen(!host?.openReport?.(report).ok)}
      >
        <span>
          <span className="kc-ins-label">{t`回测`}</span>
          {t`收益 ${profit}`}
        </span>
        <span>{t`最大回撤 ${drawdown}`}</span>
      </Button>
      {notes.length > 0 && (
        <span className="kc-ins-launch-notes">
          {notes.map((note) => (
            <span key={note.text} className={`kc-ins-launch-note${note.warn ? ' is-warn' : ''}`} title={note.full}>
              {note.text}
            </span>
          ))}
        </span>
      )}
      <ConsoleDialog
        open={open}
        onOpenChange={setOpen}
        plain
        title={t`启动时的回测`}
        description={t`启动时存下的条件和结果`}
        width={480}
      >
        <LaunchSummary launch={launch} schema={schema} />
      </ConsoleDialog>
    </div>
  )
}

function LaunchSummary({ launch, schema }: { launch: LaunchRecord; schema: ParamsSchema | null }) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const sources = useServiceSources()
  const costText = useCostText()
  const { backtest, params, changed, instrument } = launch
  const { result, tuning, costs } = backtest
  const frame = parseFrame(backtest.timeframe)
  const source = sources.find((item) => item.id === backtest.source)
  const currency = quoteCurrencyOf(instrument) ?? ''
  const when = (time: number) => formatDateTime(time, zone)
  const list = (values: LaunchRecord['params']) =>
    Object.entries(values)
      .map(([key, value]) => {
        const property = schema?.properties[key]
        return `${property ? paramLabel(key, property) : key} ${value}`
      })
      .join(' · ')
  const [from, to, bars] = [when(backtest.from), when(backtest.to), backtest.bars.toLocaleString('en-US')]
  const [profit, rate] = [signed(result.profit), percent(result.profitRate)]
  const [drop, dropRate] = [money(result.drawdown), percent(result.drawdownRate)]
  const facts: (readonly [string, string])[] = [
    [t`收益（含未平仓）`, `${profit} ${currency} · ${rate}`],
    [t`最大回撤`, `${drop} ${currency} · ${dropRate}`],
    [t`交易笔数`, String(result.trades)],
    [t`初始资金`, `${money(backtest.capital)} ${currency}`],
    [t`策略`, launch.strategyId],
    [t`参数`, list(params)],
    ...(Object.keys(changed).length > 0 ? [[t`启动时改成`, list(changed)] as const] : []),
    [t`品种和周期`, `${instrument} · ${frame ? translateText(frameLabel(frame)) : backtest.timeframe}`],
    [t`区间`, t`${from} 至 ${to}，${bars} 根`],
    [t`数据来源`, source ? textOf(source.name) : (backtest.source ?? t`没有记下`)],
    [t`成本`, costText(costs, costs).text],
  ]
  if (tuning) {
    const { tried } = tuning
    const [start, split, end] = [when(tuning.from), when(tuning.split), when(tuning.to)]
    facts.push(
      [t`参数优化`, t`试过 ${tried} 组`],
      [t`挑参数用的`, t`${start} 至 ${split}`],
      [t`留着核对的`, t`${split} 至 ${end}`],
    )
  }
  return (
    <div className="kc-run-launch">
      <p className="kc-run-note-inline">{t`图表已经改过或关掉，这是启动时存下的`}</p>
      <dl className="kc-facts">
        {facts.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
