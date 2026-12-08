@echo off
rem ==========================================================================
rem  Finish work: save all changes as a commit, get anything new from GitHub,
rem  then send your changes up to GitHub.
rem  Double-click this at the end of a session on this PC.
rem ==========================================================================
setlocal
cd /d "%~dp0"
title Finish work - %CD%

where git >nul 2>nul || (echo Git is not installed. Get it from https://git-scm.com/download/win & goto :end)
if not exist ".git" (echo This folder is not linked to GitHub yet - see the README / first-push steps. & goto :end)

echo.
echo === Finish work in %CD% ===
echo.

git add -A
git diff --cached --quiet
if errorlevel 1 (
    echo These changes will be saved:
    git status --short
    echo.
    set "MSG="
    set /p "MSG=Describe what you changed (Enter = 'Work on %DATE%'): "
    call :commit
) else (
    echo No new changes to save.
)

echo.
echo Getting anything new from GitHub first...
git pull --rebase
if errorlevel 1 (
    echo.
    echo *** The pull did not finish - probably the same lines were changed here and on GitHub.
    echo *** Your changes are saved locally. Open the folder in GitHub Desktop or VS Code to sort it out,
    echo *** then run this again.
    goto :end
)

echo.
echo Sending to GitHub...
git push
if errorlevel 1 (
    echo.
    echo *** The push failed - check the internet connection and that you are signed in to GitHub.
    goto :end
)

echo.
echo Done - GitHub is up to date:
git log --oneline -3

:end
echo.
pause
exit /b

:commit
if not defined MSG set "MSG=Work on %DATE%"
git commit -q -m "%MSG%"
exit /b
