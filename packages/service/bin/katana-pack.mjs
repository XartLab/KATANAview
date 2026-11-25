#!/usr/bin/env -S node --no-warnings --experimental-strip-types
// SPDX-License-Identifier: AGPL-3.0-only
// `katana-pack` 命令（package.json 的 bin）：转给 src/packs/author-cli.ts 的 main。相对路径按调用者的目录解析（INIT_CWD 或当前目录）。
const { main } = await import('../src/packs/author-cli.ts')
process.exitCode = await main(process.argv.slice(2))
