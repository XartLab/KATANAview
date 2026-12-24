// SPDX-License-Identifier: AGPL-3.0-only
import { cnGalaxySpec } from '../cn-galaxy/spec'
import { multiMinuteSpec } from '../multi-minute/spec'
import { newsSpec } from '../news/spec'
import { screenerSpec } from '../screener/spec'
import { symbolDetailsSpec } from '../symbol-details/spec'
import { tickerTapeSpec } from '../ticker-tape/spec'
import { watchlistSpec } from '../watchlist/spec'
import { panelPack } from './define'

export const marketWatch = panelPack('market-watch', [
  watchlistSpec,
  symbolDetailsSpec,
  tickerTapeSpec,
  multiMinuteSpec,
  screenerSpec,
  newsSpec,
  cnGalaxySpec,
])
