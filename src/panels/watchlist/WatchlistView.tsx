// SPDX-License-Identifier: AGPL-3.0-only
import type { PanelContext } from '../kit/types'
import { HotListBody } from './HotListBody'
import { parseHot } from './hot-lists'
import { WatchlistBody } from './WatchlistBody'

// 自选面板的主体：选了热门榜（设置 hot）显示只读的榜单，否则是自选列表。

export function WatchlistView({ ctx }: { ctx: PanelContext }) {
  const selection = parseHot(ctx.settings.hot, ctx.settings.hotVenues)
  return selection ? <HotListBody ctx={ctx} selection={selection} /> : <WatchlistBody ctx={ctx} />
}
