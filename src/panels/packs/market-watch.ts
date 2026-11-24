// SPDX-License-Identifier: AGPL-3.0-only
import { screenerSpec } from '../screener/spec'
import { symbolDetailsSpec } from '../symbol-details/spec'
import { tickerTapeSpec } from '../ticker-tape/spec'
import { watchlistSpec } from '../watchlist/spec'
import { panelPack } from './define'

export const marketWatch = panelPack('market-watch', [watchlistSpec, symbolDetailsSpec, tickerTapeSpec, screenerSpec])
