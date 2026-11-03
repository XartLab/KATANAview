// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Menu } from '@base-ui/react/menu'
import { inferPrecision, type ChartApi, type CrosshairEvent } from '@katanaview/chart'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { MenuEntries } from '../kit/MenuEntries'
import type { MenuEntry, PanelContext } from '../kit/types'
import { rescaledHint, useRescaled } from './adjust-mode'
import { tradeOrderEntries } from './trade-menu'
import { priceText } from './trade-overlay'
import { useTradeScope } from './use-trade-scope'

// 图上的「+」（#253、#837，照 TradingView 价格轴的 Plus button）：鼠标在主图上时，价格轴边上、鼠标那一价的高度出现一个「+」，
// 点开菜单在这个价加告警；这张图正在回放交易时还能在这个价挂限价单、止损单（TradingView 也是接了交易才有下单项）。
// 设置「价格轴 › 加号按钮」关掉就不出现。菜单打开（或鼠标挪到「+」上）时位置与价格定住，不跟着十字线走。
// 「+」的具体外观（位置、大小）TradingView 的实物没法逐像素核对：待核对。

type Spot = { y: number; price: number; left: number }
const SIZE = 18
/** 指针离开图（走向「+」时也算离开）后过这么久才收起「+」：够指针走到它上面，走上去后收起就取消。 */
const LEAVE_MS = 250

/** 主价格轴（在右边时）从哪个 x 开始：「+」贴在它左边；轴在左边或没有轴时贴着图的右边缘。 */
function axisLeft(api: ChartApi, y: number): number {
  const width = api.element.clientWidth
  let low = 0
  let high = width
  if (api.regionAt(width - 1, y).kind !== 'price') return width
  while (high - low > 1) {
    const mid = (low + high) >> 1
    if (api.regionAt(mid, y).kind === 'price') high = mid
    else low = mid
  }
  return high
}

export function TradePlus({ api, ctx }: { api: ChartApi | null; ctx: PanelContext }) {
  const { t } = useLingui()
  const { host, scope } = useTradeScope(ctx)
  // 后复权时「+」那一价不是成交价：菜单照出，项都灰着写原因
  const rescaled = useRescaled(ctx)
  const [spot, setSpot] = useState<Spot | null>(null)
  const [open, setOpen] = useState(false)
  const [over, setOver] = useState(false)
  const hide = useRef<ReturnType<typeof setTimeout> | null>(null)
  // 收起的计时器醒来时要看最新的开合与悬停：模态菜单一打开，外面的元素立刻不再收指针，「+」会马上收到 pointerleave，
  // 那时 React 的 open 还没重渲染，读状态会读到旧的（#253 做浏览器测试时踩到：菜单打开 250ms 后「+」连菜单一起没了）。
  const live = useRef({ open: false, over: false })
  const cancelHide = () => {
    if (hide.current !== null) clearTimeout(hide.current)
    hide.current = null
  }
  const hideSoon = useEffectEvent(() => {
    cancelHide()
    hide.current = setTimeout(() => {
      hide.current = null
      if (!live.current.open && !live.current.over) setSpot(null)
    }, LEAVE_MS)
  })
  const track = useEffectEvent((chart: ChartApi, event: CrosshairEvent) => {
    if (open || over) return
    if (event.external || event.pane !== 'main' || event.price === null || event.y === null) return hideSoon()
    cancelHide()
    const precision = chart.options().precision ?? inferPrecision(chart.mainSeries().bars())
    const price = Number(event.price.toFixed(precision))
    if (!(price > 0)) return hideSoon()
    setSpot({ y: event.y, price, left: axisLeft(chart, event.y) - SIZE - 4 })
  })
  useEffect(() => {
    if (!api) return
    return api.subscribeCrosshair((event) => track(api, event))
  }, [api])
  useEffect(() => cancelHide, [])
  const symbol = ctx.instance.symbol
  if (!spot || symbol === null || ctx.settings.plusButton === false) return null
  const entries: MenuEntry[] = [
    ...(scope
      ? [
          ...tradeOrderEntries(host, ctx, spot.price, api?.mainSeries().bars().at(-1)?.close ?? null, rescaled),
          { type: 'separator' } as const,
        ]
      : []),
    {
      type: 'item',
      label: t`在 ${priceText(spot.price)} 添加提醒…`,
      hint: rescaled ? rescaledHint() : undefined,
      disabled: rescaled,
      onSelect: () => ctx.openDialog({ type: 'alert', symbol, price: spot.price }),
    },
  ]
  return (
    <Menu.Root
      open={open}
      onOpenChange={(next) => {
        live.current.open = next
        setOpen(next)
        if (next) return
        // 菜单关了「+」跟着收起：它没了就收不到 pointerleave，悬停的记号在这里清掉，不然十字线再也挪不动它（#460 测试里踩到）
        live.current.over = false
        setOver(false)
        setSpot(null)
      }}
    >
      <Menu.Trigger
        className="kc-trade-plus"
        aria-label={scope ? t`在 ${priceText(spot.price)} 下单` : t`在 ${priceText(spot.price)} 加提醒`}
        style={{ top: spot.y - SIZE / 2, left: spot.left }}
        onPointerEnter={() => {
          cancelHide()
          live.current.over = true
          setOver(true)
        }}
        onPointerLeave={() => {
          live.current.over = false
          setOver(false)
          if (!live.current.open) hideSoon()
        }}
      >
        +
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner className="kc-menu-positioner" side="left" align="center" sideOffset={4}>
          <Menu.Popup className="k-pop">
            <MenuEntries entries={entries} />
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}
