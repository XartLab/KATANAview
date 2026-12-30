// SPDX-License-Identifier: AGPL-3.0-only
import '../../i18n/test-locale'
import { expect, it } from 'vite-plus/test'
import { setAccountNames } from '../../connections/connect/account-names'
import { externalOrderText } from './external-order-text'

it('外部下单告警写明账户：有连接名写连接名，没有写账户号', () => {
  setAccountNames(new Map([['okx:1:demo', '主账户']]))
  expect(externalOrderText({ account: 'okx:1:demo', message: '发现挂单' })).toBe('账户「主账户」：发现挂单')
  expect(externalOrderText({ account: 'okx:2:live', message: '发现挂单' })).toBe('账户「okx:2:live」：发现挂单')
  expect(externalOrderText({ message: '发现挂单' })).toBe('发现挂单')
  setAccountNames(new Map())
})
