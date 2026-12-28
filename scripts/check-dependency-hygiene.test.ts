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

  it.each([
    ['npx @playwright/test@1.56.1 --version', 1],
    ['npx playwright@1.66.1-beta.1 --version', 1],
    ['image: mirror.example.com/playwright:v1.56.1-noble', 1],
    ["out=$(npx playwright --version)\necho x\necho $out | grep 'Version 1.56.1'", 1],
    ["tsc --version | grep -F 'Version 5.9.3'", 0],
    ['npx eslint-plugin-playwright@2.1.0', 0],
    ['image: mcr.microsoft.com/playwright:v1.66.1-noble', 0],
    ["- run: npx playwright --version\n- run: tsc --version | grep -F 'Version 5.9.3'", 0],
    ['# image: mcr.microsoft.com/playwright:v1.56.1-noble', 0],
    ['npx playwright@v1.56.1 --version', 1],
    ["npx playwright --version | grep -Fx 'Version 1.66.1-beta.1'", 1],
    ["npx playwright  --version | grep -F 'Version 1.56.1'", 1],
  ])('%s → %i', (text, count) => {
    expect(findPlaywrightPinDrift('1.66.1', [{ file: 'ci.yml', text }])).toHaveLength(count)
  })
})
