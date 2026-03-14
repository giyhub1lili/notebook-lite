# NotebookLite（轻量记事 + 到期重复提醒）

NotebookLite 是一个面向 Windows 的轻量桌面记事/待办提醒工具：本地 JSON 存储、到期桌面置顶提醒、全局快捷键快速呼出，尽量降低内存与存储占用。

## 功能特性
- 新增/编辑记事：标题、内容、到期时间、重要程度（高/中/低）、标签
- 状态视图：`全部 / 进行中 / 已超时 / 已完成`（默认按到期时间升序）
- 今天要完成：默认不显示；点击按钮或快捷键后显示；仅包含“进行中 + 已超时”，且到期（含延迟后生效时间）日期为今天
- 提醒机制：
  - 到期后弹出置顶提醒窗口（可“完成 / 延迟 1 小时 / 隐藏”）
  - 已超时的重复提醒：首次到期必提醒；之后按“全局开关 + 单条开关 + 重复间隔小时”决定是否重复
- 已完成自动隐藏（仅隐藏显示，不删除文件数据）：可设置“完成后 N 小时不再显示”
- 轻量实现：前端原生 HTML/CSS/JS；后端 Rust（Tauri v1）

## 快捷键
- `Ctrl+Alt+N`：主窗口 显示/隐藏
- `Ctrl+Alt+A`：打开“新增/编辑”弹窗
- `Ctrl+Alt+T`：切换“今天要完成”视图（会先拉起主窗口）

## 数据存储与文件位置
### 记事数据（notes）
- 默认优先使用配置里的 `storage_path`
- 若 `storage_path` 不可写，会自动回退到“应用配置目录”的 `notes.json`

### 配置文件（settings）
- `settings.json` 位于“应用配置目录”
- 包含：存储路径、全局重复提醒开关、已完成隐藏时长等

提示：建议把 `storage_path` 指到 D/E 盘（例如 `D:\NotebookLite\notes.json`），以减少 C 盘占用。

## 目录结构
- `src/`：前端（`index.html`, `main.js`, `styles.css`，以及 `reminder.*`）
- `src-tauri/`：后端（Rust + `tauri.conf.json` + `icons/`）

## 使用教程（普通用户）
1. 双击 `NotebookLite.exe` 启动。
2. 点击右下角 `+` 或按 `Ctrl+Alt+A` 打开新增窗口。
3. 填写内容与到期时间，点击“保存”。
4. 到期后会弹出提醒窗口；可选择“完成”或“延迟 1 小时”。
5. 需要时点击 `今天` 或按 `Ctrl+Alt+T` 查看“今天要完成”。
6. 在“设置”里可以：
   - 修改“存储路径”
   - 打开/关闭“全局重复提醒”
   - 设置“已完成自动隐藏（小时）”

## 开发与编译（Windows）
### 前置条件
- Node.js（建议 18+）
- Rust（通过 rustup 安装 stable 工具链）
- Visual Studio Build Tools（包含 MSVC C++ 工具链）
- Windows 10/11 SDK（用于 `kernel32.lib` 等系统库）

### 安装依赖
```bash
npm install
```

### 开发模式
在“VS Developer Command Prompt”环境下运行（确保 `link.exe`、Windows SDK 环境变量就绪）：
```bat
cd /d f:\record\notebook-lite
cmd /v:on /c ""D:\VSBuildTools\Common7\Tools\VsDevCmd.bat" -arch=amd64 -host_arch=amd64 && npm run dev"
```

### 构建便携版 exe（推荐）
构建不打 MSI/NSIS 安装包（更轻、更少权限/占用）：
```bat
cd /d f:\record\notebook-lite
cmd /v:on /c ""D:\VSBuildTools\Common7\Tools\VsDevCmd.bat" -arch=amd64 -host_arch=amd64 && npm run build -- --bundles none"
```

输出位置：
- 默认：`src-tauri\target\release\NotebookLite.exe`
- 如果你设置了 `CARGO_TARGET_DIR`：`%CARGO_TARGET_DIR%\release\NotebookLite.exe`（例如 `D:\Rust\target\release\NotebookLite.exe`）

注意：构建前请先关闭正在运行的 `NotebookLite.exe`，否则可能出现“拒绝访问/无法重命名”。

## 常见问题
- `link.exe not found`：未安装/未进入 MSVC 开发环境；请用 `VsDevCmd.bat` 启动后再跑 `npm run dev/build`
- `LNK1181: cannot open input file 'kernel32.lib'`：Windows SDK 未正确安装或环境变量未生效
- `Tauri API 不可用`：不要用浏览器直接打开 `src/index.html`；必须运行 `NotebookLite.exe`
- 构建时报“拒绝访问”重命名 exe：先结束正在运行的 `NotebookLite.exe` 再构建

