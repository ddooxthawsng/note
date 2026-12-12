@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
set "PATH=%USERPROFILE%\.cargo\bin;%PATH%"

echo [1/4] Building frontend (tsc + vite)...
call npm.cmd run build
if errorlevel 1 goto :fail

echo.
choice /C YN /N /M "[2/4] Deploy Cloudflare Worker + Pages luon khong? [Y/N]: "
if errorlevel 2 goto :git_step

echo Deploying Cloudflare Worker API...
pushd cloudflare
call .\node_modules\.bin\wrangler.cmd deploy
if errorlevel 1 (
    popd
    goto :fail
)
popd

echo Deploying Cloudflare Pages (dist)...
call .\cloudflare\node_modules\.bin\wrangler.cmd pages deploy dist --project-name thangdo-note --branch main
if errorlevel 1 goto :fail

:git_step
echo.
echo [3/4] Checking Git status...
git status -s

set "HAS_CHANGES="
for /f "delims=" %%i in ('git status --porcelain') do set "HAS_CHANGES=1"
if not defined HAS_CHANGES (
    echo Khong co thay doi nao de commit. Chuyen sang push...
    goto :push_step
)

set "COMMIT_MSG=%~1"
if not defined COMMIT_MSG set /p "COMMIT_MSG=Nhap commit message (Enter = chore: build and sync): "
if not defined COMMIT_MSG set "COMMIT_MSG=chore: build and sync"

git add -A
if errorlevel 1 goto :fail

git commit -m "%COMMIT_MSG%"
if errorlevel 1 goto :fail

:push_step
echo.
echo [4/4] Pushing to origin...
set "BRANCH="
for /f "delims=" %%b in ('git branch --show-current') do set "BRANCH=%%b"
if not defined BRANCH set "BRANCH=main"

git push origin "%BRANCH%"
if errorlevel 1 goto :fail

echo.
echo === HOAN TAT ===
pause
exit /b 0

:fail
set "ERR=%errorlevel%"
echo.
echo [LOI] Qua trinh dung lai do co loi (exit code %ERR%).
pause
exit /b %ERR%
