// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { checkDependencyHygiene, findPlaywrightPinDrift } from './check-dependency-hygiene.mjs'

describe('check-dependency-hygiene', () => {
  it('detects zero unintended version drift across workspace packages', () => {
    expect(checkDependencyHygiene()).toEqual([])
  })

  it('reports every workflow line whose Playwright version differs from the npm package', () => {
    const text = [
      'image: mcr.microsoft.com/playwright:v1.56.1-noble',
      'image: mcr.microsoft.com/playwright:v1.66.1-noble',
      'run: npx --yes playwright@1.56.1 --version',
    ].join('\n')
    const errors = findPlaywrightPinDrift('1.66.1', [{ file: 'ci.yml', text }])
    expect(errors).toHaveLength(2)
    expect(errors[0]).toContain('ci.yml:1')
    expect(errors[1]).toContain('ci.yml:3')
  })
})
