// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { checkCreate, checkSetParams, type EngineAttachCatalog } from '@katanaview/market/wire/engine'
import { looksLikeSecret } from '../../connections/url-keys'
import { aiKeyNameError, refusedAiInput } from './ai-params'
import { changedParams } from './run-center-model'

// 问模型的参数（k-atana#4178）：变量名那一格收名字、拒收像密钥的内容，接口地址里不带密码。下面的"密钥"都是编的。

describe('AI 参数', () => {
  const GOOD = ['', 'AI_MODEL_KEY', 'AI_MODEL_KEY_DEEPSEEK', 'AI_MODEL_KEY_2', `AI_MODEL_KEY_${'A1'.repeat(16)}`]
  // 打得进格子但不许发的名字：别的密钥的变量名、大小写或后缀不对
  const BAD = [
    'OKX_API_KEY',
    'OPENAI_API_KEY',
    'MY_AI_KEY',
    'KATANA_AI_KEY',
    'ai_model_key',
    'AI_MODEL_KEY_',
    'AI_MODEL_KEYX',
    'AI_MODEL_KEY_low',
    `AI_MODEL_KEY_${'A'.repeat(33)}`,
    'XAI_MODEL_KEY',
  ]
  const schema = { type: 'object' as const, properties: { model_key_env: { type: 'string' as const, default: '' } } }
  const catalog = {
    strategies: [{ id: 'tv_signal', attachable: true, instrumentParam: null, paramsSchema: schema }],
    venues: [],
  } as unknown as EngineAttachCatalog

  it('合规的名字：照收、发得出去', () => {
    for (const name of GOOD) {
      expect(refusedAiInput('model_key_env', name)).toBeNull()
      expect(aiKeyNameError(name)).toBeNull()
      expect(checkCreate(catalog, { catalogId: 'tv_signal', name: 'a', params: { model_key_env: name } })).toBeNull()
    }
  })

  it('不合规的名字：留在格里能接着改，但不进要发的参数，服务那道也拒', () => {
    for (const name of BAD) {
      expect(refusedAiInput('model_key_env', name)).toBeNull()
      const sent = changedParams(schema, {}, { model_key_env: name })
      expect(sent.values).toEqual({})
      expect(sent.errors).toHaveProperty('model_key_env')
      const refused = checkCreate(catalog, { catalogId: 'tv_signal', name: 'a', params: { model_key_env: name } })
      expect(refused).toHaveProperty('model_key_env')
      expect(JSON.stringify(refused)).not.toContain(`"${name}"`)
    }
    const paused = {
      instances: [{ id: 'i', state: 'paused', catalogId: 'tv_signal', catalogVersion: '1' }],
      catalog: [{ id: 'tv_signal', version: '1', paramsSchema: schema }],
    }
    expect(checkSetParams(paused as never, 'i', { model_key_env: 'OKX_API_KEY' })).toMatchObject({ ok: false })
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
