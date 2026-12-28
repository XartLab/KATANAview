// SPDX-License-Identifier: AGPL-3.0-only
import type { StudyHud } from '@katanaview/chart'
import { useLingui } from '@lingui/react/macro'
import { useId, type CSSProperties } from 'react'
import { Lcd } from '../../../ui/Lcd'
import { hudTone } from './hud'

/**
 * 一张 HUD 读数卡：卡头（指标给了才写）+ 一格一个 LCD 读数窗（组件卡 LCDReadout：标签在上、值在下，一行最多 4 个，多的换行）。
 * 是 DOM 不是画布上的字：读屏读得到，axe 查得到。值是指标排好的字，空的写「—」。
 */
export function HudCard({ hud }: { hud: StudyHud }) {
  const { t } = useLingui()
  const titleId = useId()
  if (!hud.tiles.length) return <span className="kc-hud-title">{hud.title}</span>
  const columns = { '--hud-cols': Math.min(hud.tiles.length, 4) } as CSSProperties
  return (
    <div
      className="kc-hud"
      role="group"
      style={columns}
      {...(hud.title ? { 'aria-labelledby': titleId } : { 'aria-label': t`指标读数` })}
    >
      {hud.title && (
        <span className="kc-hud-title" id={titleId}>
          {hud.title}
        </span>
      )}
      <div className="kc-hud-tiles">
        {hud.tiles.map((tile, index) => (
          <Lcd
            key={`${index}:${tile.label}`}
            label={tile.label}
            value={tile.text === '' ? null : tile.text}
            tone={hudTone(tile.color)}
            fill
          />
        ))}
      </div>
    </div>
  )
}
