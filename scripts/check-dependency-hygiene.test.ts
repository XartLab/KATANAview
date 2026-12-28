// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { checkDependencyHygiene } from './check-dependency-hygiene.mjs'

describe('check-dependency-hygiene', () => {
  it('detects zero unintended version drift across workspace packages', () => {
    expect(checkDependencyHygiene()).toEqual([])
  })
})
