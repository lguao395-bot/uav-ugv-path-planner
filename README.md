# 无人机 / 无人车路径规划与动态避障仿真平台

面向工程演示的交互式 2D / 3D 仿真平台，覆盖全局规划、路径平滑、局部动态避障与多机协同。规划内核位于无 UI 依赖的 `src/core/`，数据契约对齐 ROS 2。

在线演示：[https://path-planner-7211.apps.grok.bot](https://path-planner-7211.apps.grok.bot)

## 核心功能

- 4 个场景预设：仓储通道、U 型陷阱（APF vs A* + DWA）、动态障碍、4–6 机交叉口
- 全局规划：A*、Theta*、JPS、RRT*
- 路径平滑：B-Spline / Bezier
- 局部避障：DWA 与 APF 对比
- 虚拟 LiDAR 未知环境探索：360° 扫描、fog-of-war 建图、发现挡路障碍后自动重规划
- 无人机约束：15 / 25 / 35 m 高度层、侧风扰动、电量消耗、低电量自动 RTL、禁飞区升限
- 20 张随机地图 Monte Carlo 压测：报告均值 ± 标准差，可导出 JSON / PNG
- 航点导出：ROS 2 JSON（`OccupancyGrid` + `nav_msgs/Path`）、CSV（`seq,x,y,z,yaw,speed`）、MAVLink `QGC WPL 110`
- AI 高层调度：白名单 JSON 动作；无 API Key 时离线中文兜底；可选 BYOK 密钥仅保存在浏览器 localStorage

## 架构

- `src/core/`：与 UI 解耦的规划、平滑、局部控制、LiDAR、UAV 约束、Monte Carlo 与导出
- 输入：`OccupancyGrid`、`Pose2D` / `AgentState`、`DynamicObstacle[]`、`PlannerConfig`
- 输出：`Waypoint[]`、`VelocityCommand { linearV, angularW }`、`SearchTrace`、`BenchmarkMetrics`
- `src/sim/`：场景与仿真循环
- `src/render/`：Canvas 2D 与 Three.js 三维航迹
- `src/ui/`：中文测控界面与原理说明

真机对照：`/map` → OccupancyGrid，`/odom` → Pose2D，`/cmd_vel` → VelocityCommand。

## 本地开发

```bash
npm install
npm run dev
npm test
npm run build
```

开发服务器默认 `http://127.0.0.1:43123`。
