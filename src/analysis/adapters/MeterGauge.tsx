// SPDX-License-Identifier: AGPL-3.0-only
import { Meter, type MeterDisplay, type MeterTone } from '@katana-ui/react/quant'
import { StaleNote } from '../../ui/StaleNote'
import type { Formatted } from '../format'

/**
 * 数落在哪一档颜色（组件卡 Meter：越过阈值 tone 切 warn；刻度形态弱势的指针转红）：
 * 到 warnAbove 及以上是 warn，低于 dangerBelow 是 danger，别的是 accent（卡里的「进行中」）；数取不到是 off（停用，灰）。
 * 阈值由定义给，件里不带默认数：卡写的「弱势 < 30」是相对强弱那一种读数的口径，换一种数就不对了。
 */
export function meterTone(
  value: number | null,
  { warnAbove, dangerBelow }: { warnAbove?: number; dangerBelow?: number },
): MeterTone {
  if (value === null) return 'off'
  if (warnAbove !== undefined && value >= warnAbove) return 'warn'
  if (dangerBelow !== undefined && value < dangerBelow) return 'danger'
  return 'accent'
}

/**
 * Gauge 件的组件卡画法（#669）：KatanaUI 的 Meter。meter 是 10px 凹槽里点阵纹理的填充（量用长度编码，不用实色），
 * needle 是一根指针加 0/25/50/75/100 的刻度，sync 是带齿的分段条加右侧大百分比。
 * 名字与数永远在（卡：不做「只有一根条」）；档位词跟在名字后面，说明放在悬停里（看板格子里不摊开，跟默认的进度条一样）。
 * share 是数在 min 到 max 之间的位置（0 到 1）；取不到时（null）条是空的、数那里写原因、颜色退成停用。
 * 停住的值（决策记录 0037）跟读数窗一个口径：条照最后一次的数画，下面一行写「停在 14:32 · 原因」；
 * 颜色不按阈值转琥珀、红（那是在说现在的数），换成停用的灰（#669 第二轮独立审查）。
 * 刻度线（mark）只有 meter、sync 画：Meter 的指针形态（gauge）不画它，传进去读屏还会说有一根刻度线，所以不传。
 */
export function MeterGauge({
  label,
  shown,
  share,
  display,
  tone,
  markShare,
  markLabel,
  level,
  note,
}: {
  label: string
  shown: Formatted
  share: number | null
  display: MeterDisplay
  tone: MeterTone
  markShare?: number | null
  markLabel?: string
  level?: string
  note?: string
}) {
  const mark = display === 'gauge' || markShare === null || markShare === undefined ? undefined : markShare * 100
  return (
    <div className="kc-an-gauge-hover" title={note}>
      <Meter
        label={
          level ? (
            <>
              {label} <span className="kc-an-badge is-neutral">{level}</span>
            </>
          ) : (
            label
          )
        }
        value={(share ?? 0) * 100}
        max={100}
        valueText={shown.text}
        tone={shown.stale ? 'off' : tone}
        display={display}
        mark={mark}
        markLabel={mark === undefined ? undefined : markLabel}
      />
      {shown.stale && <StaleNote className="is-inline" at={shown.stale.at} reason={shown.stale.reason} />}
    </div>
  )
}
