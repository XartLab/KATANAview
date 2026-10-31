// SPDX-License-Identifier: AGPL-3.0-only
import { i18n } from '@lingui/core'

// 用例在 Node 里直接引入源码里的清单（绘图工具清单）时，名字是现读界面语言的（i18n._）；Node 里没有页面去激活语言，
// 先激活源语言 zh-CN、不带目录：查不到译文就回到代码里写的中文源文，用例拿到的名字跟页面上中文界面一样。
// 要在引入清单的那一行之前引入本文件。
i18n.loadAndActivate({ locale: 'zh-CN', messages: {} })
