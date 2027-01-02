# 无人机 / 无人车路径规划与动态避障仿真平台

面向工程演示的交互式 2D / 3D 仿真平台，覆盖全局规划、路径平滑、局部动态避障与多机协同。规划内核位于无 UI 依赖的 `src/core/`，数据契约对齐 ROS 2。

在线演示：[https://path-planner-7211.apps.grok.bot](https://path-planner-7211.apps.grok.bot)

## 核心功能

- 4 个场景预设：仓储通道、U 型陷阱（APF vs A* + DWA）、动态障碍、4–6 机交叉口
- 全局规划：A*、Theta*、JPS、RRT*
- 路径平滑：B-Spline / Bezier
- 局部避障：DWA 与 APF 对比
- 虚拟 LiDAR 未知环境探索：360° 扫描、fog-of-war 建图、发现挡路障碍后自动重规划
- 无人机约束：15 / 25 / 35 m 高度层、侧风扰动、电量消耗、低电量自动 RTL、禁飞区升限（按每架飞机的高度分别判断）
- 如实停车：没有无碰撞的局部轨迹时速度为 0，重规划仍无法前进时停下并提示人工接管
- 20 张随机地图 Monte Carlo 压测：报告均值 ± 标准差，随机种子可复现，可导出 JSON / PNG
- 航点导出：ROS 2 JSON（`OccupancyGrid` + `nav_msgs/Path`）、CSV（`seq,x,y,z,yaw,speed`）、MAVLink `QGC WPL 110`（WGS84 经纬度，需填写地图原点）
- AI 高层调度：白名单 JSON 动作；无 API Key 时离线中文兜底；可选 BYOK 密钥仅保存在浏览器 localStorage

## 架构

- `src/core/`：与 UI 解耦的规划、平滑、局部控制、LiDAR、UAV 约束、Monte Carlo 与导出
- 输入：`OccupancyGrid`、`Pose2D` / `AgentState`、`DynamicObstacle[]`、`PlannerConfig`
- 输出：`Waypoint[]`、`VelocityCommand { linearV, angularW }`、`SearchTrace`、`BenchmarkMetrics`
- `src/sim/`：场景与仿真循环
- `src/render/`：Canvas 2D 与 Three.js 三维航迹
- `src/ai/`：中文指令解析、白名单校验与执行
- `src/ui/`：中文测控界面与原理说明
- `build/`：构建时生成离线缓存脚本 `sw.js`

真机对照：`/map` → OccupancyGrid，`/odom` → Pose2D，`/cmd_vel` → VelocityCommand。

## 本地开发

```bash
npm install
npm run dev
npm test
npm run build
```

开发服务器默认 `http://127.0.0.1:43123`。

提交前检查：`npm run lint && npm test && npm run build`。`.github/workflows/ci.yml` 会在 Pull Request 和 `main` 上执行同样的检查。

## 离线使用

- 网页版：联网打开一次后，页面会被缓存，断网后刷新仍可使用。也可用浏览器菜单「安装应用」或「添加到主屏幕」。
- 本机版：`npm run build && npm run preview`，再打开 `http://127.0.0.1:43123`。
- 不能直接双击 `dist/index.html`，浏览器会拦截 `file://` 下的模块脚本。

离线缓存要求 HTTPS 或 `localhost`，用局域网 IP 的 HTTP 地址打开时不会缓存。

## 部署到 GitHub Pages

1. 仓库 Settings → Pages → Build and deployment，Source 选 **GitHub Actions**。
2. 推送到 `main`，或在 Actions 中手动运行「Deploy to GitHub Pages」。
3. 访问 `https://<用户名>.github.io/<仓库名>/`。产物使用相对路径，子路径和自定义域名都能用。

## 用于真机之前

本项目是教学与演示用仿真，尚未在真实机器人、ROS 2、PX4 或 QGroundControl 上验证。

- **坐标**：导出 MAVLink 前，在「约束」页填写地图左下角 (0, 0) 的实测经纬度和 x 轴方位角，导入 QGroundControl 后先核对位置和高度。
- **定位精度**：地图只有 20 m × 12 m，通道约 1 m 宽，普通 GPS 的米级误差不够用。需要 RTK，或用 Offboard 模式配合本地定位；PX4 航点接受半径也要相应调小。
- **途中导出**：重规划后导出的是剩余航段。需要完整任务时，先点「规划路径」再导出。
- **多机**：CSV / MAVLink 航点不含时序，不能直接让多机同时执行；仿真里的避碰依赖时空规划。
- **ROS 2 JSON**：内容与消息结构一致，但需要自己写节点读取并发布。
- **尺寸与动力学**：机器人半径固定为 0.22 m，速度和加速度上限在 `src/core/types.ts`。换成真机参数后要重新测试。
- **电量与风**：只是示意模型，返航阈值是固定百分比，不按离家距离计算。真机必须保留飞控自身的低电量、失联和围栏保护。
- **急停**：首次测试架空车轮或拆下桨叶，并准备遥控器接管。
