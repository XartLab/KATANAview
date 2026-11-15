// SPDX-License-Identifier: AGPL-3.0-only
import { simSubject } from './test-support.ts'
import { defineConformanceSuite } from './test-suite.ts'

// 模拟行情过全套数据接口一致性测试（#1620）。模拟市场与现有 Datafeed 不动，sim/standard.ts 是转换层；用例在 sim-subject.ts。
defineConformanceSuite(simSubject)
