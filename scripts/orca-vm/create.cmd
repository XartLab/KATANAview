@echo off
REM SPDX-License-Identifier: AGPL-3.0-only
REM Recipe entry (create): Orca runs this with cmd.exe from the repo root.
REM stdout keeps only the recipe JSON; progress and errors go to stderr.
REM Keep this file ASCII: cmd.exe reads batch files in the system code page, so
REM non-ASCII turns into mojibake. CRLF is cmd.exe's canonical line ending.
REM The Chinese explanation lives in orca-vm.mjs.
setlocal
node "%~dp0orca-vm.mjs" create
exit /b %ERRORLEVEL%
