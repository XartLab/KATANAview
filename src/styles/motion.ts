import tokens from './motion.tokens.json'

export const snappy = { type: 'spring' as const, ...tokens.snappy }
export const gentle = { type: 'spring' as const, ...tokens.gentle }
export const settle = { type: 'spring' as const, ...tokens.settle }
export const splitterTuning = tokens.splitter

export function rubberBand(distance: number): number {
  return distance * tokens.rubberBand.response / (1 + distance / tokens.rubberBand.rangePx)
}

export function springFor(reducedMotion: boolean, preset: typeof snappy | typeof gentle | typeof settle) {
  return reducedMotion ? { duration: 0 } : preset
}
