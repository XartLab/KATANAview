// SPDX-License-Identifier: AGPL-3.0-only
import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { Plus } from 'lucide-react'
import { Led } from '../../../ui/Led'
import type { ExampleScript } from '../../../analysis/script/examples'

// 指标库的「示例」（M3，#1993）：内置的示例脚本，K 线形态做成指标而不是固定的策略菜单。一点加到图上；
// 加上去的就是普通的脚本图层，可以改、可以存成「我的脚本」。行的样子跟「我的脚本」同一套。

const LABELS = {
  engulfing: {
    name: msg`吞没形态`,
    note: msg`看涨吞没标在低点下方，看跌吞没标在高点上方；不看前面的趋势`,
  },
  hammer: {
    name: msg`锤子线 · 射击之星`,
    note: msg`长影线、小实体，且前几根是下跌（锤子线）或上涨（射击之星）`,
  },
  doji: {
    name: msg`十字星`,
    note: msg`开收几乎相等，标在高点上方；开收相等的蜻蜓、墓碑十字也会同时被锤子线、射击之星标出`,
  },
  'ma-cross': {
    name: msg`均线交叉（策略）`,
    note: msg`快 EMA 上穿慢 EMA 进多、下穿平仓；加到图上出策略报告`,
  },
  turtle: {
    name: msg`海龟突破（策略）`,
    note: msg`收盘突破前 20 根最高价进多、跌破前 10 根最低价离场`,
  },
  'limit-up': {
    name: msg`打板 · 涨停次日（策略）`,
    note: msg`日线收盘封涨停，次日开盘买、第三天开盘卖；A 股日线用`,
  },
} as const

export const exampleName = (id: ExampleScript['id']) => LABELS[id].name

// 策略报告标题里的策略名（#2271）：同一个策略，不带指标库里那个「（策略）」后缀——报告本身就是策略报告。
const REPORT_NAMES: Partial<Record<ExampleScript['id'], MessageDescriptor>> = {
  'ma-cross': msg`均线交叉`,
  turtle: msg`海龟突破`,
  'limit-up': msg`打板 · 涨停次日`,
}

export const exampleReportName = (id: ExampleScript['id']): MessageDescriptor | undefined => REPORT_NAMES[id]

// 内置策略示例的信号名（#3028 评审）：脚本里 strategy.signals 是我们起的固定英文标识（examples.ts），回测报告与交易 K 线弹层
// 按界面语言写这里的译名，不在中文界面里混英文。次序同脚本声明里的 signals；用户改过的脚本不用这里（名字是作者的）。
// 中文按进场的缘由起名（金叉、突破、涨停次日）：打板不写「涨停」，免得跟弹层里「涨停日买入」的标注混；英文照旧是脚本里的标识。
const SIGNAL_NAMES: Partial<Record<ExampleScript['id'], readonly MessageDescriptor[]>> = {
  'ma-cross': [msg({ message: '金叉', context: '内置策略示例的信号名（MA Cross 的 Long）' })],
  turtle: [msg({ message: '突破', context: '内置策略示例的信号名（Turtle 的 Breakout）' })],
  'limit-up': [msg({ message: '涨停次日', context: '内置策略示例的信号名（Limit-up Next Day 的 Limit-up）' })],
}

export const exampleSignalNames = (id: ExampleScript['id']): readonly MessageDescriptor[] | undefined =>
  SIGNAL_NAMES[id]

export function ExampleScripts({
  examples,
  active,
  onChart,
  onActive,
  onAdd,
}: {
  examples: readonly ExampleScript[]
  active: number
  /** 每个示例在这张图上有几个。 */
  onChart: (example: ExampleScript) => number
  onActive: (index: number) => void
  onAdd: (example: ExampleScript) => void
}) {
  const { t, i18n } = useLingui()
  const title = t`示例`
  return (
    <>
      <div className="k-label kc-ib-head">
        {title}
        <span>{examples.length}</span>
      </div>
      <div role="listbox" aria-label={title}>
        {examples.map((example, index) => {
          const name = i18n._(LABELS[example.id].name)
          const count = onChart(example)
          return (
            <div
              key={example.id}
              role="option"
              aria-selected={index === active}
              aria-label={name}
              className="kc-ib-row"
              onMouseEnter={() => onActive(index)}
              onClick={() => onAdd(example)}
            >
              <span className="kc-ib-main">
                <b>
                  {name}
                  {count > 0 && (
                    <span className="kc-ib-on">
                      <Led state="on" label={t`已在图上`} />
                      <Trans>图上 {count}</Trans>
                    </span>
                  )}
                </b>
                <span className="kc-ib-meta">{i18n._(LABELS[example.id].note)}</span>
              </span>
              <span className="kc-ib-side kc-ib-script-side">
                {index === active && (
                  <span className="kc-ib-add">
                    <Plus />
                    <Trans>添加</Trans>
                  </span>
                )}
              </span>
            </div>
          )
        })}
      </div>
    </>
  )
}
