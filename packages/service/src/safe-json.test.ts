// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { z } from 'zod'
import {
  parseJsonUnknown,
  parseJsonWith,
  tryParseJsonRecord,
  tryParseJsonUnknown,
} from './safe-json.ts'

describe('safe-json boundary decoder', () => {
  it('parses valid JSON as unknown and throws SyntaxError on malformed text', () => {
    expect(parseJsonUnknown('{"ok":true,"n":3}')).toEqual({ ok: true, n: 3 })
    expect(() => parseJsonUnknown('{bad')).toThrow(SyntaxError)
  })

  it('returns discriminated JsonParseResult from tryParseJsonUnknown', () => {
    const ok = tryParseJsonUnknown('[1,2]')
    expect(ok).toEqual({ ok: true, data: [1, 2] })
    const bad = tryParseJsonUnknown('not-json')
    expect(bad.ok).toBe(false)
    if (!bad.ok) expect(bad.reason).toBe('syntax')
  })

  it('accepts only plain object records in tryParseJsonRecord', () => {
    expect(tryParseJsonRecord('{"pid":123,"host":"local"}')).toEqual({ pid: 123, host: 'local' })
    expect(tryParseJsonRecord('[1,2,3]')).toBeNull()
    expect(tryParseJsonRecord('null')).toBeNull()
    expect(tryParseJsonRecord('"str"')).toBeNull()
    expect(tryParseJsonRecord('{broken')).toBeNull()
  })

  it('validates payloads through Zod in parseJsonWith', () => {
    const schema = z.object({ version: z.number().int(), name: z.string() })
    expect(parseJsonWith('{"version":2,"name":"katana"}', schema)).toEqual({ version: 2, name: 'katana' })
    expect(() => parseJsonWith('{"version":"two","name":"katana"}', schema)).toThrow()
    expect(() => parseJsonWith('{broken', schema)).toThrow(SyntaxError)
  })
})
