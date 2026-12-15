@echo off
chcp 65001 >nul
title 楚河象棋社 · 內網（區域網路）對戰伺服器
cd /d "%~dp0"
echo ============================================================
echo   楚河象棋社 · Chuhe Xiangqi Club（內網／區網專用模式）
echo ============================================================
echo.
echo 提示：若同一個 Wi-Fi／區網的手機或電腦連不上，請先右鍵
echo 「allow-lan-firewall.bat」→「以系統管理員身分執行」放行 3000 埠。
echo.
start "" http://localhost:3000
node server.js
pause
