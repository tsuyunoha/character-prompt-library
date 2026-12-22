@echo off
chcp 65001 >nul
cd /d "%~dp0Program"
if not exist node_modules call npm install
if errorlevel 1 (
  pause
  exit /b 1
)
call npm approve-scripts electron --no-allow-scripts-pin
if errorlevel 1 (
  pause
  exit /b 1
)
rem 清掉舊版腳本留下的重複 Electron 副本
for /d %%D in ("node_modules\electron\runtime-*") do rd /s /q "%%D"
if exist "node_modules\electron\runtime-path.txt" del "node_modules\electron\runtime-path.txt"
if not exist "node_modules\electron\dist\electron.exe" call npm rebuild electron --foreground-scripts
if errorlevel 1 (
  echo Electron runtime download failed. Check your network connection and try again.
  pause
  exit /b 1
)
if not exist "node_modules\electron\dist\electron.exe" powershell -NoProfile -ExecutionPolicy Bypass -File "%CD%\repair-electron.ps1"
if errorlevel 1 (
  echo Electron runtime extraction failed. Keep this window open and copy the error above.
  pause
  exit /b 1
)
call npm run dist
if errorlevel 1 (
  echo Packaging failed. Keep this window open and copy the full error to support.
  pause
  exit /b 1
)
if not exist "..\Release\character-prompt-library\Program\character-prompt-library-runtime.exe" (
  echo Build reported success but the Program folder was not created.
  pause
  exit /b 1
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%CD%\create-release-zip.ps1" -ReleasePath "%CD%\..\Release\character-prompt-library"
if errorlevel 1 (
  echo Could not create the upload ZIP. Keep this window open and copy the error above.
  pause
  exit /b 1
)
echo Build complete: ..\Release\character-prompt-library\character-prompt-library.exe
echo Upload ZIP: ..\Release\character-prompt-library-windows-x64.zip
pause
