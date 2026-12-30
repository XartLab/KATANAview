// SPDX-License-Identifier: AGPL-3.0-only
// @katanaview/execution/venues：场所接口的类型，只给服务里装配场所的代码用（决策记录 0029 第 1 节）。
// 只有类型：场所的实现（回放场所）在 Gateway 里建，包外没有任何办法拿到一个能下单的场所对象；
// 服务要接的别的场所（以后 OKX，#407）和测试里的间谍，经 GatewayDeps.decorateVenue 或以后的装配口交给 Gateway，由 Gateway 调用。
export type {
  AccountVenueConfig,
  AshareContext,
  PaperFeed,
  PaperRules,
  RawBar,
  RawPrint,
  ReplayFeedState,
  ReplayFidelity,
  ReplayPort,
  Tif,
  Venue,
  VenueFactory,
  VenueLookup,
  VenueFill,
  VenueOrderChange,
  VenueOrderIn,
  VenueQuote,
  VenueResult,
  VenueRestoreIn,
  VenueUpdate,
} from './types.ts'
