// SPDX-License-Identifier: AGPL-3.0-only
import { Popover, PopoverContent, PopoverTrigger, Sparkline } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { stepSeries } from '../step-series'
import { StepTrailView } from './StepTrailView'

// 表格里的台阶线格（#2666，竞价走势）：小台阶线本身是个按钮，点它（或焦点在上面按回车）在格子下面弹出大图（StepTrailView），
// 悬停大图读每一格的值；点行别处照旧联动。照复盘吧「全市场竞价数据明细」的「点行看大图」，只照功能，大图跟着这一格出，不另开格子、不占表的版面。

export function StepsCell({
  steps,
  label,
  name,
  code,
  slots,
}: {
  steps: readonly (number | null)[]
  /** 列名，也是大图的图名。 */
  label: string
  name: string
  code: string | null
  slots: readonly string[]
}) {
  const { t } = useLingui()
  const series = stepSeries(steps)
  return (
    <Popover>
      <PopoverTrigger className="kc-an-steps-trigger" aria-label={t`${name} 的${label}，点开看大图`}>
        <Sparkline
          values={series.values}
          times={series.times}
          domain={series.domain}
          variant="baseline"
          baseline={0}
          showLast={false}
          label={label}
          className="kc-an-spark kc-an-steps"
        />
      </PopoverTrigger>
      <PopoverContent
        variant="menu"
        side="bottom"
        align="start"
        sideOffset={4}
        className="kc-an-steps-pop"
        // 焦点留在小台阶线上：大图是看的，不抢焦点（Esc 关、再点一下关）；悬停照样读每一格。
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <StepTrailView name={name} code={code} steps={steps} slots={slots} caption={label} />
      </PopoverContent>
    </Popover>
  )
}
