# 打印对话（Printer Chat）

[![ci](https://github.com/Ch1Ems/dsh-printer-chat/actions/workflows/ci.yml/badge.svg)](https://github.com/Ch1Ems/dsh-printer-chat/actions/workflows/ci.yml)

把对话打到纸上。

插件启用后，主会话每结束一轮，你说的话和我的回复会排成一页小纸条，送进打印队列。
桌面照常使用，纸面只是屏幕内容的第二份拷贝。

![打印出来的一页：标题、时间、分隔线，以及换行后的对话文本](detail/preview.png)

## 安装

本插件是一个 DSH bundle：一个带 `package.json`、`cordis.patch.yml` 和 Host 插件的目录。

1. 克隆或下载本仓库。
2. 把目录装成 bundle，二选一：
   - 桌面端：**设置 → 插件 → 安装 bundle**，选中这个目录；
   - 命令行：`dsh plugin --profile <profile> add <本目录绝对路径>`。
3. 在插件页确认它已启用。两个工具立刻可用，不需要重启应用。
4. 让我设置队列，例如「列出打印机，用那台 Canon」。

想打印正在读的这轮对话，什么都不用做：这一轮结束时纸就出来了。默认开着「打印前
预览」，所以会先停在侧边栏：纸面就是即将出纸的那一页，点「立即打印」或等倒计时
走完才真正出纸。

## 界面

插件在 DSH 里长出自己的界面，不再只靠工具调用：

- **设置 → 打印 / 打印机**：总开关、什么时候打印（每轮自动 / AI 判断 / 仅手动）、
  打印机队列、纸张（A4 / A5 / Letter）、字体、字号、页边距、行距、页眉页脚、
  文档标题、打印范围与字符上限，右侧跟着一张实时排版的纸面预览。
- **侧边栏「打印对话」**：顶栏图标固定的面板，显示当前队列与上次打印，滑杆和预览
  并排；调一下行距或边距，纸上的换行立刻跟着变。
- **打印闸门就在这个面板里**：暂存的一页会显示成一条横幅（「立即打印」/「取消这次
  打印」+ 倒计时），有页面暂存时面板还会自己打开，设置和预览始终离纸面一步远。
- **字体选择器**：字体一栏列出本机已安装的字体，以及一组只为预览下载的免费字体
  （`Noto Sans SC`、`Noto Serif SC`、`ZCOOL XiaoWei`、`Ma Shan Zheng`、
  `Long Cang`、`ZCOOL QingKe HuangYou`）；每项都用自身字形显示。打印仍需要本机
  安装该字体。
- **打印机属性**：设置里点「打印机属性」直接打开 Windows 驱动对话框（队列名取自
  当前选择），不用再翻控制面板。
- **AI 判断**：选这个模式后，插件在系统提示里注入一段判断规则，模型自己决定这一轮
  是否值得落纸，值得就调用 `printer_chat_print_turn`；不值得就跳过。

界面随页面加载，改完 `client.js` 需要重新加载一次界面（重启应用或开发者工具里刷新）。

## 兼容性

| 平台 | 打印方式 | 预览 | 队列列表 | 字体/字号/边距 |
|---|---|---|---|---|
| Windows 10/11 | 后台打印队列 + `System.Drawing.Printing` | PNG 页面图 | `Get-Printer`，注册表兜底 | 生效 |
| macOS | CUPS `lp`（文本过滤器） | — | `lpstat` | 队列默认值 |
| Linux | CUPS `lp`（文本过滤器） | — | `lpstat` | 队列默认值 |

- **macOS / Linux** 需要 CUPS 客户端工具（`lp`、`lpstat`）：macOS 自带，多数发行版装
  `cups-client`。这条路径由 CUPS 文本过滤器按队列默认值排版，因此 `fontName`、
  `fontSize`、`marginMm` 不起作用，`preview` 会明确提示需要 Windows 渲染器。
- **Windows** 无需额外安装：Windows PowerShell 5.1 与 `System.Drawing` 属于系统组件。
- **DSH**：当前桌面版本即可。插件只 import `node:*` 内置模块 —— 第三方插件无法
  import `@deepseek-ai/*`（官方包都在 `app.asar` 里）。

## 打印机制

- **一轮一张。** 按会话缓存双方文本，收到 `turn/end` 才打印，所以一轮里多次模型
  步骤和工具调用不会各印一张。
- **先预览，再出纸。** 开着 `previewBeforePrint` 时，页面先渲染、面板先打开，
  「立即打印」或倒计时走完才送进队列；再暂存第二页时第一页会先提交，不会被悄悄
  替换。
- **逐字符换行。** Windows 上按字符测量宽度，中文、英文、长链接都不会顶出页边距。
- **只打印主会话。** 委派的子代理会话被跳过，印的只是你和我这一场对话。
- **离线队列不丢任务。** 任务先进入打印队列；工具结果和日志会标注队列 `offline`，
  打印机恢复后纸会出来。
- **有上限。** 超过 `maxChars` 的回合拆成多个任务；DSH 关闭时不打印 —— 插件只对
  实时会话事件作出反应。

设置存在 `$DSH_HOME/printer-chat.json`（默认 `~/.dsh/printer-chat.json`），通过
`printer_chat_config` 即时修改，无需重启。同目录还会追加 `printer-chat.log`，
超过 256 KiB 自动清空。

## 工具

| 工具 | 用途 |
|---|---|
| `printer_print` | 立刻打印任意文本。可选 `title`、`printer`、`preview`（只渲染 PNG，不耗纸；仅 Windows）。 |
| `printer_chat_print_turn` | 把本会话最近几轮对话排版打印；AI 判断模式用它落纸。 |
| `printer_chat_printer_properties` | 打开指定队列（或当前队列）的 Windows 打印机属性对话框。 |
| `printer_chat_config` | 读取或修改设置，并列出队列及其当前状态。 |

`printer_chat_config` 可用字段：

| 字段 | 默认 | 含义 |
|---|---|---|
| `enabled` | `true` | 自动打印每一轮。 |
| `printer` | `""` | 精确队列名；留空用系统默认队列。 |
| `trigger` | `turn` | `turn` 每轮打印、`ai` 由模型判断、`manual` 仅手动。 |
| `previewBeforePrint` | `true` | 每页先在侧边栏暂存，确认后才打印。 |
| `previewSeconds` | `8` | 暂存页的倒计时，0–60；`0` 表示等你点确认。 |
| `layout.paper` | `A4` | A4 / A5 / Letter（页眉页脚按实际纸宽排版）。 |
| `layout.fontName` | `Microsoft YaHei` | 页面字体（Windows 渲染器）。 |
| `layout.fontSize` | `10.5` | 字号，6–30（Windows 渲染器）。 |
| `layout.marginMm` | `12` | 四边页边距，5–40 mm（Windows 渲染器）。 |
| `layout.lineSpacing` | `1.45` | 行距倍数，1.0–2.5。 |
| `layout.header` | `true` | 打印页眉（标题 / 时间 / 会话）。 |
| `layout.footer` | `true` | 打印页脚页码。 |
| `includeUser` | `true` | 打印你说的部分。 |
| `includeAssistant` | `true` | 打印回复的部分。 |
| `maxChars` | `8000` | 单个打印任务的字符上限，超出分成多张。 |
| `layout.title` | `DSH 对话打印` | 每页的文档标题。 |
| `debugEvents` | `false` | 把收到的每个会话事件写进 `printer-chat-events.log`，用于排查某一轮为什么没打印。 |

## 不用纸也能验证排版

设置页和侧边栏的纸面是即时的模拟预览：拖滑杆、换纸张，换行和分页立刻重排。
Windows 上再点「真实预览」，`printer_print` 传 `preview: true`，会用系统渲染器
把同样的版面渲染成 PNG，存到 `$DSH_HOME/printer-chat-preview/`；模拟预览和正式
打印共享 `layout.js` 的排版逻辑，真实预览和出纸共享 PowerShell 渲染器。

## 排查

- **这一轮没打印。** 看 `$DSH_HOME/printer-chat.log` 里的 `turn print failed`；用
  `printer_chat_config` 打开 `debugEvents` 可记录每个会话事件。子代理会话和没有文本
  的回合按设计跳过。
- **队列不对。** `printer_chat_config` 会列出队列和当前状态，`*` 是默认队列；传精确
  名称即可。
- **macOS / Linux 报 `lp: command not found`。** 安装 CUPS 客户端工具
  （Debian/Ubuntu 为 `cups-client`，Fedora 为 `cups`）。
- **`preview` 被拒绝。** 预览需要 Windows 渲染器；CUPS 路径的版面由队列决定。

## 开发

```sh
npm test              # 21 个单元测试 + 3 个 CUPS 集成测试（3 个在 Windows 上跳过）
npm run validate      # 清单、exports、本地化、图标、import 检查
npm pack              # 生成可安装的 tgz 到 dist/
```

集成测试在 `PATH` 上放 `lp` / `lpstat` 桩，并用 `DSH_PRINTER_CHAT_PLATFORM=posix`
测试缝强制走 CUPS 分支——因此 Linux CI 上能跑到 macOS/Linux 那条代码路径，Windows
上这三个用例跳过。`node --check lib/index.js` 负责 Host 入口的语法。

目录：

```
lib/index.js      Host 插件：事件接线、工具、Web API 路由
lib/config.js     配置默认值、规范化与 v1 → v2 迁移
lib/layout.js     纸张几何、页眉页脚、文本排版（浏览器与打印共用）
lib/printers.js   队列枚举、缓存、PowerShell 调用
lib/print.js      送队列、PNG 预览、打开打印机属性
lib/server.js     /printer-chat/api/* 的 HTTP 处理与 token
client.js         设置页与侧边栏面板（React）
lib/text.js       纯函数：sanitize、splitForPrint、messageText、isMainSession
lib/posix.js      纯函数：lpstat 解析、lp 参数
lib/print.ps1     Windows 渲染器：换行、绘制、页眉页脚、送队列、PNG 预览
lib/printers.ps1  Windows 队列枚举（Get-Printer + 注册表兜底）
test/*.test.mjs   单元测试与 CUPS 集成测试
scripts/validate.mjs  清单校验
locale/*.json     界面名称与描述（en、zh）
detail/*.md       应用内的详情页
.github/workflows/ci.yml  ubuntu/windows/macos × Node 20/22
```

改完 `lib/*.js` 要在插件页把插件关掉再打开才会重新加载；`.ps1` 每次调用现读。

## 许可

MIT，见 [LICENSE](LICENSE)。
