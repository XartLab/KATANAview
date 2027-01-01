// SPDX-License-Identifier: AGPL-3.0-only
// 根目录白名单（#804）：`git ls-files` 里根目录的文件与目录必须全部在下面这份名单里。
// 新增根目录条目要先在这里加一行并写明理由；放进 docs/、scripts/ 等子目录就不用改这里。
import { execFileSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vite-plus/test'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')

// 名单：名字 → 为什么允许在根目录。
const ROOT_WHITELIST: Record<string, string> = {
  // 约定俗成该在根的文档与法律文件
  'README.md': '项目入口说明',
  'README.zh-CN.md': '项目入口说明的简体中文版（#1419）',
  LICENSE: '许可证正文（AGPL-3.0）',
  NOTICE: '版权与归属声明',
  'CHANGELOG.md': '版本记录（changie 合成）',
  'CONTRIBUTING.md': '贡献指南',
  'SECURITY.md': '安全漏洞报告方式',
  'CODE_OF_CONDUCT.md': '行为准则（Contributor Covenant 2.1）',
  'THIRD_PARTY_NOTICES.md': '第三方源码与许可证清单',
  'AGENTS.md': 'Agent 工作指南（单一来源）',
  'CLAUDE.md': 'Claude Code 从根目录导入 AGENTS.md，复用同一套开工规则（#3070）',
  bridges: '跑在别的机器上的桥（QMT 桥是 Windows 上的 Python 进程，#1697），不进 pnpm 工作区',
  contracts: '合并机器人按路径读的规则：哪些改动要先由 AI 审（protected_paths.v1.txt）',
  // 变更记录与仓库元数据
  '.changie.yaml': 'changie 配置',
  '.changes': 'changie 变更片段目录',
  '.git-blame-ignore-revs': 'git blame 忽略的格式化提交',
  '.automerge.toml':
    '合并机器人（automerge）的配置：门禁步骤、入队标签、信任的账号；机器人只读默认分支根目录的这个文件名（#2696）',
  '.githooks': '随仓库带的 git 钩子（prepare-commit-msg 自动补 DCO 签名，#2234；pnpm install 的 prepare 装上）',
  '.gitattributes': 'git 属性（换行、二进制）',
  '.gitignore': 'git 忽略规则',
  '.gitleaks.toml': '密钥扫描规则与测试假密钥放行',
  '.github': 'GitHub 工作流与模板',
  '.claude': 'Claude Code 项目技能',
  '.agents': 'pstack 技能显式读的角色表（pstack-models.md）',
  '.omp': 'omp 写文件时的即时规则（.omp/rules，AGENTS.md「门禁」）',
  // 工具配置
  '.dependency-cruiser.cjs': '依赖方向规则',
  '.dependency-cruiser-known-violations.json': '依赖方向的已知违规（只减不增）',
  '.ls-lint.yml': '文件命名规则',
  '.remarkignore': '文档链接检查的忽略路径',
  'knip.json': '死代码检查配置',
  'renovate.json': '依赖自动更新（Renovate）配置',
  'lingui.config.ts': '国际化提取配置',
  'x18n.config.yml': 'x18n 文案体检配置（不在门禁里，#2070）',
  'happo.config.ts': 'Happo 视觉回归配置（试用，#1905；凭据只从环境读）',
  'playwright.config.ts': 'Playwright 端到端配置',
  'playwright.sweep.config.ts': '面板巡检（pnpm sweep:panels）自己的一份 Playwright 配置，不进 test:e2e',
  'vite.config.ts': 'Vite / Vite+ 构建、格式与代码检查配置',
  'vite.workbench.config.ts': '工作台和设计白板的 Vite+ 整包开发入口，独立于生产构建',
  'tsconfig.json': 'TypeScript 项目引用',
  'tsconfig.base.json': 'TypeScript 共用编译选项',
  'index.html': '应用入口页面（Vite）',
  // 包管理
  'package.json': 'pnpm 工作区根包',
  'pnpm-lock.yaml': '依赖锁定文件',
  'pnpm-workspace.yaml': 'pnpm 工作区成员与目录',
  // 源码与内容目录
  design: '设计稿与 token 源',
  docs: '唯一文档树',
  e2e: 'e2e 测试与截图基线',
  factory: '软件工厂（issue-factory）的脚本与配置，脚本按「仓库根/factory」定位所以在根目录（#1496）',
  'agentskills.lock.json':
    'Agentskills 同步的锁文件：钉住工厂与技能副本来自 Agentskills 的哪个提交（agentskills_sync.py）',
  'agentskills.patches': '本仓库对 Agentskills 受管文件的修改，升级时由 agentskills_sync.py 重新打上',
  packages: '行情包与图表包（工作区成员）',
  public: '静态资源（原样发布）',
  scripts: '构建、门禁与运维脚本',
  specs: '订单回报状态机的 TLA+ 规格与模型检查配置（#2911）',
  src: '应用源码',
  templates: '扩展包作者模板（MIT，#2060；以后搬去独立仓库，#2124）',
}

// `-z` 不转义路径：中文与空格文件名原样返回，不会被 git 加引号。
function trackedRootEntries(): Set<string> {
  const out = execFileSync('git', ['ls-files', '-z'], { cwd: repoRoot, encoding: 'utf8' })
  return new Set(
    out
      .split('\0')
      .filter(Boolean)
      .map((p) => p.split('/')[0]),
  )
}

describe('根目录白名单', () => {
  it('根目录的文件与目录都在白名单里（新增条目要先登记）', () => {
    const rootEntries = trackedRootEntries()
    const unexpected = [...rootEntries].filter((name) => !(name in ROOT_WHITELIST)).sort()
    expect(unexpected, '根目录出现了未登记的条目：先在 scripts/root-layout.test.ts 的白名单里加一行并写理由').toEqual(
      [],
    )
  })

  it('白名单里没有已经不存在的条目（删了文件就把它从名单里去掉）', () => {
    const rootEntries = trackedRootEntries()
    const stale = Object.keys(ROOT_WHITELIST)
      .filter((name) => !rootEntries.has(name))
      .sort()
    expect(stale, '白名单里有根目录已不存在的条目').toEqual([])
  })
})
