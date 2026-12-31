// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { MAX_SCRIPT_CHARS } from '../../analysis/script/definition'
import { activateLocale } from '../../i18n/i18n'
import { coerce, textMaxLength } from '../kit/config'
import { editorSpec } from './spec'

beforeAll(() => activateLocale('zh-CN'))

describe('脚本编辑器面板规格', () => {
  it('source 字段用 maxLength: null 表示不限长度，可安全 JSON 序列化且接受超 32k 源码', () => {
    const sourceField = editorSpec.fields.find((field) => field.key === 'source')
    expect(sourceField?.type).toBe('text')
    if (!sourceField || sourceField.type !== 'text') return
    expect(sourceField.maxLength).toBeNull()
    expect(JSON.parse(JSON.stringify(sourceField))).toMatchObject({ key: 'source', maxLength: null })
    expect(textMaxLength(sourceField.maxLength)).toBeUndefined()
    const longSource = `//@version=6\nindicator('A')\n${'// 注释\n'.repeat(10000)}plot(close)`
    expect(longSource.length).toBeGreaterThan(MAX_SCRIPT_CHARS)
    expect(coerce(sourceField, longSource)).toBe(longSource)
  })
})
