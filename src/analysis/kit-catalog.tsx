// SPDX-License-Identifier: AGPL-3.0-only
// #2401 复用 KatanaUI 的实现，工作台只负责查询和权限。SDK 的布局同名时保留工作台已有实现。
import { useSignalValue, type ReactCatalogComponent } from '@a2ui/react/v0_9'
import { useLingui } from '@lingui/react/macro'
import { z } from 'zod'
import { CommonSchemas } from '@a2ui/web_core/v1_0'
import { katanaCatalog } from '@katana-ui/react/a2ui'
import { KIT_NAMES, kitView } from './kit-views'

export const kitComponents = KIT_NAMES.map((name): ReactCatalogComponent => {
  const item = katanaCatalog.components.get(name)
  if (!item) throw new Error(`KatanaUI: ${name}`)
  const policy = kitView(name)!
  if (!policy.data.length && !policy.optional.length) return item
  // 定义中的 @call 在发给渲染器之前改成宿主数据路径。保留组件原有的静态属性（列、文案、坐标轴等）。
  const input = Object.fromEntries([
    ...policy.data.map((key) => [key, CommonSchemas.DataBinding]),
    ...policy.optional.map((key) => [key, CommonSchemas.DataBinding.optional()]),
  ])
  const View = 'render' in item ? item.view : undefined
  const schema = item.schema instanceof z.ZodEffects ? item.schema.innerType() : item.schema
  if (!View || !(schema instanceof z.ZodObject)) throw new Error(`KatanaUI: ${name}`)
  // 保留已有绑定和跨列校验（如 DataGrid 选择模式必填文案）。
  const hasPaths = Object.keys(input).every((key) => schema.shape[key].safeParse({ '@path': '/_kit/v0' }).success)
  return {
    ...item,
    schema: hasPaths ? item.schema : schema.extend(input),
    view: function BoundView(props) {
      const { t } = useLingui()
      const values = useSignalValue(props.node.props)
      for (const key of Object.keys(input)) {
        const value = values[key]
        if (value == null && policy.optional.includes(key)) continue
        if (value == null) return <span role="status">{t`暂无数据`}</span>
        if (!schema.shape[key].safeParse(value).success)
          return <span role="status">{t`数据列与组件不匹配：${key}`}</span>
      }
      return <View {...props} />
    },
  }
})
