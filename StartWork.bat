@echo off
rem ==========================================================================
rem  Start work: get the latest code from GitHub before making changes.
rem  Double-click this at the start of a session on this PC.
rem ==========================================================================
setlocal
cd /d "%~dp0"
title Start work - %CD%

where git >nul 2>nul || (echo Git is not installed. Get it from https://git-scm.com/download/win & goto :end)
if not exist ".git" (echo This folder is not linked to GitHub yet - see the README / first-push steps. & goto :end)

echo.
echo === Start work in %CD% ===
echo.

rem Warn about changes that were never pushed (e.g. Finish work was not run last time)
git status --porcelain > "%TEMP%\gitstatus.txt"
for %%A in ("%TEMP%\gitstatus.txt") do if %%~zA gtr 0 (
    echo These files have changes that have not been sent to GitHub yet:
    git status --short
    echo.
    echo They will be kept. Run FinishWork.bat when you are done to send them.
    echo.
)

echo Getting the latest version from GitHub...
git pull --rebase --autostash
if errorlevel 1 (
    echo.
    echo *** The pull did not finish - probably the same lines were changed here and on GitHub.
    echo *** Nothing has been lost. Open the folder in GitHub Desktop or VS Code to sort it out,
    echo *** or ask Claude for help with the message above.
    goto :end
)

echo.
echo Up to date. Last few changes:
git log --oneline -5
echo.
echo Ready to work.

:end
echo.
pause
