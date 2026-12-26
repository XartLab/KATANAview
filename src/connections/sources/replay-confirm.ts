// SPDX-License-Identifier: AGPL-3.0-only
import { confirmReplay } from '@katanaview/market/wire/remote'
import { type Link } from '@katanaview/market/wire/link'
import { now } from '../clock'
import { currentReplay, replayTime } from './replay'

/** 告诉服务页面播到了哪一刻：回放撮合只走到这里（决策记录 0032）。播放时定期报，发交易命令以前也报。 */
export function confirmPlayed(link: Link): void {
  const replay = currentReplay()
  // 停着的时候不用报：暂停那一下的 replay.set 已经带了停在哪一刻
  if (!replay?.playing || link.state() !== 'up') return
  confirmReplay(link, replay.session, replayTime(replay, now())).catch(() => {})
}
