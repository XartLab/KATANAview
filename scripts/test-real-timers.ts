// SPDX-License-Identifier: AGPL-3.0-only
import { vi } from 'vite-plus/test'

// shared 那组的测试文件共用一个进程：前一个文件装了假时钟没还原，后一个文件里的 setTimeout 就永远不响，
// 连用例超时都不触发，整路单测一直挂到被 CI 掐断（PR #3905 的 2/3 挂了 15 分钟）。每个文件开跑前都还原成真时钟。
vi.useRealTimers()
