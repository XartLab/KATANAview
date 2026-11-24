// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 搬自 DeepSeek Harness 的 packages/boot/plugin-manager/src/install-spec.ts
// （deepseek-ai/deepseek-harness，MIT，提交 39163dd30f703a79079e2d2446545cff3c453738，2026-11-15 读）。
// 改动：只留 parseInstallSpec 与它的错误类型（DSH 用于 pnpm 的安装前检查；pinnedGitOrigin、dependencySpec 等更新相关的没搬）；
// 错误文字译成中文；去掉对 homedir 的依赖。其余判定（pnpm 认的几种写法：git 简写与 URL、tarball、绝对路径、npm 名）照原样。
// 原版权声明：Copyright (c) DeepSeek；MIT 全文见 THIRD_PARTY_NOTICES.md 的「DeepSeek Harness」一节。
import { isAbsolute } from 'node:path'

/** 一个安装写法读出来的形式：git（简写或 URL）、tarball、本地路径、npm 名。 */
export type ParsedInstallSpec =
  | { readonly kind: 'registry'; readonly spec: string; readonly name: string; readonly range?: string }
  | { readonly kind: 'path'; readonly spec: string; readonly path: string }
  | { readonly kind: 'tarball'; readonly spec: string; readonly path?: string; readonly host?: string }
  | { readonly kind: 'git'; readonly spec: string; readonly host: string }

const GIT_SHORTHAND = /^(?:github|gitlab|bitbucket|gist):/i
const GIT_URL = /^git(?:\+[a-z]+)?:\/\/|^git@[^:]+:/i
const HOSTED_REPOSITORY_URL = /^https?:\/\/[^/]+\/[^/]+\/[^/#]+(?:\.git)?(?:#.*)?$/i
const GIT_SHORTHAND_HOSTS: Readonly<Record<string, string>> = {
  github: 'github.com',
  gitlab: 'gitlab.com',
  bitbucket: 'bitbucket.org',
  gist: 'gist.github.com',
}
const TARBALL_SPEC = /\.(?:tgz|tar\.gz)(?:#.*)?$/i
const PACKAGE_NAME = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/
const PACKAGE_NAME_MAX_LENGTH = 214

export class InvalidInstallSpecError extends Error {
  readonly spec: string
  readonly reason: string
  constructor(spec: string, reason: string) {
    super(`${reason}：${spec}`)
    this.name = 'InvalidInstallSpecError'
    this.spec = spec
    this.reason = reason
  }
}

function gitHost(spec: string): string {
  const shorthand = /^([a-z]+):/i.exec(spec)?.[1]?.toLowerCase()
  if (shorthand !== undefined && Object.hasOwn(GIT_SHORTHAND_HOSTS, shorthand))
    return GIT_SHORTHAND_HOSTS[shorthand] as string
  const scp = /^git@([^:]+):/i.exec(spec)?.[1]
  if (scp !== undefined) return scp.toLowerCase()
  return new URL(spec.replace(/^git\+/i, '')).host
}

/** 本地路径必须是绝对的：命令行的工作目录对服务没有意义，相对路径会指到数据目录里面。 */
export function parseInstallSpec(raw: string): ParsedInstallSpec {
  const spec = raw.trim()
  if (spec === '') throw new InvalidInstallSpecError(spec, '安装写法不能为空')
  const path = spec.replace(/^(?:file|link):/, '')
  if (path !== spec || isAbsolute(path)) {
    if (!isAbsolute(path)) throw new InvalidInstallSpecError(spec, '本地路径必须是绝对路径')
    return TARBALL_SPEC.test(path) ? { kind: 'tarball', spec, path } : { kind: 'path', spec, path }
  }
  if (/^\.{1,2}(?:[\\/]|$)/.test(spec)) throw new InvalidInstallSpecError(spec, '本地路径必须是绝对路径')
  const git = GIT_SHORTHAND.test(spec) || GIT_URL.test(spec) || HOSTED_REPOSITORY_URL.test(spec)
  if (git && !TARBALL_SPEC.test(spec)) return { kind: 'git', spec, host: gitHost(spec) }
  if (/^https?:\/\//i.test(spec)) {
    if (TARBALL_SPEC.test(spec)) return { kind: 'tarball', spec, host: new URL(spec).host }
    throw new InvalidInstallSpecError(spec, 'URL 要指向 git 仓库或 tarball')
  }
  const at = spec.indexOf('@', 1)
  const name = at === -1 ? spec : spec.slice(0, at)
  const range = at === -1 ? undefined : spec.slice(at + 1)
  if (name.length > PACKAGE_NAME_MAX_LENGTH || !PACKAGE_NAME.test(name))
    throw new InvalidInstallSpecError(spec, '不是 npm 接受的包名')
  if (range === '') throw new InvalidInstallSpecError(spec, '@ 后面的版本不能为空')
  return range === undefined ? { kind: 'registry', spec, name } : { kind: 'registry', spec, name, range }
}
