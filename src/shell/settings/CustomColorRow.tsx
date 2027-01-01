// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { ColorButton } from '../../panels/chart/drawings/drawing-settings/ColorButton'
import { TRADE_COLOR_KEYS, type TradeColors } from '../../styles/trade-colors'

/** 自定义配色的色格：设置 › 外观与初始化界面共用。 */
export function CustomColorRow({
  value,
  onValue,
  pair = false,
}: {
  value: TradeColors
  onValue: (next: TradeColors) => void
  /** 只给涨、跌两个色格，买卖跟着涨跌。 */
  pair?: boolean
}) {
  const { t } = useLingui()
  const names = { up: t`涨`, down: t`跌`, buy: t`买`, sell: t`卖` }
  return (
    <div className="kc-custom-colors">
      {TRADE_COLOR_KEYS.filter((key) => !pair || key === 'up' || key === 'down').map((key) => (
        <span key={key}>
          {names[key]}
          <ColorButton
            color={value[key]}
            label={names[key]}
            onColor={(color) => {
              const also = pair ? { [key === 'up' ? 'buy' : 'sell']: color } : {}
              onValue({ ...value, [key]: color, ...also })
            }}
          />
        </span>
      ))}
    </div>
  )
}
