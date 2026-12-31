// SPDX-License-Identifier: AGPL-3.0-only
// 各线程「现在」的统一读法：Worker 的时间与主线程可能不一样（测试里页面时钟被固定在车道的时间，Playwright 的假时钟管不到 Worker，#979），
// 数据源取数的窗口、回放时钟都以主线程的统一界面时钟（src/time/ui-clock.ts）为准。主线程把「它的现在 − Worker 自己的现在」发给 Worker，
// Worker 里 now() = uiNow() + 差；正式环境两边时钟本来一致，差约等于 0。不碰 React 与 DOM。
import { uiNow } from '../time/ui-clock'

let offset = 0

/** 这个线程里的「现在」（毫秒 epoch），跟主线程一致。主线程里差恒为 0。 */
export const now = (): number => uiNow() + offset

/** 主线程发给 Worker 的消息：主线程此刻的统一界面时钟读数。 */
export type ClockMessage = { type: 'clock'; now: number }

/** 主线程：现在的时钟读数，发给 Worker。 */
export const clockMessage = (): ClockMessage => ({ type: 'clock', now: uiNow() })

/** Worker 收到：差 = 主线程的现在 − 自己的现在（消息在线程间的延迟忽略不计）。 */
export function applyClockMessage(message: ClockMessage): void {
  offset = message.now - uiNow()
}
