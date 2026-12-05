// SPDX-License-Identifier: AGPL-3.0-only
import { Tooltip as TipRoot, TooltipContent, TooltipProvider, TooltipTrigger } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { Led } from './Led'

// 行情新鲜度徽标（#2720，对齐表 TSP D15）：一盏小灯 + 「3 秒前」，悬停出来源、刷新周期、最近成功、最近错误，点一下重新取数。
// 只管画：状态、读数与悬停里的几行由调用方算好传进来（新鲜度在 connections/freshness.ts，每秒重算的包装在 panels/kit/FreshnessIndicator.tsx），
// 所以这个件不知道数据源，可以原样搬进 KatanaUI（PR 里列在「应搬到 KatanaUI 的件」）。
// 灯：实时绿、延迟黄、停更红；收盘数据与等待数据不亮（off），只写字。读数是高频刷新的面，不加装饰动效，只有按下时轻缩一下（ui.css 的 .kc-fresh）。
// 悬停卡用 KatanaUI 的 Tooltip 底座（跟 ui/Tooltip.tsx 同一套外观与 500ms 延时），里面是几行「名 值」，不是一句话，所以不走只收字符串的 ui/Tooltip。

/** 灯的颜色：调用方按新鲜度给。 */
export type FreshnessTone = 'ok' | 'warn' | 'danger' | 'off'

export type FreshnessDetail = { label: string; value: string }

const DELAY_MS = 500

export function FreshnessBadge({
  tone,
  status,
  reading,
  details,
  onReload,
}: {
  tone: FreshnessTone
  /** 状态的字：实时、延迟、停更、收盘数据、等待数据。 */
  status: string
  /** 徽标上的读数：「3 秒前」；没有读数（还没取到）时不给，徽标写状态的字。 */
  reading?: string
  /** 悬停卡里的几行：来源、刷新周期、最近成功、最近错误。 */
  details: readonly FreshnessDetail[]
  /** 点一下重新取数；不给就是只读的（不能重取的来源）。 */
  onReload?: () => void
}) {
  const { t } = useLingui()
  const text = reading ?? status
  const label = onReload
    ? t`${status}：${reading ?? status}，点一下重新取数`
    : reading
      ? t`${status}：${reading}`
      : status
  return (
    <TooltipProvider delayDuration={DELAY_MS} skipDelayDuration={0}>
      <TipRoot disableHoverableContent>
        <TooltipTrigger asChild>
          <button
            type="button"
            className="kc-fresh"
            data-tone={tone}
            aria-label={label}
            aria-disabled={onReload ? undefined : true}
            onClick={onReload}
          >
            <Led tone={tone} small label={status} />
            <span className="kc-fresh-text">{text}</span>
          </button>
        </TooltipTrigger>
        <TooltipContent className="k-tip kc-fresh-card" side="bottom" aria-label={label}>
          <b className="kc-fresh-card-status" data-tone={tone}>
            {status}
          </b>
          <dl>
            {details.map((row) => (
              <div key={row.label}>
                <dt>{row.label}</dt>
                <dd>{row.value}</dd>
              </div>
            ))}
          </dl>
          {onReload ? <span className="kc-fresh-card-hint">{t`点一下重新取数`}</span> : null}
        </TooltipContent>
      </TipRoot>
    </TooltipProvider>
  )
}
