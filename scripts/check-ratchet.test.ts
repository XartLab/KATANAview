// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from 'vite-plus/test'
import packageJson from '../package.json'
import { countRawControls, findTwins } from './check-ratchet.mjs'

test('手写的原生控件按标签数，注释里提到的和组件不算', () => {
  expect(countRawControls('<button type="button">\n<input\n  value="" />\n<table>')).toBe(3)
  expect(countRawControls('// <button >\n/** 不用 <table> */\n<Button />\n<inputs />')).toBe(0)
})

test('跟组件库同名的组件能认出来', () => {
  const library = new Set(['MiniKline'])
  expect(findTwins('export function MiniKline(props) {}\nfunction Other() {}', library)).toEqual(['MiniKline'])
})

test('检查接在 lint:structure 里，不会又写了没人跑', () => {
  expect(packageJson.scripts['lint:structure']).toContain('node scripts/check-ratchet.mjs')
})
