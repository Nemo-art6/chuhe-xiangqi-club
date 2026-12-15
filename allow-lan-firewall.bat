@echo off
chcp 65001 >nul
title 楚河象棋社 · Windows 防火牆內網放行設定

net session >nul 2>&1
if errorlevel 1 (
  echo [需要管理員權限] 請對此檔案按右鍵，選擇「以系統管理員身分執行」。
  pause
  exit /b 1
)

echo 正在新增 Windows 防火牆規則（僅允許同區域網路 LocalSubnet 存取 TCP 3000 埠）...
netsh advfirewall firewall delete rule name="Chuhe Xiangqi Club LAN (TCP 3000)" >nul 2>&1
netsh advfirewall firewall add rule name="Chuhe Xiangqi Club LAN (TCP 3000)" dir=in action=allow protocol=TCP localport=3000 remoteip=LocalSubnet profile=any

if errorlevel 1 (
  echo [失敗] 新增防火牆規則失敗，請檢查 Windows 防火牆服務狀態。
) else (
  echo [成功] 已放行內網連線！同 Wi-Fi／區域網路的手機與電腦現在可以連線了。
)
echo.
pause
