@echo off
chcp 65001 >nul
title 白板服務
setlocal
cd /d "%~dp0"
where node.exe >nul 2>nul
if errorlevel 1 (
  echo 找不到 Node.js。請先確認既有 Node.js 已加入 PATH，再重新開啟。
  echo 本入口不會自動安裝軟體。
  pause
  exit /b 1
)
node.exe "%~dp0scripts\whiteboard-launcher.mjs"
if errorlevel 1 (
  echo.
  echo 啟動失敗。請保留上方原因，排除後再次雙擊「開啟白板」。
  pause
  exit /b 1
)
endlocal
