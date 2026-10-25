// SPDX-License-Identifier: AGPL-3.0-only
/* oxlint-disable katana-i18n/no-cjk-literal -- 这是发给 Agent 的格式说明、不是界面文案（同 analysis/agent-guide.ts），不随界面语言变 */
import { SCRIPT_FENCE } from '../reply-tools'
import { INPUT_TYPES, MAX_INPUTS, MAX_OUTPUTS, MAX_SCRIPT_CHARS, OUTPUT_KINDS } from './definition'

// 给 Agent 看的指标脚本说明（决策记录 0036）：Agent 在回复里交一个 ```katana-script 代码块，人在卡片上点「加到图上」，
// 它变成图表上的一个脚本图层。取值（输出种类、上限）从 definition.ts 读，跟校验永远对得上。

const EXAMPLE = {
  title: 'EMA',
  overlay: true,
  inputs: [{ key: 'length', title: '长度', type: 'int', default: 20, min: 1, max: 500 }],
  outputs: [{ title: 'EMA', kind: 'line', color: '#e85a12' }],
  source: [
    'let ema: f64 = NaN',
    'export function onBar(time: f64, open: f64, high: f64, low: f64, close: f64, volume: f64): void {',
    '  const k = 2.0 / (input(0) + 1.0)',
    '  ema = isNaN(ema) ? close : close * k + ema * (1.0 - k)',
    '  out(0, ema)',
    '}',
  ].join('\n'),
}

let cached: string | null = null

export function scriptGuide(): string {
  if (cached) return cached
  cached = [
    '[KATANA 指标脚本]',
    '用户要在图表上画自己的指标、信号或标记时，在回复里交一个指标脚本：一个语言标成 ' +
      `${SCRIPT_FENCE} 的代码块，内容是一份 JSON { "title", "overlay"?, "inputs"?, "outputs", "source" }。` +
      '用户在卡片上点「加到图上」后，它变成图表上的一个图层，按图上的 K 线逐根算。',
    '规则：',
    '- source 是 AssemblyScript（TypeScript 的子集，编译成 WebAssembly），写成 JSON 字符串（换行写 \\n）。',
    '- 必须导出 onBar(time: f64, open: f64, high: f64, low: f64, close: f64, volume: f64): void，从最早一根到最新一根各调一次；' +
      '可以再导出 onStart(): void，在第一根之前调一次。状态放在模块顶层的变量里。',
    '- 用 out(slot: i32, value: f64) 给这一根的第 slot 个输出写值；没写的是空（不画）。外部函数只有 out 和 input，' +
      '不能用 Math.random、console、Date、网络和任何别的导入（用了不放行）。',
    `- 周期、倍数、开关这类用户可能想调的数写成参数，不写死：inputs 最多 ${MAX_INPUTS} 个，第 i 个用 input(i: i32): f64 读。` +
      `每个 { "key"（英文名）, "title", "type", "default", … }，type 是 ${INPUT_TYPES.join('|')}：` +
      'int、float 可给 min、max、step；bool 读到 1 或 0；enum 给 options（字符串清单），读到选中项的序号。' +
      '用户在图层设置里调参数、改每条线的颜色，图上跟着重算。',
    `- outputs 有 1 到 ${MAX_OUTPUTS} 个，第 i 个对应 out(i, …)：{ "title", "kind", "color" }，` +
      `kind 是 ${OUTPUT_KINDS.join('|')}（marker 在有值的那根上画一个点），color 是 #rrggbb。`,
    '- overlay 为 true（默认）叠在主图上，用价格坐标；数值不是价格（如震荡指标）写 false，开一格副图。',
    `- 整份 JSON 最多 ${MAX_SCRIPT_CHARS} 个字；内存最多 4 MiB，跑一遍超过 2 秒就停掉。`,
    '- 脚本只画图，不下单、不改账户。一次只交一个代码块，代码块外用一两句话说明它画什么。',
    '例子：',
    '```' + SCRIPT_FENCE,
    JSON.stringify(EXAMPLE),
    '```',
  ].join('\n')
  return cached
}
