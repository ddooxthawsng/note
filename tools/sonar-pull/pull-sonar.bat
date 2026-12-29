@echo off
chcp 65001 >nul
cd /d "%~dp0"

if not exist ".env.sonar" if "%SONAR_TOKEN%"=="" (
  echo [Sonar Tool] Chua thay file .env.sonar hoac bien SONAR_TOKEN.
  echo Hay copy .env.sonar.example thanh .env.sonar va dan User Token vao do.
  echo Dang mo trang tao token tren trinh duyet...
  node sonar-pull.mjs --open-token
  pause
  exit /b 1
)

node sonar-pull.mjs %*
set EXIT_CODE=%ERRORLEVEL%
echo.
if %EXIT_CODE% equ 0 (
  echo [Sonar Tool] Hoan tat! Xem tong hop tai: %~dp0reports\SUMMARY.md
) else (
  echo [Sonar Tool] Co loi xay ra ^(exit code %EXIT_CODE%^).
)
pause
exit /b %EXIT_CODE%
