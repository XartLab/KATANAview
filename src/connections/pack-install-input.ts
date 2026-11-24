// SPDX-License-Identifier: AGPL-3.0-only
// 出处：DeepSeek Harness（deepseek-ai/deepseek-harness，MIT，Copyright (c) 2026 DeepSeek，提交 39163dd）
// packages/client/ui-plugin-manager/src/client/sanitize-install-input.ts，2026-11-15 读；改动：英文注释译成中文，
// 加 `./`、`/`、盘符开头的本地路径识别（我们的安装框收本地路径）。许可证与出处记在 THIRD_PARTY_NOTICES.md。

/**
 * 把安装框里输入的东西分类成能写进日志的短语：npm 包名（加版本）原样留，git 来源与网址、本地路径只留类别，
 * 不把网址里的凭据、本地路径写进日志。
 */
export function sanitizeInstallInput(spec: string): string {
  if (/^(?:@[a-z0-9._-]+\/)?[a-z0-9][a-z0-9._-]*(?:@[a-z0-9.*^~+<>=| -]+)?$/iu.test(spec)) return spec
  if (/^(?:git[+:]|git@|github:|gitlab:|bitbucket:)/iu.test(spec)) return '[git]'
  if (/^[a-z][a-z0-9+.-]*:\/\//iu.test(spec)) return '[url]'
  if (/^(?:\.{0,2}\/|[a-z]:[\\/]|link:|file:)/iu.test(spec)) return '[path]'
  return '[other]'
}
