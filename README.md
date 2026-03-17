# NotebookLite（轻量记事 + 到期重复提醒）

NotebookLite 是一个面向 Windows 的轻量桌面记事/待办提醒工具：本地 JSON 存储、到期桌面置顶提醒、全局快捷键快速呼出，尽量降低内存与存储占用。

## 功能特性
- 新增/编辑记事：标题、内容（可留空）、到期时间、重要程度（高/中/低）、标签
- 智能录入：支持一句话解析时间、优先级、标签、重复提醒；已配置硅基流动后，优先使用 LLM 做结构化解析
- 语音录入入口：在“新增/编辑”弹窗里可直接语音转文字；识别结果会自动回填到智能录入框，再触发智能解析
- 标题定量（全局列表）：可在设置里维护标题列表，并选择“默认标题”；新增记录时会自动带出默认标题，也可从列表选择或手动输入
- 图片附件：每条记录可添加多张图片；保存时图片会复制到数据目录下的 `images/`，并在列表卡片/提醒窗口显示
- 状态视图：`全部 / 进行中 / 已超时 / 已完成`（默认按到期时间升序）
- 今天要完成：默认不显示；点击按钮或快捷键后显示；仅包含“进行中 + 已超时”，且到期（含延迟后生效时间）日期为今天
- 提醒机制：
  - 到期后弹出置顶提醒窗口（可“完成 / 延迟 1 小时 / 隐藏”）
  - 已超时的重复提醒：首次到期必提醒；之后按“全局开关 + 单条开关 + 重复间隔小时”决定是否重复
- 飞书推送（可选）：到期/重复提醒时同步推送到飞书群（群机器人 Webhook，纯通知）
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
- 包含：存储路径、全局重复提醒开关、已完成隐藏时长、飞书推送配置等

### LLM 配置文件
- 硅基流动配置会单独保存在“应用配置目录”里的 `llm.local.json`
- 这个文件由程序在前端设置页自动写入，你不需要手动创建
- 若设置了环境变量 `NOTEBOOK_LLM_CONFIG`，则优先使用该路径
- 项目根目录中的 `llm.local.json` 已写入 `.gitignore`，即使你在开发时手动放了同名文件，也不会被默认提交到 git

提示：建议把 `storage_path` 指到 D/E 盘（例如 `D:\NotebookLite\notes.json`），以减少 C 盘占用。
当你在“设置”里更换存储路径时，应用会自动把旧数据（含 `images/`）迁移到新位置。

## 目录结构
- `src/`：前端（`index.html`, `main.js`, `styles.css`，以及 `reminder.*`）
- `src-tauri/`：后端（Rust + `tauri.conf.json` + `icons/`）

## 使用教程
1. 双击 `NotebookLite.exe` 启动。
2. 点击右下角 `+` 或按 `Ctrl+Alt+A` 打开新增窗口。
3. 第一次使用时，打开“设置”。
4. 在“硅基流动智能解析”区域填写 `API Key`、`Base URL`、模型名，然后点击“保存硅基流动设置”。
5. 如需排查网络或鉴权问题，可点击“测试连接”按钮。
6. 应用会自动把这些内容保存到单独的 `llm.local.json` 配置文件里，下次打开会自动读取。
7. 如果想更快录入，可以先在顶部“智能录入”区域直接输入一句话，再点击“智能识别”。
8. 如果当前环境支持语音识别，也可以点击“语音输入”，说完后会自动转文字并填充到表单。
9. 检查自动识别结果；如需图片，点击“选择图片”可一次选择多张。
10. 点击“保存”。
11. 到期后会弹出提醒窗口；可选择“完成”或“延迟 1 小时”。
12. 需要时点击 `今天` 或按 `Ctrl+Alt+T` 查看“今天要完成”。
13. 在“设置”里可以：
- 修改“存储路径”
- 打开/关闭“全局重复提醒”
- 设置“已完成自动隐藏（小时）”
- 配置飞书 Webhook（开启后到期会推送到手机）
- 配置硅基流动 LLM 智能录入

## 智能录入示例
- `明天下午3点提醒我准备面试题 #面试 高优先级 每2小时提醒`
- `今晚8点交房租 #生活`
- `下周一上午10点开项目例会 #工作 中优先级`
- `明早9点跑步 不重复 #健康`

识别范围：
- 时间：今天、明天、后天、大后天、周几、下周几、`3月18日`、`2026-03-18`、`18:30`、`3点半`、`下午3点`
- 优先级：`高优先级`、`中优先级`、`低优先级`、`重要`、`紧急`、`不急`
- 重复提醒：`每2小时提醒`、`每1天提醒`、`重复提醒`、`不重复`
- 标签：`#面试`、`#工作`、`#生活`

说明：
- 已配置硅基流动时，智能识别优先走 LLM；未配置或请求失败时，会自动退回本地基础解析
- 如果只识别到时间但没写日期，系统会优先安排到“今天”，若今天该时间已过则顺延到“明天”
- 如果只识别到日期但没写具体时刻，默认填 `09:00`
- 智能录入只负责“自动填表”，最终保存前仍然可以手动修改
- 智能录入不会再默认把整句原样塞进“内容”；只有模型明确识别到补充说明时才会填入内容

## 硅基流动配置
- 默认配置文件：应用配置目录中的 `llm.local.json`
- 默认 Base URL：`https://api.siliconflow.cn/v1`
- 默认模型占位：`Qwen/Qwen3.5-4B` (目前免费)
- 智能录入会通过 OpenAI 兼容接口请求：`/chat/completions`
- 对支持思考模式的模型，应用会主动设置 `enable_thinking=false`，避免只返回 `reasoning_content` 而没有最终 `content`
- 推荐做法：直接在软件“设置”页填写并保存，无需手动编辑文件
- 设置页支持“测试连接”，可快速判断当前问题是网络、鉴权还是 Base URL 配置问题
- `API Key`、模型、Base URL 都保存在单独的 `llm.local.json` 中，不写入主 `settings.json`
- 设置页会显示当前使用的 LLM 配置文件路径
- 项目根目录中的 `llm.local.json` 已在 `.gitignore` 中忽略，避免开发时误提交真实 key

示例：
```json
{
  "siliconflow_enabled": true,
  "siliconflow_api_key": "sk-your-api-key",
  "siliconflow_base_url": "https://api.siliconflow.cn/v1",
  "siliconflow_model": "Qwen/Qwen3.5-4B"
}
```

## 语音录入说明
- 语音录入是“智能录入”的一个入口，识别出的文字会自动走同一套解析逻辑
- 若按钮显示为“语音不可用”，说明当前 WebView/系统环境暂不支持该能力；这时仍可正常使用“一句话输入 + 智能识别”
- 语音录入不会在后台持续监听，只有点击按钮后才会开始识别

## 飞书推送配置（群机器人 Webhook，纯通知）
1. 在飞书里进入你要接收提醒的“群聊”。
2. 打开群设置，进入“机器人/群机器人”，添加“自定义机器人”（入口可能随客户端版本略有差异）。
3. 创建成功后复制 Webhook URL（形如 `https://open.feishu.cn/open-apis/bot/v2/hook/...`）。
4. 机器人“安全设置”建议选择“关键词”，关键词填写：`NotebookLite`（本应用发送的消息会包含该词）。
5. 打开 NotebookLite → “设置”：
   - 勾选“开启飞书推送”
   - 粘贴 Webhook URL
   - 点击“保存”

说明：
- 推送触发时机与桌面提醒一致：到期首次必推；之后是否重复取决于全局/单条重复开关与间隔小时。
- Webhook 属于敏感信息，请不要提交到公开仓库或随意转发。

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
