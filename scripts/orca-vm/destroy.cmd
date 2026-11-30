@echo off
REM SPDX-License-Identifier: AGPL-3.0-only
REM Recipe entry (destroy): stop this workspace's orca serve and remove its instance directory.
REM Keep this file ASCII and CRLF; see create.cmd for why.
setlocal
node "%~dp0orca-vm.mjs" destroy
exit /b %ERRORLEVEL%
