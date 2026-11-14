// SPDX-License-Identifier: MIT
import { useState } from 'react'
import {
  ChangeText,
  DecimalField,
  PnlText,
  formatCompact,
  formatPercentChange,
  formatPrice,
  formatQuantity,
} from '../../src/quant'
import { Cell, Row } from './parts'

// 量化层（@katanaview/ui/quant，#1862）的演示。数值都是示例，不是行情。根元素设 data-updown="cn" 时涨跌色互换（红涨绿跌）。

export function ChangeTextDemo() {
  return (
    <>
      <Row name="涨跌幅">
        <Cell name="涨">
          <ChangeText data-testid="quant-up" value={1.234} />
        </Cell>
        <Cell name="跌">
          <ChangeText data-testid="quant-down" value={-0.5} />
        </Cell>
        <Cell name="平">
          <ChangeText data-testid="quant-flat" value={0} />
        </Cell>
      </Row>
      <Row name="带箭头">
        <Cell name="涨">
          <ChangeText data-testid="quant-arrow-up" value={3.2} arrow />
        </Cell>
        <Cell name="跌">
          <ChangeText data-testid="quant-arrow-down" value={-1.1} arrow />
        </Cell>
      </Row>
    </>
  )
}

export function PnlTextDemo() {
  return (
    <Row name="盈亏">
      <Cell name="盈">
        <PnlText data-testid="quant-pnl-up" value="12.5">
          +12.5 USDT
        </PnlText>
      </Cell>
      <Cell name="亏">
        <PnlText data-testid="quant-pnl-down" value="-3">
          {'−3 USDT'}
        </PnlText>
      </Cell>
    </Row>
  )
}

export function QuantFormatDemo() {
  return (
    <>
      <Row name="价格（按 tick）">
        <Cell name="A 股 0.01">
          <span data-testid="quant-price-ashare">{formatPrice(1688, { tick: 0.01 })}</span>
        </Cell>
        <Cell name="期货 0.25">
          <span data-testid="quant-price-future">{formatPrice(4500.25, { tick: 0.25 })}</span>
        </Cell>
        <Cell name="加密 1e-8">
          <span data-testid="quant-price-crypto">{formatPrice(0.00000123, { tick: 1e-8 })}</span>
        </Cell>
      </Row>
      <Row name="涨跌幅与数量">
        <Cell name="formatPercentChange">
          <span>{formatPercentChange(1.234)}</span>
        </Cell>
        <Cell name="formatCompact">
          <span>{formatCompact(1_250_000)}</span>
        </Cell>
        <Cell name="formatQuantity">
          <span>{formatQuantity(1.5, 'base', { abbreviate: false, digits: 2 })}</span>
        </Cell>
      </Row>
    </>
  )
}

const BUTTONS = { decrease: '减一格', increase: '加一格' }

export function DecimalFieldDemo() {
  const [price, setPrice] = useState('67000.3')
  const [qty, setQty] = useState('')
  // 只读与禁用也接真的 onValue：要是件在这两种状态下还会改值，演示页上就看得见。
  const [locked, setLocked] = useState('100.5')
  return (
    <>
      <Row name="价格（tick 0.5）">
        <div className="gal-wide">
          <DecimalField label="价格" value={price} onValue={setPrice} step="0.5" buttons={BUTTONS} />
        </div>
        <output data-testid="decimal-price-out">{price}</output>
      </Row>
      <Row name="数量（空框从 1 起，带单位）">
        <div className="gal-wide">
          <DecimalField
            label="数量"
            value={qty}
            onValue={setQty}
            step="0.001"
            base="1"
            unit="BTC"
            placeholder="1"
            buttons={BUTTONS}
          />
        </div>
        <output data-testid="decimal-qty-out">{qty}</output>
      </Row>
      <Row name="状态">
        <Cell name="只读">
          <DecimalField label="只读价格" value={locked} onValue={setLocked} step="0.5" readOnly buttons={BUTTONS} />
        </Cell>
        <Cell name="禁用">
          <DecimalField label="禁用价格" value={locked} onValue={setLocked} step="0.5" disabled buttons={BUTTONS} />
        </Cell>
        <Cell name="error">
          <DecimalField label="错误价格" value="abc" onValue={() => {}} step="0.5" status="error" />
        </Cell>
        <Cell name="warning">
          <DecimalField label="警告价格" value="100.3" onValue={() => {}} step="0.5" status="warning" />
        </Cell>
      </Row>
      <p className="gal-note">↑ / ↓ 走一格，Shift 十格；打字自由，合不合法由调用方判。0.1 的格子加起来是精确的。</p>
    </>
  )
}
