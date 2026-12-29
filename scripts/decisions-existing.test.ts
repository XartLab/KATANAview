// SPDX-License-Identifier: AGPL-3.0-only
import { execFileSync } from 'node:child_process'
import { expect, test } from 'vite-plus/test'
import { existing, lookup, messages, terms } from './decisions/existing.mjs'

test('翻译目录：读出界面上的字和它在哪个文件，跨行的拼回一句', () => {
  const po = [
    'msgid ""\nmsgstr ""\n"Language: zh-CN\\n"',
    '#: src/a.tsx\n#: src/b.tsx\nmsgid "出场策略模板"\nmsgstr "出场策略模板"',
    '#: src/c.tsx\nmsgid ""\n"最多 4 档，"\n"二选一成交"\nmsgstr ""\n"最多 4 档，"\n"二选一成交"',
  ].join('\n\n')
  expect(messages(po)).toEqual([
    { text: '出场策略模板', files: ['src/a.tsx', 'src/b.tsx'] },
    { text: '最多 4 档，二选一成交', files: ['src/c.tsx'] },
  ])
})

test('只留说得清是什么事的词', () => {
  expect(terms('下单面板：增加移动止损、保本和 TWAP')).toEqual(['下单面板', '移动止损', '保本', 'TWAP'])
})

test('换个叫法也查得到，几个叫法并成一行，没有的不编', () => {
  const ui = [{ text: '跟踪止损市价单', files: ['src/run.tsx'] }]
  const code = [
    { file: 'src/run.tsx', text: 'trailing' },
    { file: 'engine/twap.py', text: 'class Twap' },
  ]
  const [stop, split, none] = lookup(['移动止损', '算法拆单', '冰山', '量子下单'], ui, code)
  expect(stop).toMatchObject({ shown: ui, files: ['src/run.tsx'] })
  expect(split).toMatchObject({ term: '算法拆单、冰山', shown: [], files: ['engine/twap.py'] })
  expect(none).toMatchObject({ term: '量子下单', shown: [], files: [] })
})

test('本仓：出场模板和分档保护早就有了，对照表写过「没有」', () => {
  const found = existing('多档止盈 出场模板 量子纠缠下单')
  expect(found).toMatch(/多档止盈：界面上已有.*src\/panels\//)
  expect(found).toMatch(/出场模板：界面上已有.*src\/panels\/order-ticket\//)
  expect(found).toMatch(/没查到：量子纠缠下单/)
})

test('功能表里的长名字整段查得到，也不会又说界面上没有', () => {
  const found = existing('止盈止损触发价类型')
  expect(found).toContain('功能表「止盈止损触发价类型」')
  expect(existing('下单时带止盈止损')).not.toMatch(/没查到|没搜到/)
})

test('路径里带 test 的正式代码也查得到', () => {
  expect(existing('useMonteCarlo')).toContain('src/panels/backtest/')
})

test('单独手查 OCO 能找到联动组', () => {
  expect(existing('OCO')).toContain('OCO 联动组')
})

test.each(['--stdin', '--issue', '--start'])('%s 混合查询只回显手工未命中词', (source) => {
  const ticket = '出场模板 未公开票词'
  const preload = `import cp from 'node:child_process'
    import { syncBuiltinESMExports } from 'node:module'
    const exec = cp.execFileSync
    cp.execFileSync = (cmd, args, opts) => {
      if (cmd === 'gh') return JSON.stringify({ title: '${ticket}' })
      if (cmd === 'git' && args.includes('--show-current')) return 'feat/845-test'
      return exec(cmd, args, opts)
    }
    syncBuiltinESMExports()`
  const args = source === '--issue' ? [source, '845'] : [source]
  const out = execFileSync(
    process.execPath,
    ['--import', `data:text/javascript,${encodeURIComponent(preload)}`, 'scripts/decisions.mjs', '手查冷僻词', ...args],
    { encoding: 'utf8', input: ticket },
  )
  expect(out).toContain('功能表「出场模板」')
  expect(out).not.toContain('未公开票词')
  expect(out).toContain('手查冷僻词')
})

test('票里来的文字只拿来匹配，没匹配上的字不印出来', () => {
  const found = existing('出场模板 UnpublishedMarker 量子纠缠下单', '.', undefined, '')
  expect(found).toContain('功能表「出场模板」')
  expect(found).not.toMatch(/UnpublishedMarker|量子纠缠/)
})

test('换用父单或拆单进度的叫法，也能找到内置只读复跑入口', () => {
  for (const word of ['母子单进度', '父单', '拆单进度']) {
    const found = existing(word)
    expect(found).toContain('功能表「母子单进度」')
    expect(found).toContain('pnpm test:order-progress')
  }
})

test('从成交与成本下钻到订单追踪，同一次查询给出成本和母子单两条复跑命令', () => {
  const found = existing('在成交与成本里按品种下钻，联动订单追踪和母子单，不动交易或实盘')
  expect(found).toMatch(/功能表「按品种下钻成交成本」.*pnpm test:execution-cost.*CostPane\.tsx/)
  expect(found).toMatch(/功能表「母子单进度」.*pnpm test:order-progress/)
  expect(found).not.toMatch(/没查到：.*品种下钻/)
})

test.each(['成交与成本', '交易成本', '执行成本', '品种下钻', 'TCA'])('%s 能找到成交成本复跑入口', (word) => {
  expect(existing(word)).toContain('pnpm test:execution-cost')
})

test('只提到成交或英文单词里碰巧有 tca，不算在查成交成本', () => {
  expect(existing('成交和价格 FootprintCache')).not.toContain('pnpm test:execution-cost')
})
