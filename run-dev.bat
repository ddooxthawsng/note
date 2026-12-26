@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
set "PATH=%USERPROFILE%\.cargo\bin;%PATH%"

if not exist "node_modules" goto :install_root
goto :check_api

:install_root
echo [1/2] Installing npm dependencies...
call npm.cmd install
if errorlevel 1 goto :fail

:check_api
if /I "%~1"=="--local-api" goto :start_local_api
echo [API] Using VITE_API_BASE_URL from .env.local - pass --local-api to start local Wrangler.
goto :start_vite

:start_local_api
echo [API] Starting local Cloudflare Worker on http://127.0.0.1:8787 (health: /api/health) ...
if exist "cloudflare\node_modules" goto :launch_wrangler
echo Installing cloudflare dependencies...
pushd cloudflare
call npm.cmd install
if errorlevel 1 goto :fail_popd
popd

:launch_wrangler
start "tool-note-api" cmd /k "cd /d ""%~dp0cloudflare"" && .\node_modules\.bin\wrangler.cmd dev"

:start_vite
echo.
echo [DEV] Starting Vite dev server...
echo   - App:          http://localhost:5173
echo   - Skills Vault: http://localhost:5173/tools/skills
echo   - Static Index: http://localhost:5173/skills/INDEX.md
echo.

call npm.cmd run dev
if errorlevel 1 goto :fail
exit /b 0

:fail_popd
popd

:fail
set "ERR=%errorlevel%"
echo.
echo [LOI] Khong the chay dev server (exit code %ERR%).
pause
exit /b %ERR%
