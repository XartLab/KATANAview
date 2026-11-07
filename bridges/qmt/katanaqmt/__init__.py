# SPDX-License-Identifier: AGPL-3.0-only
"""KATANA 的 QMT 桥：Windows 上的一个 Python 进程，用 xtquant 连 miniQMT，把账户状态推给 KATANA 的本机服务，并执行带授权令牌的下单、撤单。"""

PROTOCOL_VERSION = 1
