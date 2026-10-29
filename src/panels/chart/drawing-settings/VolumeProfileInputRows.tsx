// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）src/window/drawings/settings/volume-profile.tsx 的 VolumeProfileInputRows 改写，取自 28b5ede（2026-10-22）。
// 成交量分布输入页：行布局（行数 / 每行跳动点数）、行大小、成交量（涨跌 / 总量 / Delta）、价值区成交量，固定区间另有「向右延长」。

import { volumeProfileStyle, type VolumeProfileStyle } from '@katanaview/chart'
import { useLingui } from '@lingui/react/macro'
import { CheckRow } from './CheckRow'
import { DecimalInput } from './DecimalInput'
import { Dropdown } from './Dropdown'
import { SettingsRow } from './SettingsRow'
import { useSettings } from './settings-context'

const int = (value: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(value)))

export function VolumeProfileInputRows() {
  const { t } = useLingui()
  const { drawing, patchStyle } = useSettings()
  const vp = volumeProfileStyle(drawing.kind, drawing.style)
  const patch = (change: Partial<VolumeProfileStyle>) => patchStyle({ vp: { ...vp, ...change } })
  return (
    <>
      <SettingsRow label={t`行布局`}>
        <Dropdown
          label={t`行布局`}
          width={160}
          value={vp.rowsLayout}
          options={[
            ['rows', t`行数`],
            ['ticks', t`每行跳动点数`],
          ]}
          onChange={(rowsLayout) => patch({ rowsLayout: rowsLayout === 'ticks' ? 'ticks' : 'rows' })}
        />
      </SettingsRow>
      <SettingsRow label={t`行大小`}>
        <DecimalInput label={t`行大小`} value={vp.rows} onCommit={(value) => patch({ rows: int(value, 1, 1000000) })} />
      </SettingsRow>
      <SettingsRow label={t`成交量`}>
        <Dropdown
          label={t`成交量`}
          value={vp.volume}
          options={[
            ['upDown', t`涨跌`],
            ['total', t`总量`],
            ['delta', 'Delta'],
          ]}
          onChange={(volume) =>
            patch({ volume: volume === 'total' ? 'total' : volume === 'delta' ? 'delta' : 'upDown' })
          }
        />
      </SettingsRow>
      <SettingsRow label={t`价值区成交量`}>
        <DecimalInput
          label={t`价值区成交量`}
          value={vp.vaVolume}
          onCommit={(value) => patch({ vaVolume: int(value, 0, 100) })}
        />
      </SettingsRow>
      {drawing.kind === 'fixed-range-volume-profile' && (
        <CheckRow checked={vp.extendRight} onChange={(extendRight) => patch({ extendRight })} label={t`向右延长`} />
      )}
    </>
  )
}
