// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { firstScreenAssets, mb } from './check-first-screen.mjs'

describe('首屏体积检查', () => {
  const html = `<script type="module" crossorigin src="./assets/index-A.js"></script>
<link rel="modulepreload" crossorigin href="./assets/react-B.js">
<link rel="modulepreload" crossorigin href="./assets/react-B.js">
<link rel="stylesheet" crossorigin href="./assets/index-C.css">
<link rel="icon" href="./favicon.svg"><a href="./assets/readme.txt">`

  it('只数 index.html 里引的 js 与 css，去重', () => {
    expect(firstScreenAssets(html)).toEqual(['assets/index-A.js', 'assets/index-C.css', 'assets/react-B.js'])
  })

  it('MB 取两位小数', () => {
    expect(mb(1_860_000)).toBe('1.86')
  })
})
