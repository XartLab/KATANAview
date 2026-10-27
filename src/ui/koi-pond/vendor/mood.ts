// SPDX-License-Identifier: LicenseRef-KoiPond-Attribution
// 上游路径：src/app/components/koi-pond/koi-pond.tsx（PondMood 与 setMood 里的状态事件），取自 2233admin/portfolio@3d8c838（基底是 Dao-Ho/Design-Portfolio）；本地改动见 README.md。
import type { World } from './world'

/** Connection state the pond acts out; see `PondEngine.setMood`. */
export type PondMood = 'checking' | 'connected' | 'disconnected' | 'unregistered' | 'absent'

/** The heartbeat of `checking`: one faint ring from the anchor, this often. */
export const HEARTBEAT_STRENGTH = 0.15
export const HEARTBEAT_EVERY_MS = 1600

/**
 * The one-off event of entering a mood, at (x, y) in canvas space. `connected` rings once and draws the koi in to
 * circle for four seconds; `disconnected` sinks the koi and draws them slowly in near it, leaving the pond uneasy (deep, slow, deaf to the
 * cursor) until the next mood clears it. `checking` is the heartbeat the engine's timer keeps beating; `unregistered`
 * and `absent` are plain swimming, not faults.
 */
export function enterMood(world: World, mood: PondMood, x: number, y: number) {
  if (mood === 'checking') world.pulse(x, y, HEARTBEAT_STRENGTH)
  else if (mood === 'connected') {
    world.pulse(x, y, 0.8)
    world.gather(x, y, 4)
  } else if (mood === 'disconnected') {
    world.settle(x, y)
    world.setUnease(1)
  }
}
