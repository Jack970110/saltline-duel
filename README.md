# 盐线对决（Saltline Duel）

浏览器 3D 第一人称实时联机枪战游戏（`Three.js + TypeScript + Node.js WebSocket 权威服务端`）。

## 快速启动

```bash
cd /Users/wangjianping/work/Manus/saltline-duel
pnpm dev
```

启动后终端会打印：
- **本机访问地址**：`http://localhost:5173`（可在同一台电脑开两个浏览器窗口立即双人联机体验）
- **局域网联机地址**：`http://<你的Mac局域网IP>:5173`（同一 Wi-Fi 下的另一台电脑直接打开即可加入同局对战）

### 单进程生产模式启动（构建后仅需 1 个端口）

```bash
pnpm build
pnpm start
# 访问 http://localhost:3001 或局域网 http://<你的IP>:3001
```

### 开启模拟网络延迟测试（模拟公网 100ms RTT）

```bash
SIMULATED_LATENCY_MS=100 pnpm dev
```

## 玩法与操作

- **对战模式**：
  - `抢 5 回合决斗（1v1 推荐）`：每回合 45 秒，单命博弈，先赢 5 回合获胜。
  - `10 杀经典死斗（2–4 人）`：阵亡 2.8 秒后在安全出生点复活，先达 10 击杀获胜。
- **中央盐线信标**：每回合开局 12 秒后激活，占领 2.5 秒可获得 `+35` 护盾与 `2.8 秒` 全图雷达脉冲（穿透集装箱显示对手轮廓）。
- **键位**：
  - `WASD` 移动 · `Shift` 冲刺 · `Ctrl / C` 下蹲掩体 · `Space` 跳跃
  - `左键 / F` 开火 · `按住右键 / 按 E 切换` 3D 全息瞄准镜开镜（无外接鼠标使用 Mac 触控板时，推荐按 `E` 切换开镜、单指滑动瞄准、按 `F` 击发）
  - `1 / 2 / Q / 滚轮` 切换脉冲突击步枪（M4-S）与战术霰弹枪（SG-8） · `R` 换弹
  - `H` 随时开关完整操作指引 · `Z / X / V / B` 发送快捷战术短语 · `Esc` 呼出灵敏度/开镜模式/辉光/音量设置面板

## 单人联机陪练机器人（真实 WebSocket 客户端）

在浏览器创建房间拿到 6 位房间码后，新开一个终端执行：

```bash
pnpm bot <房间码> normal   # 支持 easy / normal / hard
```

机器人会以独立网络客户端身份自动进房、准备、抢信标、走位对枪，并在结算后自动投票“再来一局”。

## 自动化测试

```bash
pnpm test:server   # 权威服务端双客户端全流程自动化测试
```

## 后续迁移至公网/云电脑

前端默认连接同源 `/ws`，也可在 `client/public/multiplayer.json` 中配置远程权威服务器地址：

```json
{
  "signalingUrl": "wss://your-game-server.example.com/ws"
}
```
