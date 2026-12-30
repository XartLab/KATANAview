// SPDX-License-Identifier: AGPL-3.0-only
// `pnpm test:quick` 的「相关单测预算」（#2232）的纯逻辑：不碰文件系统与子进程，方便单测。
// 为什么要预算：`vitest related` 沿 import 图找测试，碰到经 `export *` 总出口导出的文件（例：packages/market/src/wire/dataset.ts）
// 就退化成几乎全量（2026-11-21 在 47107e3 上实测：340 个文件、494 s），快检查一分钟跑不完就是 bug（用户 2026-11-18 定）。
import { basename, dirname, posix } from 'node:path'

// 依据：实测推导。2 核机器上（2026-12-20）相关单测去掉慢测试后 140 个文件约 75 s，约 0.55 s / 文件；
// 一分钟减去 vp check 与结构检查的 8–14 s，剩 46–52 s，约 80–90 个文件，取 80。
// 旧值 100 是 2026-11-21 按 0.5 s / 文件推的，那时文件少；现在 1039 个测试文件，导入图也长了，100 个跑出 90 s 以上。
export const QUICK_TEST_FILE_BUDGET = 80

// TEST_QUICK_BUDGET：未设用默认；0 = 不设预算（照旧全跑相关）；其余必须是正整数，写错直接报错，不悄悄退回默认。
export const readBudget = (env) => {
  const raw = env.TEST_QUICK_BUDGET
  if (raw === undefined || raw.trim() === '') return QUICK_TEST_FILE_BUDGET
  if (!/^\d+$/.test(raw.trim())) throw new Error(`TEST_QUICK_BUDGET 必须是非负整数（0 = 不设预算），收到「${raw}」`)
  return Number(raw.trim())
}

export const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

// 慢测试（scripts/quick-slow-tests.json）：单个文件跑超过这么多秒的，快门禁只在改到它自己或同目录、同名的源文件时才跑，其余留给全量。
// 依据：实测。2 核机器上全量单测按文件计时，慢的是少数几个带真实等待的集成测试（限频队列、起子进程、真连接），
// 它们 4 个就占相关单测的 46 s / 129 s；按文件数定的预算（上面）管不住这种慢法。
export const QUICK_SLOW_SECONDS = 5

// TEST_QUICK_SLOW=include：慢测试也照常跑；未设或其他值：按上面的规则跳过。
export const slowIncluded = (env) => env.TEST_QUICK_SLOW?.trim() === 'include'

// 把「不近旁的慢测试」从每个改动文件的相关清单里拿掉。返回新的清单与被拿掉的（去重）。
export const dropSlow = (perFile, slow) => {
  const dropped = new Set()
  const kept = {}
  for (const [file, related] of Object.entries(perFile)) {
    kept[file] = related.filter((test) => {
      if (!slow.has(test) || nearTests(file, [test]).length > 0) return true
      dropped.add(test)
      return false
    })
  }
  return { perFile: kept, dropped: [...dropped].sort(byName) }
}

// `x.test.ts`、`x.spec.tsx` 这类测试文件对应的源文件主名：`x`。
const testStem = (file) => basename(file).replace(/\.(?:test|spec)\.[cm]?[jt]sx?$/, '')
const sourceStem = (file) => basename(file).replace(/\.[cm]?[jt]sx?$/, '')

// 下单检查台：改动引得到它就跑，超预算也不削掉（会重复下单、丢止损的错靠它抓，#3585）。
const ORDER_CHECKS = 'scripts/order-model.test.ts'

// 枢纽文件的「近旁」测试：相关清单里与改动文件在同一目录的，加上同名测试（x.ts → x.test.ts，不论放在哪个目录）。
export const nearTests = (file, related) =>
  related.filter(
    (test) => test === ORDER_CHECKS || dirname(test) === dirname(file) || testStem(test) === sourceStem(file),
  )

// perFile：改动文件 → 它各自的相关测试文件（相对仓库根、斜杠分隔）。
// 返回 files（要跑的）、total（全部相关的，去重）、hubs（超预算的枢纽文件与它们被削到几个）、partial（是否削了）。
export const pickQuickTests = (perFile, budget) => {
  const total = [...new Set(Object.values(perFile).flat())].sort(byName)
  if (budget <= 0 || total.length <= budget) return { files: total, total, hubs: [], partial: false }
  const files = new Set()
  const hubs = []
  for (const [file, related] of Object.entries(perFile)) {
    if (related.length <= budget) {
      for (const test of related) files.add(test)
      continue
    }
    const near = nearTests(file, related)
    for (const test of near) files.add(test)
    hubs.push({ file, related: related.length, kept: near.length })
  }
  return { files: [...files].sort(byName), total, hubs, partial: hubs.length > 0 }
}

// 交给 vitest 的路径一律正斜杠：它的模块图按 `E:/x/y.ts` 存，传 `E:\x\y.ts` 一个都对不上，
// Windows 上 test:quick 因此从来没跑过相关单测（#2294，2026-12-09 实测同一文件反斜杠 0 个、正斜杠 1 个）。
export const toPosix = (file) => file.replaceAll('\\', '/')

const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/

// 自检：改动里的测试文件，vitest 至少要认出它自己。认不出说明列举坏了（路径写法、配置没收这个文件……），
// 这时报出来，不能当成「没有相关测试」放过。只查 vitest 会收的测试（include 之外的 e2e spec 不算）。
export const brokenListing = (perFile, isIncluded) =>
  Object.entries(perFile)
    .filter(([file, related]) => TEST_FILE.test(file) && isIncluded(file) && !related.includes(file))
    .map(([file]) => file)

// 怎么调 pnpm（#2294 一并修）：Windows 上 `pnpm` 是 pnpm.cmd，不经 shell 起不来（ENOENT）；经 shell 又会把参数里的
// `>`、`|`、`&` 当成重定向和管道。`pnpm test:quick` 启动时 pnpm 把自己的路径放进 npm_execpath（独立安装是 pnpm.exe，
// npm 装的是 pnpm.cjs），直接调它。只认文件名：pnpm 管理的 Node 里 npm 的路径也带 pnpm 字样。
// 拿不到时 Linux / macOS 照旧按 PATH 找 pnpm；Windows 上返回 null，由调用方说清楚怎么启动。
export const pnpmCommand = (env, platform, execPath) => {
  const self = env.npm_execpath
  const name = self ? toPosix(self).split('/').pop() : ''
  if (/^pnpm(?:\.[cm]?js|\.exe)?$/i.test(name)) return /\.[cm]?js$/i.test(name) ? [execPath, self] : [self]
  return platform === 'win32' ? null : ['pnpm']
}

// 改动文件多时（基准选错、大合并）一次塞进命令行会超长，按长度分批。
// Windows 上 `pnpm exec vp` 经 node_modules/.bin/vp.cmd 垫片走 cmd.exe，上限 8191 个字符：
// 2026-12-09 实测 2869 个文件按 24000 分批，vp 报「命令行太长」。留 1 KB 给垫片展开的 node 与脚本路径和其余参数。
// Linux 的参数总长上限（ARG_MAX）通常是 2 MB，取 100000 足够保守。
export const argChars = (platform) => (platform === 'win32' ? 7_000 : 100_000)
const ARG_CHARS = argChars(process.platform)
export const chunkArgs = (items, max = ARG_CHARS) => {
  const chunks = []
  let current = []
  let size = 0
  for (const item of items) {
    if (current.length && size + item.length + 1 > max) {
      chunks.push(current)
      current = []
      size = 0
    }
    current.push(item)
    size += item.length + 1
  }
  if (current.length) chunks.push(current)
  return chunks
}

// 基准默认是主干仓库的 main。远端名各机器不一样（本机 origin 指向镜像、主干叫 xart），按地址认，认不出才退回 origin。
const MAIN_REPO = /github\.com[/:]XartLab\/KATANAview(?:\.git)?\/?$/i
export const mainRemoteRef = (remotes) => {
  const hit = remotes.find((r) => MAIN_REPO.test(r.url.trim()))
  return `${hit?.name ?? 'origin'}/main`
}

// `git remote -v` 的输出只取 (fetch) 行：<远端>/main 跟踪的是拉取地址，推送地址可能另配。
export const parseRemotes = (text) =>
  text
    .split('\n')
    .map((line) => /^(\S+)\s+(\S+)\s+\(fetch\)/.exec(line))
    .filter(Boolean)
    .map(([, name, url]) => ({ name, url }))

// 扫仓库的测试不靠 import 连到被改的文件，vitest related 挑不到（#3541）。按源码认，不维护清单：
// 测试自己，或它（层层）引到的测试辅助模块（scripts/ 下的、文件名是 test-* / *test-support 的）里有列目录、列仓库文件的调用。
// 建临时目录的测试也算：同一个文件里常常既建临时目录又扫源码（packages/service/src/site.test.ts）。
// 经产品模块间接扫的不认（沿产品模块追下去，1609 个测试会认出 770 个），那种仍靠 import 图。
const SCAN = /\b(?:readdirSync|readdir|opendirSync|globSync|worktreeFiles)\s*\(|'ls-files'|import\.meta\.glob/
const TEST_HELPER = /^scripts\/|(?:^|\/)test-[^/]*$|test-support/
const IMPORTED = /(?:from|import\()\s*'(\.[^']+)'/g
const SUFFIXES = ['', '.ts', '.tsx', '.mjs', '.js', '/index.ts']

// read：文件路径（相对仓库根、斜杠分隔）→ 源码；没有这个文件返回 null。
export const scansRepo = (file, read, seen = new Set([file])) => {
  const source = read(file)
  if (source === null) return false
  if (SCAN.test(source)) return true
  return [...source.matchAll(IMPORTED)].some(([, spec]) => {
    const base = posix.join(posix.dirname(file), spec)
    const target = SUFFIXES.map((suffix) => base + suffix).find((path) => read(path) !== null)
    if (!target || seen.has(target) || !TEST_HELPER.test(target)) return false
    seen.add(target)
    return scansRepo(target, read, seen)
  })
}

// 相关单测跑哪些：预算内的相关测试，加上改动的测试文件本身（改了测试却不跑它，等于没查）。
// broken：改动的测试文件在列举里没认出它自己（列举坏了，#2294）；untested：没有任何单测引到的改动文件（汇总要写出来）。
// always：不论改了什么都跑的测试（扫仓库的那些），不占预算。
export const planRun = ({ related, testFiles, budget, slow = new Set(), always = [] }) => {
  const { perFile, dropped } = dropSlow(related, slow)
  // 清单里的反正要跑，先从相关测试里拿掉，免得占掉预算、让别的相关测试落选。
  const listed = new Set(always)
  const budgeted = Object.entries(perFile).map(([file, tests]) => [file, tests.filter((test) => !listed.has(test))])
  const pick = pickQuickTests(Object.fromEntries(budgeted), budget)
  const files = [...new Set([...pick.files, ...testFiles, ...always])].sort(byName)
  return {
    ...pick,
    files,
    // 跳过的慢测试：被别的改动文件近旁选上、或改动的就是它本身的，不算跳过。
    skippedSlow: dropped.filter((test) => !files.includes(test)),
    broken: brokenListing(related, (file) => testFiles.includes(file)),
    untested: Object.keys(related).filter((file) => related[file].length === 0),
  }
}

export const hubNotice = (hub) =>
  `改动碰到枢纽文件 ${hub.file}（相关 ${hub.related} 个测试文件），只跑了它近旁的 ${hub.kept} 个；全量留给 merge:batch 与 CI`
