@echo off
REM SPDX-License-Identifier: AGPL-3.0-only
REM Recipe entry (suspend): stop this workspace's orca serve, keep its profile and state.
REM Keep this file ASCII and CRLF; see create.cmd for why.
setlocal
node "%~dp0orca-vm.mjs" suspend
exit /b %ERRORLEVEL%
