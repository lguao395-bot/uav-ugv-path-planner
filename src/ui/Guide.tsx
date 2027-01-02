interface GuideProps {
  open: boolean;
  onClose: () => void;
}

const SECTIONS: Array<{ title: string; body: string[] }> = [
  {
    title: "先建立直觉：这套系统在解决什么问题",
    body: [
      "路径规划要回答两件事：从当前位姿到目标，全局怎么走；路上突然出现行人、叉车或其他飞机时，局部怎么躲。",
      "本平台把算法全部放在 src/core/，界面只负责画图和发指令。真机上可以把同一套输入输出接到 ROS 2 节点，而不改规划逻辑。",
    ],
  },
  {
    title: "关键术语",
    body: [
      "SLAM：同步定位与建图。机器人一边估计自己在哪，一边把激光/视觉观测写成地图。规划器通常不直接做 SLAM，而是订阅已经建好的地图。",
      "栅格地图 OccupancyGrid：把世界切成小格子，0 表示自由，100 表示占据。对应 ROS 2 话题 /map（nav_msgs/msg/OccupancyGrid）。",
      "位姿 Pose：位置 + 朝向。平面机器人常用 (x, y, θ)。对应 /odom 或 TF 中的 base_link。",
      "ROS 2：机器人操作系统。节点之间用话题通信。规划节点订阅 /map、/odom，发布 /cmd_vel 与 /plan。",
      "PX4 / MAVLink：无人机飞控与通信协议。地面站或机载计算机把航点发给 PX4，飞控负责姿态稳定。本平台的 Waypoint[] 可映射为任务航点。",
    ],
  },
  {
    title: "A* 全局规划",
    body: [
      "A* 在栅格上搜索：每个格子记录已经走了多远 g，以及到终点的估计 h，优先扩展 f = g + w·h 最小的格子。",
      "欧氏距离最贴近直线；曼哈顿只允许横平竖直时更合适；对角（Octile）匹配八连通网格。权重 w>1 会更快但不保证最短。",
      "动画里深一些的绿色是 Open 集（待考察），浅绿色是 Closed 集（已确定）。面试时可单步讲解为什么会绕开货架。",
    ],
  },
  {
    title: "Theta* 与 JPS",
    body: [
      "Theta* 允许任意角度：如果当前点的父节点能直接看见邻居，就改接父节点，路径更直、更短。",
      "JPS（Jump Point Search）在均匀栅格上跳过大量对称中间点，只保留被迫转向的跳点，扩展节点通常少于 A*。",
    ],
  },
  {
    title: "RRT*",
    body: [
      "RRT* 在连续空间随机采样，把新点接到树上，并在邻域内重新选父节点、改线（rewire），路径会逐渐变短。",
      "适合障碍不规则、不想先离散成细栅格的情况。迭代次数和步长可在左侧调节。动画会画出采样点、树生长和改线。",
    ],
  },
  {
    title: "轨迹平滑",
    body: [
      "栅格路径有折角，差速车和无人机跟起来会抖。平台用 B 样条或三次 Bezier 把折线修顺。",
      "平滑后会沿轨迹做碰撞检查；一旦擦到障碍，就退回更保守的折线，避免“好看但撞墙”。打开「显示原始路径」可同屏对比：绿色实线是车辆实际跟踪的轨迹，灰色虚线是搜索得到的原始路径，叠加只影响显示。",
    ],
  },
  {
    title: "DWA 局部避障",
    body: [
      "动态窗口法在加速度允许的范围内采样一批 (v, ω)，向前预测一小段圆弧，按朝向、离障距离、速度和贴合全局路径打分，选最高分执行。",
      "画布上浅绿色是候选弧，深绿色是胜出弧。若所有弧都会碰撞，控制器如实停车，再从当前位姿重新规划；连续多次仍无法前进时停车并提示人工接管，不会强行前进。",
      "速度指令就是 VelocityCommand { linearV, angularW }，对应 /cmd_vel 的 linear.x 与 angular.z。",
    ],
  },
  {
    title: "APF 与局部极小",
    body: [
      "人工势场把目标当成引力、障碍当成斥力，合力方向就是瞬时运动方向。实现简单，但容易在 U 型陷阱里引力和斥力互相抵消。",
      "请加载「狭窄瓶颈与 U 型陷阱」，先用 APF 看机器人钻进 U 口后停滞，再切换 A* + DWA，观察它绕开陷阱到达终点。",
    ],
  },
  {
    title: "多机协同",
    body: [
      "交叉路口场景中，6 台载具同时配送。平台先按优先级做时空 A*：后规划的载具把先规划载具的格子-时间占用当作动态障碍，并允许等待。",
      "执行阶段再用简化 ORCA / 速度障碍做相互让行。右侧显示机间最小距离和碰撞计数，目标是保持 0 碰撞。",
    ],
  },
  {
    title: "AI 高层大脑与经典规划小脑",
    body: [
      "可选的「AI 智能调度」只做高层决策：切换场景、改规划器、加禁行区、启动或返航。它输出白名单 JSON，绝不直接给 /cmd_vel。",
      "没有 API Key 时，内置离线中文解析器仍可演示快捷指令。若你自行填写 OpenAI 兼容接口，密钥只存在浏览器 localStorage，请求由浏览器直连该接口；失败时自动回落到离线兜底。",
    ],
  },
  {
    title: "虚拟激光雷达与未知环境",
    body: [
      "打开「未知环境探索」后，地图先被未知雾覆盖。机体发出 360° 虚拟激光，射线碰到障碍就停下，扫过的格子变成已知空闲或已知障碍。",
      "规划把未知区域暂时当作可通行；一旦新发现的障碍挡住当前航线，底层规划器会从当前位姿重新规划。",
    ],
  },
  {
    title: "无人机约束：高度、侧风与电量",
    body: [
      "多机无人机分配 15 m / 25 m / 35 m 高度层。禁飞区带升限，每架飞机按自己的高度判断，低于或等于升限的不能穿越，更高的可以飞越，三维视图会把高度层分开画出来。",
      "侧风会把机体吹偏，局部控制器做反向补偿。电量随航程、速度和风载下降，低于阈值（默认 20%）时自动返航并给出告警；任务终点和遥测保留。返航找不到路径时会原地停止并提示人工接管。",
    ],
  },
  {
    title: "src/core 如何接到真机",
    body: [
      "订阅 /map 得到 OccupancyGrid，订阅 /odom 得到 Pose2D / AgentState，订阅动态障碍列表（可用检测节点发布）。",
      "「ROS 2 JSON」导出的是与消息同结构的数据，需要自己写一个节点读取并发布，不能直接 ros2 topic pub。全局规划输出 Waypoint[]，可发布为 nav_msgs/Path；局部规划输出 VelocityCommand，填入 geometry_msgs/Twist 后发布 /cmd_vel。",
      "SearchTrace 只用于教学动画和面试讲解，真机闭环可以关掉。BenchmarkMetrics 对应一次规划的长度、耗时、扩展数、曲率与间隙。",
      "无人机侧：在「约束」页填写地图原点的实测经纬度后导出 .waypoints，用 QGroundControl 打开、核对位置和高度，再上传给 PX4。本平台地图只有 20 m × 12 m，普通 GPS 误差可达数米，真机请使用 RTK，或改用 Offboard 模式配合本地定位。也可由机载计算机以 Offboard 模式跟踪；无人车侧：Nav2 的 planner / controller 插件位正好对应这里的全局 / 局部两层。",
    ],
  },
];

export function Guide({ open, onClose }: GuideProps) {
  if (!open) return null;
  return (
    <div className="drawer-backdrop" onClick={onClose} role="presentation">
      <aside className="drawer" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="原理与真机衔接">
        <header>
          <h2>原理与真机衔接</h2>
          <button type="button" className="btn" onClick={onClose}>
            关闭
          </button>
        </header>
        <p className="drawer-lead">面向面试讲解的简明说明。先讲地图和位姿，再讲全局规划、局部避障，最后对照 ROS 2 / PX4。</p>
        {SECTIONS.map((section) => (
          <section key={section.title}>
            <h3>{section.title}</h3>
            {section.body.map((p) => (
              <p key={p}>{p}</p>
            ))}
          </section>
        ))}
      </aside>
    </div>
  );
}
