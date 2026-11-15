# 打印对话 — 让对话出现在纸上

## 这个插件用来做什么

聊天窗口适合快速浏览，不适合反复阅读。打印对话给对话第二个载体：一轮结束后，
把用户的问题和助手的回答排版到一页纸上，交给真实打印机。它的目的不是归档，而是
让你离开屏幕也能读这段对话。

## 一轮对话的路径

1. 会话日志里出现 `user/message`，插件记下这一轮的用户文本。
2. 这一轮里每次 `assistant/message` 都把文本块追加进来；工具调用、推理过程、
   流式碎片都不会被打印。
3. `turn/end` 收尾：已收集的文本合并成一页 —— `[你]` 在前，`[DeepSeek]` 在后 ——
   提交给打印队列。
4. Windows 上由一个 PowerShell 子进程用 `System.Drawing` 排版并调用
   `PrintDocument.Print()` 出纸；macOS / Linux 上文本交给 CUPS 的 `lp`。打印任务
   是串行的，两轮对话不会在队列里交错。

子代理会话会被跳过：纸上的内容属于你正在进行的这场对话，而不是内部的委派树。

## 平台支持

| 平台 | 渲染方式 | 预览 | 队列列表 |
|---|---|---|---|
| Windows 10/11 | 后台打印队列 + `System.Drawing.Printing` | PNG 页面图 | `Get-Printer`，注册表兜底 |
| macOS | CUPS `lp` 文本过滤器 | — | `lpstat` |
| Linux | CUPS `lp` 文本过滤器 | — | `lpstat` |

CUPS 路径由队列的文本过滤器决定换行和字体，因此 `fontName`、`fontSize`、
`marginMm` 只对 Windows 渲染器生效。插件只 import `node:*` 内置模块：第三方 DSH
插件无法 import `@deepseek-ai/*`，所以没有 schemastery 配置 schema，设置放在
独立的 JSON 文件里。

## 选择打印机

`printer_chat_config` 会列出所有打印队列及其实时状态（`ready`、`offline`、
`paused`、`out of paper` 等），并可按队列全名切换。`printer` 留空即使用系统默认
队列。设置保存在 `$DSH_HOME/printer-chat.json`，换打印机不需要重启。

## 不用纸也能验证排版

- `printer_print` 传 `preview: true`，会把同样的版面渲染成 PNG，存到
  `$DSH_HOME/printer-chat-preview/` 并返回路径（仅 Windows 渲染器）。
- 预览和正式打印走同一个渲染器：同样的字体、字号、页边距，同样的逐字符换行。

![渲染出的一页：标题、时间、分隔线，以及换行后的对话文本](preview.png)

## 已知限制

- **预览仅限 Windows**：它需要 Windows 图形栈。
- **纯文本**：Markdown 的粗体、表格、代码块按原字符打印，不做排版。
- **一轮结束时才打印**：很长的对话会是一张更长的纸；超过 `maxChars` 会拆成
  多个打印任务。
- **报告 offline 的队列也会收下任务**：不会丢，打印机上线后出纸。
- **不打印历史**：只有实时发生的对话会打印，回放旧会话不会重新出纸。

## 隐私

纸是对话的物理副本，包括你在对话里输入的一切。把 `enabled` 关掉即可停止所有
自动打印；停用插件同样生效，并会卸载两个工具。
