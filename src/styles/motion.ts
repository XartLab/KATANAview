// SPDX-License-Identifier: AGPL-3.0-only
import tokens from './motion.tokens.json'

export const snappy = { type: 'spring' as const, ...tokens.snappy }
export const gentle = { type: 'spring' as const, ...tokens.gentle }
export const settle = { type: 'spring' as const, ...tokens.settle }
export const splitterTuning = tokens.splitter

export function rubberBand(distance: number): number {
  return (distance * tokens.rubberBand.response) / (1 + distance / tokens.rubberBand.rangePx)
}
