import type { PanelSpec } from '../kit/types'
import { MarketReplayBody } from './MarketReplayBody'

// 市场回放：目录里的「市场回放」（ATAS Replay）。没有设置项：起始时刻、速度是这一段回放的，不是面板的（#132）。

export const marketReplaySpec: PanelSpec = {
  kind: 'marketReplay',
  tabs: [],
  fields: [],
  Body: MarketReplayBody,
  status: () => 'ready',
}
