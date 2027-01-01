// SPDX-License-Identifier: AGPL-3.0-only
import type { PositionRow } from '@katanaview/ledger'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { scheduleInterval } from '../../time/ui-clock'
import { Button } from '../../ui/Button'
import { pickTradeAccount, tradableAccounts } from '../../panels/kit/order/trade-accounts'
import { readAccounts } from '../../panels/ledger-tables/ledger-view'
import type { ConsoleController } from '../../workspace/store'
import { at, guideLine, lastCandle } from './guide-line'
import './onboarding.css'

// 进工作台以后带一笔模拟单（顺序照 ATAS 快速上手：先认工作区，再在模拟账户上交易，最后才接自己的账户）。
// 单由人自己按，这里只指路；不挡任何操作，关掉就没了。

const BUY = ':is([data-slot="ticket-submit"][data-side="buy"], .kc-ot-submit.is-buy)'
const POSITION = '.kc-lt-body .kc-dt-row'
const TAB = '[role="tab"]'
const STAY_MS = 6000
const NEAR = 14

const find = (selector: string) => () => document.querySelector<HTMLElement>(`.kc-app ${selector}`)
const chart = () => document.querySelector<HTMLCanvasElement>('.kc-app .kv-chart canvas')
/** 有仓位那一行就指那一行；表没露出来时指「仓位」页签。 */
const held = (label: string) => () =>
  find(POSITION)() ??
  [...document.querySelectorAll<HTMLElement>(`.kc-app ${TAB}`)].find((tab) => tab.textContent?.startsWith(label)) ??
  null

/** 下单面板里还没选上的「市价」。限价停在打开那一刻的价上，行情一走第一单就挂着不成交。 */
const marketOff = (label: string) => () => {
  const tab = document
    .querySelector(`.kc-app [data-label="${label}"]`)
    ?.closest<HTMLElement>('button, [role="tab"], label')
  if (!tab || !document.querySelector(`.kc-app ${BUY}`)) return null
  const on = ['aria-selected', 'aria-checked', 'aria-pressed'].some((name) => tab.getAttribute(name) === 'true')
  return on || tab.dataset.state === 'active' ? null : tab
}

type Beat = 'type' | 'buy' | 'held'

/** 提示贴在目标旁边：左边放得下就放左边，否则放上面。 */
export function beside(target: DOMRect, width: number, height: number): { left: number; top: number } {
  const left = target.left - width - NEAR
  if (left >= NEAR) return { left, top: Math.max(NEAR, target.top + target.height / 2 - height / 2) }
  return { left: Math.max(NEAR, target.left), top: Math.max(NEAR, target.top - height - NEAR) }
}

/** 下单面板现在用的就是这个模拟账户。换到别的（尤其是实盘）就收起，绝不指着那边的买入按钮。 */
export const onPaperDesk = (controller: ConsoleController, account: string) => {
  const choices = tradableAccounts(controller, readAccounts(controller.ledger))
  const used = pickTradeAccount(choices, controller.store.state.prefs.tradeAccount)
  return used?.id === account && used.source === 'paper'
}

export function FirstTrade(props: { controller: ConsoleController; account: string; onClose: () => void }) {
  const { controller, account } = props
  useSelector(controller.store, (state) => state.prefs.tradeAccount)
  useSelector(controller.ledger.store, (state) => state.version)
  // 连接断开不一定动台账，隔一会儿再认一次。
  const [, look] = useState(0)
  useEffect(() => scheduleInterval(() => look((n) => n + 1), 150), [])
  return onPaperDesk(controller, account) ? <Guide {...props} /> : null
}

function Guide({
  controller,
  account,
  onClose,
}: {
  controller: ConsoleController
  account: string
  onClose: () => void
}) {
  const { t } = useLingui()
  const { ledger } = controller
  const note = useRef<HTMLDivElement>(null)
  useSelector(ledger.store, (state) => state.version)
  const filled = (ledger.query({ kind: 'positions' }) as PositionRow[]).some(
    (row) => row.accountId === account && Number(row.qty) !== 0,
  )
  const positions = t`仓位`
  const market = t`市价`
  const [limit, setLimit] = useState(false)
  const beat: Beat = filled ? 'held' : limit ? 'type' : 'buy'
  const [placed, setPlaced] = useState(false)
  const close = useEffectEvent(onClose)

  useEffect(() => scheduleInterval(() => setLimit(marketOff(market)() !== null), 150), [market])

  useEffect(() => {
    const target = beat === 'held' ? held(positions) : beat === 'type' ? marketOff(market) : find(BUY)
    const from = beat === 'held' ? at(find(BUY)) : () => lastCandle(chart)
    let line: ReturnType<typeof guideLine> | null = null
    let start: ReturnType<typeof from> = null
    const place = () => {
      const element = target()
      const box = element?.getBoundingClientRect()
      const card = note.current
      if (!element || !box?.width || !card) return
      if (!line) {
        element.scrollIntoView({ block: 'nearest' })
        start = from()
        line = guideLine(document.body, () => start, at(target, beat === 'type' ? 0.5 : beat === 'held' ? 0.3 : 0.12))
        setPlaced(true)
      }
      const { left, top } = beside(element.getBoundingClientRect(), card.offsetWidth, card.offsetHeight)
      card.style.translate = `${left}px ${top}px`
    }
    // 下单面板刚画出来时先看清选的是限价还是市价，别让线先指错一下。
    const stop = scheduleInterval(place, 200)
    const timer = beat === 'held' ? setTimeout(() => (line?.land(), close()), STAY_MS) : undefined
    return () => {
      stop()
      clearTimeout(timer)
      // 这一步办成了：线收进刚按的地方，下一根从新的地方牵出来。
      line?.land()
    }
  }, [beat, positions, market])

  const text = {
    type: t`选市价，马上成交`,
    buy: t`按这里，下第一笔模拟单`,
    held: t`成交了，仓位和盈亏在这里`,
  }[beat]

  return createPortal(
    <div ref={note} className="kc-first-trade" role="status" data-placed={placed || undefined}>
      <span key={beat}>{text}</span>
      <Button variant="ghost" size="sm" onClick={onClose}>
        {filled ? t`知道了` : t`以后再说`}
      </Button>
    </div>,
    document.body,
  )
}
