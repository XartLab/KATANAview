// SPDX-License-Identifier: AGPL-3.0-only
// 运行器进程的环境（#2059，隔离：0006、0029）：不继承服务的环境。服务的环境里有保险箱主密钥、各家 API Key、网关与本机服务的令牌和地址，
// 运行器一样都不许看到。进程拿到的只有两样：
// - MCP SDK 自带的白名单（getDefaultEnvironment：HOME、LOGNAME、PATH、SHELL、TERM、USER；Windows 另有一组系统变量，2026-11-15 读 SDK 1.32.2 的 client/stdio.js，SDK v2 的 @modelcontextprotocol/client/stdio 沿用此导出），
//   StdioClientTransport 在 env 之外自己加；
// - 清单里 env 写的（manifest.ts 已拒绝密钥类与 KATANA_ 开头的名字）。
// 照 DeepSeek Harness 的做法反过来：它从父环境里删密钥类名字（scrubbedParentEnv，黑名单，MIT，提交 39163dd3），这里是白名单，漏过去的名字默认不给。

import type { RunnerEntry } from './manifest.ts'

export const runnerEnv = (entry: Pick<RunnerEntry, 'env'>): Record<string, string> => ({ ...entry.env })
