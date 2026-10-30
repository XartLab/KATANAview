// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vite-plus/test'
import { classifyFailure, createSourceHealth, testSource } from './source-health'

describe('请求失败的记录', () => {
  it('分类：451 与 403 是地区限制，429 / 418 是限频，连不上是网络，密钥问题是认证', () => {
    expect(classifyFailure(new Error('币安不允许这个网络所在的地区访问（HTTP 451）')).category).toBe('region')
    expect(classifyFailure(new Error('币安的防火墙拦下了请求（HTTP 403）')).category).toBe('region')
    expect(classifyFailure(new Error('币安限频（HTTP 429），60 秒后再试')).category).toBe('rate_limit')
    expect(classifyFailure(new Error('连不上币安（超时）')).category).toBe('network')
    expect(classifyFailure(new Error('签名不对')).category).toBe('auth')
    expect(classifyFailure('奇怪的事').category).toBe('other')
  })

  it('失败记下，成功清掉；内容不变不重复通知', () => {
    const health = createSourceHealth()
    const listener = vi.fn()
    health.subscribe(listener)
    health.fail('binance', new Error('HTTP 451'))
    health.fail('binance', new Error('HTTP 451'))
    expect(health.get('binance')).toMatchObject({ category: 'region' })
    expect(listener).toHaveBeenCalledTimes(1)
    health.ok('binance')
    expect(health.get('binance')).toBeUndefined()
    expect(listener).toHaveBeenCalledTimes(2)
  })

  it('「测试」发一次真实请求：失败记进 health 返回 false，成功清掉返回 true', async () => {
    const health = createSourceHealth()
    expect(await testSource('binance', () => Promise.reject(new Error('HTTP 451')), health)).toBe(false)
    expect(health.get('binance')?.category).toBe('region')
    expect(await testSource('binance', () => Promise.resolve(1), health)).toBe(true)
    expect(health.get('binance')).toBeUndefined()
  })
})
