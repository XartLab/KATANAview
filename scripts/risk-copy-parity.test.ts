// SPDX-License-Identifier: AGPL-3.0-only
import {
  checkLimit as serviceCheck,
  LIMIT_INFO as serviceInfo,
  previewChange as servicePreview,
} from '@katanaview/execution'
import { isMessage, messageText } from '@katanaview/ledger'
import { describe, expect, it } from 'vite-plus/test'
import { checkLimit, LIMIT_INFO, LIMIT_KINDS, previewChange } from '../src/execution/risk'

// 界面里限额种类的文案、填值校验、改动预览是执行包（服务里的风控）那一份的拷贝（界面不能引入执行包，决策记录 0029）。
// 拷贝只要对同一批输入给出同样的结果，对话框的提示就和服务的判断一致；这里逐项比，谁改了一边不改另一边就红。

const base = { accountId: 'a1', lossThreshold: null }
const limits = (kind: (typeof LIMIT_KINDS)[number]) => {
  const info = LIMIT_INFO[kind]
  return info.actions.map((action) => ({
    kind,
    accountId: 'a1',
    value: info.unit === 'percent' ? '40' : '100',
    action,
    lossThreshold: kind === 'consecutiveLosses' ? '5' : null,
  }))
}

describe('界面的限额文案与校验和执行包一致', () => {
  it('每种限额的名字、单位、类型、可选动作、口径一字不差', () => {
    for (const kind of LIMIT_KINDS)
      expect(LIMIT_INFO[kind]).toEqual({
        ...serviceInfo[kind],
        name: messageText(serviceInfo[kind].name),
        basis: messageText(serviceInfo[kind].basis),
      })
    expect([...LIMIT_KINDS]).toEqual(Object.keys(serviceInfo))
  })

  it('checkLimit：合法、不合法的输入，通过与否、规范化后的值、错误说明都一样', () => {
    const inputs: unknown[] = [
      null,
      'x',
      {},
      { ...base, kind: 'nope', value: '1', action: 'lock' },
      { ...base, kind: 'dailyLoss', value: '0', action: 'lock' },
      { ...base, kind: 'dailyLoss', value: '-5', action: 'lock' },
      { ...base, kind: 'dailyLoss', value: 'abc', action: 'lock' },
      { ...base, kind: 'dailyLoss', value: '500.50', action: 'lock' },
      { ...base, kind: 'maxTrades', value: '3.5', action: 'reduceOnly' },
      { ...base, kind: 'maxTrades', value: '3', action: 'lock' },
      { ...base, kind: 'maxTrades', value: '3', action: 'notify' },
      { ...base, kind: 'topConcentration', value: '0', action: 'notify' },
      { ...base, kind: 'topConcentration', value: '101', action: 'notify' },
      { ...base, kind: 'topConcentration', value: '60', action: 'reduceOnly' },
      { ...base, accountId: '', kind: 'dailyLoss', value: '1', action: 'lock' },
      { ...base, kind: 'consecutiveLosses', value: '3', action: 'lock', lossThreshold: '-1' },
      { ...base, kind: 'consecutiveLosses', value: '3', action: 'lock', lossThreshold: '12.5' },
      { ...base, kind: 'consecutiveLosses', value: '3', action: 'lock', lossThreshold: undefined },
      { ...base, kind: 'dailyLoss', value: '3', action: 'lock', lossThreshold: '2' },
    ]
    for (const input of inputs) {
      const service = serviceCheck(input)
      expect(checkLimit(input)).toEqual(isMessage(service) ? messageText(service) : service)
    }
  })

  it('previewChange：新增、收紧、放宽、删除、没变，每种两边判得一样', () => {
    for (const kind of LIMIT_KINDS) {
      const all = limits(kind)
      const stronger = all.at(-1)!
      const weaker = all[0]
      const cases = [
        null,
        stronger,
        weaker,
        { ...stronger, value: '50', lossThreshold: stronger.lossThreshold },
        { ...stronger, value: '300', lossThreshold: stronger.lossThreshold },
        kind === 'consecutiveLosses' ? { ...stronger, lossThreshold: '9' } : stronger,
      ]
      for (const existing of [null, ...cases.filter((item) => item !== null)]) {
        for (const next of cases) {
          const target = { accountId: 'a1', kind }
          const stored = existing === null ? [] : [existing]
          expect(previewChange(stored, next, target)).toEqual(
            servicePreview({ limits: stored, pending: [], locks: {}, notified: {}, history: [] }, next, target),
          )
        }
      }
    }
  })
})
