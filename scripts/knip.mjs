// SPDX-License-Identifier: AGPL-3.0-only
// knip 默认用 oxc 的 raw transfer 解析，为此申请一块 6 GiB 的缓冲区。Windows 把它整块计入提交内存，几个工作树同时跑就能把虚拟内存占满（k-atana#4230）。
// 关掉它，检查结果不变，只是慢几秒。开关是环境变量，package.json 脚本里的写法在 cmd 下不通用，所以经这个文件启动。
process.env.KNIP_DISABLE_RAW_TRANSFER = '1'
await import('../node_modules/knip/bin/knip.js')
