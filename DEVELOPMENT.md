# 星布谷地 · 布局规划器 — 开发文档

> 本文面向开发者：构建、测试、打包与目录结构。**玩家使用说明见 [README.md](README.md)。**

作物田布局的概率规划工具：在一整块网格上排布作物，实时给出每格丰硕 / 奇异概率与果王候选窗口，并指出哪些摆法会白白浪费材料。

**当前状态（2026-12-10）**：M0–M6 关键路径全部完成（规则引擎、画布编辑、评分校验、自动布局、桌面能力、打包），**284 个单测全过、typecheck / build / CDP 实测通过**，已产出 portable + zip 安装包。原型 v0.14 冻结在 tag `proto-0.14`。作物数据已支持外置覆盖，改自己的 `crops.json` 后重启或点菜单重载即生效。画布尺寸与窗口尺寸已解耦：**缩窗口不会丢任何作物**，超出可视区用中键平移或顶栏「适应」查看。
唯一剩余的是 **M7 花卉布局（9 项，后置可选）**——文档定的触发条件是「真实用下来确实需要花田」，开工前需产品拍板；分期约束三条已提前满足。顶部「花田」Tab 当前**灰显不可选中**（点击只提示后续开放），`scenes.flower` 存档结构与切换逻辑仍保留，M7 翻开 `src/core/types.ts` 的 `FLOWER_TAB_ENABLED` 即可解灰。

## 怎么跑

```bash
npm install
npm run dev        # 起窗口 + 热更新
npm run typecheck  # tsc --noEmit（TS 5 strict + noUncheckedIndexedAccess）
npm test           # vitest（core 纯函数 + store + 存档 + 求解器，272 用例）
npm run build      # 输出 out/，可 electron 直接加载
npm run dist       # 打包 portable + zip 到 release/
```

**本机注意**：如果窗口起不来、报 `Cannot read properties of undefined (reading 'setPath')`，说明 shell 里带着 `ELECTRON_RUN_AS_NODE=1`（Electron 会当成纯 Node 跑）。用下面这条启动：

```bash
env -u ELECTRON_RUN_AS_NODE npm run dev
```

## 目录

```
electron/       主进程（文件 I/O、窗口）+ preload（白名单桥）
src/core/       规则引擎：纯函数、零依赖、不碰 DOM 与 fs（判定逻辑只许写在这里）
                 另含 solver.ts 自动布局求解器、templates.ts 模板印章
src/components/ 组件：只读状态 + 派发动作，不写规则
src/state/      Zustand store（immer patches 撤销）+ 自动存档 / 文件 I/O / 方案库
data/           crops.json（内置数据，同时随包外置到 resources/data/，改它不必重新打包）
assets/crops/   12 张作物图标，文件名 = id
build/          icon.ico 应用图标（打包资源，要入库）
tests/          core / store / 存档 / 求解器的单测
docs/           技术方案、任务清单、规则文档、黄金样本
```

## 存档位置

`%APPDATA%\XbgdFieldPlan\data\`（目录名 ASCII，发布后不可改）。产品名仍显示为「星布谷地布局规划器」。

## 自定义作物数据

首次启动会在上面这个目录生成 `crops.json` 模板（**空补丁**，不是内置 12 条的副本）。点「文件 ▾ → 编辑作物数据（外置 JSON）…」可直接用系统编辑器打开它。

- 在 `crops` 数组里写**完整条目**（字段照程序目录 `data/crops.json`）即可新增或覆盖作物；内置作物不必复制进来。
- 要删内置作物，把 `id` 写进 `removed`；只从文件里删掉条目不算删除。
- 保存后点「重新载入作物数据」立刻生效，**重启软件也会自动加载**。
- 优先级：用户目录 `crops.json` > 程序目录 `resources/data/crops.json` > 内置数据；按 `id` 逐条合并，坏掉的一层只丢该层并提示，内置数据始终兜底。
- 新作物会自动出现在调色板、自动布局目标列表和印章选作物弹窗里，不用改代码。

## 刻意不做的事

| 不做 | 原因 |
|---|---|
| 导出图片 | 个人规划工具，分享走系统截图；导出图会让代码多出一整套离屏重画逻辑 |
| 花卉布局（一期） | 杂交是另一套判定模型，后置为 M7；但 `scenes.flower` 的空网格从第一天就存在，避免以后改存档 |
| 价格 / 收益 / 星级 | 单价随市场波动，算不准的数字比没有更伤信任 |
| 等级 / 肥料 | 不建模，但**必须在界面上声明前提**「按满级、课题已达成、未施肥估算」 |
| 服务端 / 账号 | 纯本地工具，不监听任何端口 |

## 分发

只发 portable + zip，不做 NSIS。exe **未签名**，首次运行 Windows 会拦：点「更多信息 → 仍要运行」。README 与下载页都要写这句，别等人来问。

### 打包内容（只带必要文件）

`electron-builder.yml` 用**白名单**收文件，asar 内只有 `out/**`（main / preload / 已打包的 renderer bundle）与 `package.json`，共 10 个文件：

- **不收 `node_modules`**：渲染层已由 Vite 打成单个 bundle，主进程与 preload 只 `require('electron')` 和 `node:*`，运行时不加载任何 npm 包。electron-builder 默认会把 `dependencies` 整包塞进 asar（含 `.ts` 源码、`.map`、development 版 js），已用 `!node_modules/**` 显式排除。
- **外置资源只收两类**：`data/crops.json` 与 `assets/crops/*.png`，经 `extraResources` 放到 `resources/` 不进 asar，改数据不用重新打包；`.gitkeep` 等占位文件不进包。

### 国内镜像

仓库根目录的 `.npmrc` 把 npm registry、Electron 与 electron-builder 二进制（含 `winCodeSign`、`nsis`）指向 npmmirror（阿里云）CDN。打包时默认从 GitHub 下载这些资源，国内网络容易长时间挂起；切回官方源只需删除 `.npmrc`。

若旧产物目录被系统句柄占用导致打包报删除失败，可指定一个全新的输出目录：

```bash
npx electron-builder -c.directories.output=release-cn
```

## 文档

- `docs/技术方案与任务规划.md` —— 方案与技术决策（含决策记录、风险表）
- `docs/任务清单.md` —— M0–M7 任务与当前进度
- `docs/星布谷地种植规则.md` —— 游戏规则原始整理
- `docs/golden/proto-0.14/` —— 黄金样本与指纹（正式版每做完一块拿它比对）

## 配图清单（发布前替换）

README 里的 `<!-- 图片占位 N：… -->` 都是 HTML 注释，在 GitHub 页面上**不可见**，等于给截图留了空位。发布前搜索「图片占位」，把注释整行替换成 `![说明](图片路径)` 即可。建议放在仓库 `docs/images/` 下：

| 编号 | 建议截图内容 | 建议文件名 |
|---|---|---|
| 1 | 主界面全景，含一张排好作物的画布 | `docs/images/main.png` |
| 2 | 界面分区标注：顶栏 / 左栏 / 画布 / 右栏 | `docs/images/layout.png` |
| 3 | 自动布局弹窗，展示三档目标模式与预览 | `docs/images/auto-layout.png` |
| 4 | 方案库浮层，含已保存的方案列表 | `docs/images/plans.png` |
| 5 | 「文件 ▾」菜单展开 | `docs/images/file-menu.png` |
| 6 | 新增作物后调色板多出一个品种 | `docs/images/custom-crop.png` |
