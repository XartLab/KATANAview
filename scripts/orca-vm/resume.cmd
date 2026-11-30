@echo off
REM SPDX-License-Identifier: AGPL-3.0-only
REM Recipe entry (resume): start this workspace's orca serve again and print the fresh recipe JSON.
REM Keep this file ASCII and CRLF; see create.cmd for why.
setlocal
node "%~dp0orca-vm.mjs" resume
exit /b %ERRORLEVEL%
