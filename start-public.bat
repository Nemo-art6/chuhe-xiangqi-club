@echo off
chcp 65001 >nul
title 楚河象棋社 · 外網連線（Cloudflare Tunnel 一鍵啟動）
cd /d "%~dp0"

echo ============================================================
echo   楚河象棋社 · Chuhe Xiangqi Club 外網連線啟動中
echo ============================================================
echo.
echo [1/2] 啟動本機象棋伺服器（埠號 3000）...
start "Chuhe Xiangqi Server" /min cmd /c "node server.js"
timeout /t 2 /nobreak >nul

echo [2/2] 建立免費 HTTPS 外網通道（支援 WebSocket）...
where cloudflared >nul 2>nul
if not errorlevel 1 (
  echo 正在使用 Cloudflare Tunnel 建立外網網址...
  cloudflared tunnel --url http://localhost:3000 --protocol http2
  echo.
  echo Cloudflare Tunnel 已結束，改用 localhost.run SSH 備援通道...
  echo.
)

ssh -T -o StrictHostKeyChecking=accept-new -o ServerAliveInterval=30 -R 80:localhost:3000 nokey@localhost.run
pause
