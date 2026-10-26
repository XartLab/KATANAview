// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）src/window/drawings/settings/style-tab.tsx 的 fibLabels、fibChannelLabels 一段改写，取自 28b5ede（2026-10-22）。
// 斐波那契回撤 / 扩展的标签行：价格（勾）、档位（勾加「值 / 百分比」）、标签（水平加垂直对齐）、文字（勾加水平加垂直对齐，通道没有）、字号；
// 斐波那契通道只有前四行。照抄：垂直对齐按存的值反着叫（存 bottom 叫「上」），时间区的 ftzLabels 不反。

import { useLingui } from '@lingui/react/macro'
import { CheckRow } from './CheckRow'
import { Dropdown } from './Dropdown'
import { capitalize, VERT_ALIGN_TITLE, vertAlignFromTitle } from './kind-config'
import { SettingsRow } from './SettingsRow'
import { useSettings } from './settings-context'
import { useAlignOptions } from './settings-labels'

const FONT_SIZES = ['8', '10', '11', '12', '14', '16', '18', '20', '22', '24']

export function FibLabelRows({ withText }: { withText: boolean }) {
  const { t } = useLingui()
  const { horz, vert } = useAlignOptions()
  const { drawing, patchStyle } = useSettings()
  const style = drawing.style
  const horzOf = (value: string) => value.toLowerCase() as 'left' | 'center' | 'right'
  return (
    <>
      <CheckRow
        checked={style.showPrices !== false}
        onChange={(showPrices) => patchStyle({ showPrices })}
        label={t`价格`}
      />
      <CheckRow
        checked={style.showCoeffs !== false}
        onChange={(showCoeffs) => patchStyle({ showCoeffs })}
        label={t`档位`}
      >
        <Dropdown
          label={t`档位的写法`}
          value={style.fibLevelsAsPercents ? 'Percents' : 'Values'}
          options={[
            ['Values', t`值`],
            ['Percents', t`百分比`],
          ]}
          onChange={(value) => patchStyle({ fibLevelsAsPercents: value === 'Percents' })}
        />
      </CheckRow>
      <SettingsRow label={t`标签`}>
        <Dropdown
          label={t`标签的水平对齐`}
          value={capitalize(style.horzLabelsAlign ?? 'left')}
          options={horz}
          onChange={(value) => patchStyle({ horzLabelsAlign: horzOf(value) })}
        />
        <Dropdown
          label={t`标签的垂直对齐`}
          value={VERT_ALIGN_TITLE[style.vertLabelsAlign ?? 'middle']}
          options={vert}
          onChange={(value) => patchStyle({ vertLabelsAlign: vertAlignFromTitle(value) })}
        />
      </SettingsRow>
      {withText && (
        <CheckRow checked={style.showText !== false} onChange={(showText) => patchStyle({ showText })} label={t`文字`}>
          <Dropdown
            label={t`文字的水平对齐`}
            value={capitalize(style.horzTextAlign ?? 'center')}
            options={horz}
            onChange={(value) => patchStyle({ horzTextAlign: horzOf(value) })}
          />
          <Dropdown
            label={t`文字的垂直对齐`}
            value={VERT_ALIGN_TITLE[style.vertTextAlign ?? 'middle']}
            options={vert}
            onChange={(value) => patchStyle({ vertTextAlign: vertAlignFromTitle(value) })}
          />
        </CheckRow>
      )}
      <SettingsRow label={t`字号`}>
        <Dropdown
          label={t`标签字号`}
          width={80}
          value={String(style.labelFontSize ?? 12)}
          options={FONT_SIZES}
          onChange={(size) => patchStyle({ labelFontSize: Number(size) })}
        />
      </SettingsRow>
    </>
  )
}
