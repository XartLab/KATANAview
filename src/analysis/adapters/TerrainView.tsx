// SPDX-License-Identifier: AGPL-3.0-only
import { HeatTerrain, type TerrainView as View } from '@katana-ui/react/quant'
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import type { Problem } from '../../i18n/problem'
import { ReasonText } from '../../ui/ReasonText'
import { Segmented } from '../../ui/Segmented'
import { StaleNote } from '../../ui/StaleNote'
import type { TableData } from '../table-rows'
import type { TerrainMatrix } from '../terrain-model'
import '../../styles/terrain.css'

// 「地形」件的界面（#3133）：平面与立体两种看法，画法全在 KatanaUI 的 HeatTerrain。看法只在这一格里，不存档。
export function TerrainView({
  label,
  matrix,
  reason,
  stale,
  empty,
}: {
  label: string
  matrix: TerrainMatrix
  reason: string | Problem | null
  stale: TableData['stale']
  empty?: string
}) {
  const { t } = useLingui()
  const [view, setView] = useState<View>('terrain')
  const shown = matrix.rows.length
  if (reason !== null && shown === 0)
    return (
      <p className="kc-an-table-reason">
        <ReasonText reason={reason} />
      </p>
    )
  return (
    <div className="kc-ter">
      <div className="kc-ter-bar">
        <Segmented
          size="sm"
          label={t`看法`}
          value={view}
          options={[
            ['plane', t`平面`],
            ['terrain', t`立体`],
          ]}
          onValue={(value) => setView(value as View)}
        />
        {shown < matrix.total && <span className="kc-ter-count">{t`前 ${shown} 行，共 ${matrix.total} 行`}</span>}
        {stale && <StaleNote at={stale.at} reason={stale.reason} />}
      </div>
      <HeatTerrain
        className="kc-ter-chart"
        view={view}
        columns={matrix.columns}
        rows={matrix.rows}
        labels={{
          chart: label,
          hint: t`方向键走格，回车选中，Shift 加方向键转视角，加减号缩放，Esc 复位。`,
          reset: t`复位`,
          value: t`数量`,
          reason: t`原因`,
          legend: { low: t`较少`, high: t`较多` },
          none: empty ?? t`没有数据`,
        }}
      />
    </div>
  )
}
