// SPDX-License-Identifier: AGPL-3.0-only
/* oxlint-disable katana-i18n/no-cjk-literal -- 这是发给 Agent 的格式说明、不是界面文案：跟目录里的中文说明（同样只给 Agent 看）一起，不随界面语言变 */
import { CATALOG_ID, createKatanaCatalog } from './katana-catalog'
import { TOOL_FENCE } from './reply-tools'
import { BUILT_IN_TOOLS } from './tools'

// 给 Agent 看的分析工具说明（#182、决策记录 0011「同一份目录也生成给 Agent 看的说明」）：从 katana 目录的 JSON Schema
// （A2UI 由同一份 zod 定义生成）读出组件、属性与函数，写成几行短说明，跟渲染用的永远对得上。
// 完整的 JSON Schema 有 2 万多字、大半是协议的英文样板，塞给 Agent 太长；这里只留名字、取值、必填和我们写的中文说明。

type Schema = {
  type?: string
  enum?: readonly unknown[]
  $ref?: string
  oneOf?: readonly Schema[]
  items?: Schema
  description?: string
  properties?: Record<string, Schema>
  required?: readonly string[]
}

const DYNAMIC: Record<string, string> = {
  DynamicString: '文字',
  DynamicNumber: '数',
  DynamicValue: '值',
  DynamicStringList: '文字清单',
}

/** 只留我们写的中文说明：协议自带的英文样板对 Agent 没用。 */
const ours = (text: string | undefined) => (text && /[\u4e00-\u9fff]/.test(text) ? text : '')

const PRIMITIVE: Record<string, string> = { string: '文字', number: '数', integer: '整数', boolean: 'true|false' }

function hint(schema: Schema): string {
  if (schema.enum) return schema.enum.join('|')
  const ref = schema.$ref?.split('/').pop()
  if (ref && DYNAMIC[ref]) return DYNAMIC[ref]
  // 带了说明的动态类型展开成 oneOf：一个字面量类型 + 数据路径 + 函数调用；子组件清单是 id 的数组或模板。
  if (schema.oneOf) {
    if (schema.oneOf.some((item) => item.items?.$ref?.endsWith('/ComponentId'))) return '子组件 id 清单'
    const literals = schema.oneOf.flatMap((item) => (item.type && PRIMITIVE[item.type] ? [PRIMITIVE[item.type]] : []))
    return literals.length === 1 ? literals[0] : '值'
  }
  if (schema.type === 'integer') return '整数'
  if (schema.type === 'number') return '数'
  if (schema.type === 'boolean') return 'true|false'
  if (schema.type === 'string') return '文字'
  if (schema.type === 'array') return '清单'
  return '值'
}

function props(schema: Schema, skip: readonly string[] = []): string {
  const required = new Set(schema.required ?? [])
  return Object.entries(schema.properties ?? {})
    .filter(([name]) => !skip.includes(name))
    .map(([name, prop]) => {
      const said = ours(prop.description)
      return `${name}${required.has(name) ? '' : '?'}（${hint(prop)}${said ? `；${said}` : ''}）`
    })
    .join('、')
}

let cached: string | null = null

/** 说明全文。目录只建一次（函数在被调用前不碰数据源，传个空的宿主就行）。 */
export function analysisGuide(): string {
  if (cached) return cached
  const schema = createKatanaCatalog({ source: () => null, link: () => {}, dataset: () => null }).catalogSchema as {
    components: Record<string, Schema>
    functions: Record<string, Schema>
  }
  const components = Object.entries(schema.components).map(
    ([name, item]) => `- ${name}：${props(item, ['id', 'component'])}`,
  )
  const functions = Object.entries(schema.functions).map(
    ([name, item]) => `- ${name}(${props(item)})：${ours(item.description)}`,
  )
  const example = JSON.stringify(BUILT_IN_TOOLS[0].definition)
  const plotExample = JSON.stringify(BUILT_IN_TOOLS.find((tool) => tool.id === 'watchlist-scatter')!.definition)
  cached = [
    `[KATANA 分析工具（目录 ${CATALOG_ID}）]`,
    '用户要你做一个面板、小工具、看板或指标读数时，在回复里交出一个分析工具：一个语言标成 ' +
      `${TOOL_FENCE} 的代码块，内容是一份 JSON 定义 { "title", "components", "dataModel"? }。` +
      '用户在对话里预览、点「放到工作区」后它变成一个面板，存进工作区。',
    '规则：',
    '- 组件平铺、按 id 引用，id 为 root 的是根；只能用下面的组件与函数。',
    '- 属性写字面量、数据路径 { "path": "/symbol" } 或函数调用 { "call": "…", "args": { … } }，函数调用可以套函数调用。',
    '- 显示的数只来自函数，不许写死数字；不写网址；没有下单、改账户的动作。',
    '- 面板会写这几项数据：/symbol 联动组的品种，/watchlist 选中的自选列表的品种，/interval 周期（如 H1），/count 根数。',
    '- 比例一律是小数（0.025 是 2.5%）。一次只交一个代码块，代码块外用一两句话说明它看什么。',
    '- 画图用 Plot：spec 是 Vega-Lite 的子集，data 只写 { "name": "…" }，名字在 Plot 的 data 里映射到 stats、query、transform 等函数的输出（closes 这样的一列数会转成 { i, value } 行）；不许写死数据（data.values、data.url）、image、href、config。',
    '- 要算新的列、筛选、分组、分箱，用 transform 函数：steps 是 Vega-Lite 的 transform 数组，只许 filter、calculate、aggregate、window、bin、timeUnit、fold、pivot；表达式写 datum.列名，只许数学、字符串、日期函数和 if。',
    '- 要让用户调参数，用输入控件 NumberInput、Select：value 绑 { "path": "/params/名字" }，默认值写在 dataModel.params 里；函数参数直接写这个路径，transform 的 params 写 { "path": "/params" } 后表达式按名字用，Plot 的 params 写 { "path": "/params" } 后规格里同名的 params 跟着变。',
    '组件：',
    ...components,
    '函数：',
    ...functions,
    '例子：',
    '```' + TOOL_FENCE,
    example,
    '```',
    '画图的例子：',
    '```' + TOOL_FENCE,
    plotExample,
    '```',
  ].join('\n')
  return cached
}
