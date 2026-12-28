// SPDX-License-Identifier: AGPL-3.0-only
// 文档链接检查（`pnpm lint:docs`）：全部 Markdown 里的相对链接与锚点（含中文标题，按 GitHub 的规则）都要指得到。
// 用 remark 的 unified-engine（remark-cli 底下的同一个引擎），不用 remark-cli 本身：它的命令行带监听模式，
// 拉进来的 chokidar → braces 有未修复的安全告警，而这里用不到监听。忽略的路径在 .remarkignore。
import { remark } from 'remark'
import remarkValidateLinks from 'remark-validate-links'
import { engine } from 'unified-engine'

engine(
  {
    processor: remark().use(remarkValidateLinks),
    files: ['.'],
    extensions: ['md'],
    // 只用当前工作树的规则，避免父仓的个人草稿目录规则把嵌套 worktree 整棵忽略。
    ignorePath: '.remarkignore',
    quiet: true,
    frail: true,
    out: false,
    color: process.stderr.isTTY,
  },
  (error, code) => {
    if (error) console.error(error)
    process.exitCode = error ? 1 : code
    if (!error && code === 0) console.log('文档链接检查通过')
  },
)
