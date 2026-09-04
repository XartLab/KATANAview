import { describe, expect, it } from 'vitest'
import Decimal from 'decimal.js'
import { decimalInputSchema, positiveDecimalSchema, multiplyDecimal, decimalToString } from './precision'

describe('precision boundaries', () => {
  it('multiplies decimal inputs without binary floating point drift', () => {
    const result = multiplyDecimal('0.1', '0.2')
    expect(result.toString()).toBe('0.02')
  })

  it('accepts numeric JSON input while converting through its decimal text form', () => {
    const result = decimalInputSchema.parse(1.25)
    expect(result).toBeInstanceOf(Decimal)
    expect(decimalToString(result)).toBe('1.25')
  })

  it('rejects non-finite and malformed decimal input', () => {
    expect(() => decimalInputSchema.parse(Number.NaN)).toThrow()
    expect(() => decimalInputSchema.parse('1.2.3')).toThrow()
    expect(() => decimalInputSchema.parse('')).toThrow()
  })

  it('requires positive values for quantities and prices', () => {
    expect(positiveDecimalSchema.parse('0.0001').toString()).toBe('0.0001')
    expect(() => positiveDecimalSchema.parse('0')).toThrow()
    expect(() => positiveDecimalSchema.parse('-1')).toThrow()
  })
})
