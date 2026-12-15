# 楚河象棋社 · Chuhe Xiangqi Club

一款純 HTML / CSS / JavaScript 與零相依 Node.js 伺服器打造的完整中國象棋網站，支援**人機對戰**、**本機雙人對戰**、**內網（區域網路）開房**與 **Cloudflare Tunnel 外網連線**。

## 啟動方式

### 方式一：內網（同 Wi-Fi／區域網路）多人對戰
1. 首次使用內網對戰時，對 `allow-lan-firewall.bat` 按右鍵 → **以系統管理員身分執行**（僅放行同區網 `LocalSubnet` 的 TCP 3000 埠）。
2. 雙擊 `start-lan.bat`（或執行 `node server.js`），終端機會顯示您的區網網址（例如 `http://192.168.x.x:3000`）。
3. 切換到「內網／線上開房」分頁並點擊「建立內網／線上對戰房」，面板會自動顯示**內網連線網址**，點擊「複製」傳給同 Wi-Fi 的手機或電腦即可立即開局。

### 方式二：外網即時連線（Cloudflare Tunnel）
1. 雙擊 `start-public.bat`（會自動啟動本機伺服器並呼叫系統已安裝的 `cloudflared`）。
2. 複製視窗中出現的 `https://xxxx.trycloudflare.com` 網址開啟網頁，建立房間後即可產生外網 QR Code 分享給朋友即時對戰。

### 方式三：雲端 24 小時免費部署（永久固定網址）
專案已內建 `render.yaml`、`Dockerfile` 與 `/health` 健康檢查端點，無須安裝任何外部 npm 套件：
- **Render（推薦免費方案）**：將本專案上傳至 GitHub → 登入 [Render](https://render.com) → 點選 **New + → Blueprint** → 選擇此儲存庫即可自動辨識 `render.yaml` 並完成部署，取得 `https://chuhe-xiangqi-club.onrender.com` 永久網址（完整支援 WebSocket、留言板與 QR Code）。
- **Railway / Fly.io**：直接連結 GitHub 或以專案內的 `Dockerfile` 部署即可。

### 方式四：離線直接遊玩（人機對戰＋本機雙人）
直接雙擊開啟 `public/index.html` 即可離線遊玩人機對戰與本機雙人模式。

## 執行自動化測試
```bash
npm test
```
