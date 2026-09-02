import Decimal from 'decimal.js'
import { z } from 'zod'

const decimalTextPattern = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/

function toDecimalText(input: string | number): string {
  if (typeof input === 'number') {
    return Number.isFinite(input) ? String(input) : String(input)
  }

  return input.trim()
}

export const decimalInputSchema = z
  .union([
    z
      .string()
      .min(1)
      .transform((value) => value.trim())
      .refine((value) => decimalTextPattern.test(value), {
        message: 'must be a decimal string',
      }),
    z.number().finite(),
  ])
  .transform((value) => new Decimal(toDecimalText(value as string | number)))
  .refine((value) => value.isFinite(), {
    message: 'must be a finite decimal',
  })

export const positiveDecimalSchema = decimalInputSchema.refine((value) => value.gt(0), {
  message: 'must be greater than zero',
})

export function multiplyDecimal(left: Decimal.Value, right: Decimal.Value): Decimal {
  const lhs = new Decimal(left)
  const rhs = new Decimal(right)
  return lhs.mul(rhs)
}

export function decimalToString(value: Decimal.Value): string {
  return new Decimal(value).toString()
}
