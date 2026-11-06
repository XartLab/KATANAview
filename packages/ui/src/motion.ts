import tokens from './motion.tokens.json'

export const snappy = { type: 'spring' as const, ...tokens.snappy }
export const gentle = { type: 'spring' as const, ...tokens.gentle }
export const splitterTuning = tokens.splitter
