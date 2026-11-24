// SPDX-License-Identifier: AGPL-3.0-only
/* oxlint-disable katana-i18n/no-cjk-literal -- 这是发给 Agent 的格式说明、不是界面文案（同 analysis/agent-guide.ts），不随界面语言变 */
import { SCRIPT_FENCE } from '../reply-tools'
import { DEFINITION_WORDS, MAX_SCRIPT_CHARS, OUTPUT_WORDS, type OutputWord } from './definition'
import { MAX_OBJECTS } from './protocol'

// 给 Agent 看的指标脚本说明（决策记录 0036）：Agent 在回复里交一个 ```katana-script 代码块，人在卡片上点「加到图上」，
// 它变成图表上的一个脚本图层。声明里的词按词列出，全部从 definition.ts 的词表读，跟校验永远对得上。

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

const applies = (word: OutputWord) => (word.kinds === 'all' ? '' : `（只用于 ${word.kinds.join('、')}）`)

let cached: string | null = null

export function scriptGuide(): string {
  if (cached) return cached
  cached = [
    '[KATANA 指标脚本]',
    '用户要在图表上画自己的指标、信号或标记时，在回复里交一个指标脚本：一个语言标成 ' +
      `${SCRIPT_FENCE} 的代码块，内容是一份 JSON { "title", "overlay"?, "inputs"?, "outputs", "precision"?, "fills"?, "levels"?, "level_bands"?, "objects"?, "strategy"?, "source" }。` +
      '用户在卡片上点「加到图上」后，它变成图表上的一个图层，按图上的 K 线逐根算。',
    '规则：',
    '- source 是 AssemblyScript（TypeScript 的子集，编译成 WebAssembly），写成 JSON 字符串（换行写 \\n）。',
    '- 必须导出 onBar(time: f64, open: f64, high: f64, low: f64, close: f64, volume: f64): void，从最早一根到最新一根各调一次；' +
      '可以再导出 onStart(): void，在第一根之前调一次。状态放在模块顶层的变量里。',
    '- 用 out(slot: i32, value: f64) 给这一根的第 slot 个输出写值；没写的是空（不画）。外部函数只有 out、input 和下面画对象的四个，' +
      '不能用 Math.random、console、Date、网络和任何别的导入（用了不放行）。',
    '画跨好几根的对象（线段、区间框，样子在声明的 objects 里定，kind 是它在 objects 里的序号）：',
    '- seg(kind: i32, id: i32, fromAgo: i32, fromPrice: f64, toAgo: i32, toPrice: f64)：建或改一条线段，从 fromAgo 根之前的 fromPrice 到 toAgo 根之前的 toPrice。',
    '- rect(kind: i32, id: i32, fromAgo: i32, top: f64, bottom: f64)：建或改一个框，从 fromAgo 根之前的左沿画到图的右边（右端没定）。',
    '- stop(kind: i32, id: i32, ago: i32)：定下框的右端（画到 ago 根之前那一根的右沿）；线段则是停止向右延伸。',
    '- remove(kind: i32, id: i32)：删掉。',
    `- id 由脚本自己取（通常是一个计数器），同一个 (kind, id) 再调 seg / rect 是改（位置整个换掉，stop 清掉）；ago 是往回几根（0 是正在算的这一根，3 是三根之前，不能为负，超过已有的根数按最早一根）；` +
      `kind 不在 objects 里、seg 用在 rect 种类上（或反过来）、价格不是有限数的调用被忽略；每种最多同时 ${MAX_OBJECTS} 个，超了删最早建的。`,
    '策略（声明里写了 strategy 才算数，没写调了也被忽略）：',
    '- strategyEntry(signal: i32, direction: i32, qty: f64)：按 direction（1 多、-1 空）进场，qty 写 0 用声明里的仓位规模；signal 是信号号（strategy.signals 里的序号）。',
    '- strategyClose(signal: i32)：平掉信号号是 signal 的那一笔；strategyCloseAll()：全平。',
    '- 只是意图：第 i 根收盘时调的，在第 i+1 根开盘按市价成交（回放撮合按 K 线估算），手续费与滑点照 strategy 的设置；脚本不知道成交没有。',
    '声明里的词（顶层）：',
    ...DEFINITION_WORDS.map((word) => `- ${word.name}：${word.note}`),
    'outputs 里每一项的词：',
    ...OUTPUT_WORDS.map((word) => `- ${word.name}${applies(word)}：${word.note}`),
    '其他：',
    '- 用户在图层设置里调参数、改每条线、调色板的每一色、填充、水平线、水平区间与每种对象的颜色，图上跟着重算（只改颜色不重跑脚本）。',
    `- 整份 JSON 最多 ${MAX_SCRIPT_CHARS} 个字；内存最多 4 MiB，跑一遍超过 2 秒就停掉。`,
    '- 脚本只画图与出策略报告，不下单、不改账户（策略只在回放撮合上算，不碰任何账户）。一次只交一个代码块，代码块外用一两句话说明它画什么。',
    '例子：',
    '```' + SCRIPT_FENCE,
    JSON.stringify(EXAMPLE),
    '```',
  ].join('\n')
  return cached
}
