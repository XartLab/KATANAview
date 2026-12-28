// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { looksLikeSecret, refusedAiInput } from './ai-params'

// 问模型的参数（k-atana#4178）：变量名那一格收名字、拒收像密钥的内容，接口地址里不带密码。下面的"密钥"都是编的。

describe('AI 参数', () => {
  it('变量名照收', () => {
    for (const name of ['', 'MY_AI_KEY', 'OPENAI_API_KEY', '_k', 'AZURE_OPENAI_ENDPOINT_KEY_2', 'myModelKey'])
      expect(refusedAiInput('model_key_env', name)).toBeNull()
  })

  it('像密钥的整格清掉，提示里不带原文', () => {
    const fake = [
      `sk-${'a1B2'.repeat(8)}`,
      'sk-proj-abc',
      `sk_live_${'x9'.repeat(6)}`,
      `ghp_${'a1'.repeat(18)}`,
      'a1b2c3d4'.repeat(4),
      `Bearer ${'Z9'.repeat(16)}`,
      'eyJhbGciOi.eyJzdWIi',
    ]
    for (const value of fake) {
      expect(looksLikeSecret(value)).toBe(true)
      const refused = refusedAiInput('model_key_env', value)
      expect(refused?.clear).toBe(true)
      expect(refused?.message).not.toContain(value)
    }
  })

  it('不像密钥但不是变量名：不收这一下，格里原有的留着', () => {
    for (const value of ['MY KEY', '1KEY', 'MY-KEY'])
      expect(refusedAiInput('model_key_env', value)).toMatchObject({ clear: false })
  })

  it('接口地址带账号密码或查询参数不收；别的项照收，交给引擎查', () => {
    expect(refusedAiInput('model_url', 'http://127.0.0.1:6951/v1')).toBeNull()
    expect(refusedAiInput('model_url', 'https://user:pw@host/v1')).toMatchObject({ clear: true })
    expect(refusedAiInput('model_url', 'https://host/v1?key=abc')).toMatchObject({ clear: true })
    expect(refusedAiInput('model', 'some-model-20260101')).toBeNull()
  })
})
