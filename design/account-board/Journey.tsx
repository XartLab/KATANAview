// SPDX-License-Identifier: AGPL-3.0-only
import { useId, useRef, useState, type ReactNode } from 'react'
import { useSelector } from '@tanstack/react-store'
import { AnimatePresence, LayoutGroup, motion } from 'motion/react'
import { Button, ToggleGroup, ToggleGroupItem } from '@katana-ui/react'
import { gentle } from '@katana-ui/react/motion'
import { BookOpen, ChartCandlestick, List, PanelLeftClose, PanelLeftOpen, Rows3 } from 'lucide-react'
import { BTC_PERP } from '@katanaview/ledger/testing'
import { PaperQuantityContext } from '../../src/panels/kit/order/last-qty'
import { JourneyPicker, JourneyPrices, JourneyWatch } from './JourneyWatch'
import { JourneyReview, LastExit, useJourneyRows } from './JourneyReview'
import type { JourneySession } from './journey-session'
import './journey.css'

type Props = {
  session: JourneySession
  renderPane: (pane: string, pick: () => void) => ReactNode
}

// design-pipeline · choreograph / interruption：图表与撮合常驻，整幕只移动一层。
// 返回途中再次切换时，Motion 从当前帧反向；不可见页立即退出键盘与指针交互。
function Scene({ active, side, children }: { active: boolean; side: -1 | 1; children: ReactNode }) {
  return (
    <motion.div
      className="journey-scene"
      inert={!active}
      initial={false}
      transition={gentle}
      animate={{ opacity: active ? 1 : 0, x: active ? '0%' : side === 1 ? '8%' : '-8%' }}
    >
      {children}
    </motion.div>
  )
}

export function Journey({ session, renderPane }: Props) {
  const { book, controller, panes } = session
  const group = useId()
  const [review, setReview] = useState<{ trip?: string } | null>(null)
  const [picker, setPicker] = useState(false)
  const [depth, setDepth] = useState(false)
  const [narrow, setNarrow] = useState(false)
  const [notice, setNotice] = useState('')
  const symbol = useSelector(
    controller.store,
    (state) =>
      state.workspace.workspaces[0].layout.panes.find((p) => p.id === panes.chart)?.widgets[0]?.symbol ?? BTC_PERP.ref,
  )
  const rows = useJourneyRows(book)
  const bar = useRef<HTMLDivElement>(null)
  const selectSymbol = (ref: string) => {
    const result = session.select(ref)
    setNotice(result.ok ? '' : result.message)
  }
  const pick = () => setPicker(true)
  const goBack = () => {
    setReview(null)
    bar.current?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true })
  }
  const toggle = narrow ? '展开自选与盘口' : '收起自选与盘口'
  return (
    <LayoutGroup id={group}>
      <JourneyPrices book={book}>
        <div
          className="journey"
          onKeyDown={(event) => {
            if (event.key === 'Escape' && review && !event.defaultPrevented && !picker) goBack()
          }}
        >
          <header className="journey-header">
            <strong className="journey-brand">KATANA</strong>
            <div ref={bar}>
              <ToggleGroup
                size="sm"
                aria-label="交易场景"
                value={review ? 'review' : 'trading'}
                onValueChange={(value) => setReview(value === 'review' ? {} : null)}
              >
                <ToggleGroupItem value="trading">
                  <ChartCandlestick size={15} />
                  交易台
                </ToggleGroupItem>
                <ToggleGroupItem value="review">
                  <BookOpen size={15} />
                  交易复盘{rows.length > 0 && <span className="journey-count">{rows.length}</span>}
                </ToggleGroupItem>
              </ToggleGroup>
            </div>
            {notice && <span role="alert">{notice}</span>}
            {!review && rows[0] && <LastExit row={rows[0]} onOpen={(trip) => setReview({ trip })} />}
            <span className="journey-account">
              {book.accounts[0].name}
              <span>本机模拟</span>
            </span>
          </header>
          <div className="journey-stage">
            <Scene active={!review} side={-1}>
              <div className="journey-grid" data-narrow={narrow}>
                <aside className="journey-sidebar">
                  <div className="journey-side-tabs">
                    <Button
                      variant="icon"
                      size="icon"
                      title={toggle}
                      aria-label={toggle}
                      onClick={() => setNarrow(!narrow)}
                    >
                      {narrow ? <PanelLeftOpen /> : <PanelLeftClose />}
                    </Button>
                    <ToggleGroup
                      size="sm"
                      aria-label="市场视图"
                      value={depth ? 'depth' : 'watch'}
                      onValueChange={(value) => {
                        setDepth(value === 'depth')
                        setNarrow(false)
                      }}
                    >
                      <ToggleGroupItem value="watch" aria-label="自选">
                        <List size={15} />
                        <span>自选</span>
                      </ToggleGroupItem>
                      <ToggleGroupItem value="depth" aria-label="盘口">
                        <Rows3 size={15} />
                        <span>盘口</span>
                      </ToggleGroupItem>
                    </ToggleGroup>
                  </div>
                  <div className="journey-side-body" inert={narrow}>
                    <Scene active={!depth} side={-1}>
                      <JourneyWatch symbol={symbol} onSelect={selectSymbol} />
                    </Scene>
                    <Scene active={depth} side={1}>
                      <div className="journey-pane">{renderPane(panes.orderBook, pick)}</div>
                    </Scene>
                  </div>
                </aside>
                <div className="journey-pane journey-chart">{renderPane(panes.chart, pick)}</div>
                <div className="journey-pane journey-ledger">{renderPane(panes.accounts, pick)}</div>
                <div className="journey-pane journey-ticket" data-market-desk="desk-orderTicket">
                  <PaperQuantityContext value={session.quantity}>
                    {renderPane(panes.orderTicket, pick)}
                  </PaperQuantityContext>
                </div>
              </div>
            </Scene>
            <div inert={!review}>
              <AnimatePresence initial={false}>
                {review && (
                  <motion.div
                    className="journey-scene"
                    initial={{ opacity: 0, x: '8%' }}
                    animate={{ opacity: 1, x: '0%' }}
                    exit={{ opacity: 0, x: '8%' }}
                    transition={gentle}
                  >
                    <JourneyReview book={book} rows={rows} trip={review.trip} onReturn={goBack} />
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
          {picker && <JourneyPicker symbol={symbol} onSelect={selectSymbol} onClose={() => setPicker(false)} />}
        </div>
      </JourneyPrices>
    </LayoutGroup>
  )
}
