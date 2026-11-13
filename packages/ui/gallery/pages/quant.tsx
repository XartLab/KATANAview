// SPDX-License-Identifier: AGPL-3.0-only
import {
  AUTO_SIZE,
  ChangeText,
  PnlText,
  compactParts,
  formatCompact,
  formatCount,
  formatPercentChange,
  formatPrice,
  formatQuantity,
} from '../../src/quant'
import { Cell, Row } from './parts'

// 量化层（@katanaview/ui/quant）的演示：涨跌色跟根上的 data-updown，方向不只靠颜色。数值都是演示用的示例，不是行情。

export function ChangeTextDemo() {
  return (
    <>
      <Row name="涨 · 跌 · 平">
        <ChangeText data-testid="quant-up" value={1.234} />
        <ChangeText data-testid="quant-down" value={-0.5} />
        <ChangeText data-testid="quant-flat" value={0} />
      </Row>
      <Row name="带箭头">
        <ChangeText data-testid="quant-arrow-up" value={3.2} arrow />
        <ChangeText data-testid="quant-arrow-down" value={-1.1} arrow />
      </Row>
      <p className="gal-note">
        根元素设 data-updown=&quot;cn&quot; 时涨跌色互换（红涨绿跌）；文字自带符号，可选再加箭头。
      </p>
    </>
  )
}

export function PnlTextDemo() {
  return (
    <>
      <Row name="盈 · 亏 · 零">
        <PnlText data-testid="quant-pnl-up" value="12.5">
          +12.5 USDT
        </PnlText>
        <PnlText data-testid="quant-pnl-down" value="-3">
          {'−3 USDT'}
        </PnlText>
        <PnlText data-testid="quant-pnl-flat" value="0">
          0 USDT
        </PnlText>
      </Row>
      <Row name="带箭头">
        <PnlText value="8" arrow>
          +8.00
        </PnlText>
        <PnlText value="-8" arrow>
          {'−8.00'}
        </PnlText>
      </Row>
    </>
  )
}

export function FormatDemo() {
  return (
    <>
      <Row name="价格">
        <Cell name="A 股 tick 0.01">
          <span data-testid="quant-price-ashare">{formatPrice(1688, { tick: 0.01 })}</span>
        </Cell>
        <Cell name="期货 tick 0.25">
          <span data-testid="quant-price-future">{formatPrice(4500.25, { tick: 0.25 })}</span>
        </Cell>
        <Cell name="加密 tick 1e-8">
          <span data-testid="quant-price-crypto">{formatPrice(0.00000123, { tick: 1e-8 })}</span>
        </Cell>
      </Row>
      <Row name="数量">
        <Cell name="币量缩写">
          <span data-testid="quant-qty-base">{formatQuantity(1_234_567, 'base', AUTO_SIZE)}</span>
        </Cell>
        <Cell name="美元缩写">
          <span data-testid="quant-qty-usd">{formatQuantity(865_100_000, 'usd', AUTO_SIZE)}</span>
        </Cell>
        <Cell name="个数">
          <span>{formatCount(12_345, true)}</span>
        </Cell>
      </Row>
      <Row name="统计大字">
        <Cell name="compactParts">
          <span>{`${compactParts(13_200_000_000).number}${compactParts(13_200_000_000).suffix}`}</span>
        </Cell>
        <Cell name="formatCompact">
          <span>{formatCompact(865_100_000)}</span>
        </Cell>
        <Cell name="涨跌幅">
          <span>{formatPercentChange(1.234)}</span>
        </Cell>
      </Row>
    </>
  )
}
