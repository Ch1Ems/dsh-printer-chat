# Printer Chat — the conversation, on paper

## What this plugin is for

A chat window is easy to skim and easy to forget. Printer Chat gives the
conversation a second body: when a turn finishes, the user's message and the
assistant's reply are laid out on a page and sent to a real printer. The point is
not archiving — it is reading the dialogue away from the screen.

## The interface

The plugin shows up in two places:

- **Settings → 打印 / 打印机**: master switch, trigger (every turn / AI decides /
  manual only), queue, paper, font, size, margins, line spacing, header, footer
  and what to include. On the right, a page preview laid out from the current
  settings, live.
- **Sidebar panel「打印对话」**: a pinned panel where the sliders and the preview
  sit side by side; save without leaving the conversation.
- **The gate**: with `previewBeforePrint`, a page is rendered first and shown as
  a banner in that panel —「立即打印」commits it,「取消这次打印」throws it away,
  and `previewSeconds` is a countdown (0 waits for the click). The panel opens
  by itself when a page is staged, through the shell's `layout` service.
- **Font picker**: installed families are enumerated on the host; a handful of
  free families are fetched from jsDelivr for the preview and drawn in their own
  face. Printing still needs the family installed on the machine, which the
  picker says.

The preview is drawn by `layout.js` in the browser and shares its wrapping, paper
sizes and header/footer with the printed page; "真实预览" on Windows hands the
same text to the PowerShell renderer for a PNG. The 打印机属性 button opens the
driver dialog for the effective queue.

The **AI decides** trigger injects a system-prompt section: the model decides
whether a turn is worth paper and calls `printer_chat_print_turn` when it is.

## The path a turn takes

1. `user/message` arrives in the session log; the plugin keeps the text for that
   session.
2. Every `assistant/message` of the turn appends its text blocks. Tool calls,
   reasoning and streamed fragments are not printed.
3. `turn/end` closes the turn: the collected blocks become one page — `[你]`
   (you) followed by `[DeepSeek]`. With the gate on, the page is *staged*: the
   panel shows it and waits for「立即打印」or the countdown. Only then is it
   submitted to the print queue.
4. On Windows one PowerShell child process renders the text with
   `System.Drawing` and calls `PrintDocument.Print()`. On macOS and Linux the
   text goes to CUPS through `lp`. Prints are serialized, so two turns never
   interleave on the queue.

Subagent sessions are skipped: the page is for the conversation you are having,
not for the internal delegation tree.

## Platforms

| Platform | Renderer | Preview | Queue list |
|---|---|---|---|
| Windows 10/11 | Windows spooler via `System.Drawing.Printing` | PNG page image | `Get-Printer`, registry fallback |
| macOS | CUPS `lp` text filter | — | `lpstat` |
| Linux | CUPS `lp` text filter | — | `lpstat` |

On the CUPS path the queue's text filter decides the wrap and the typeface, so
`fontName`, `fontSize` and `marginMm` apply to the Windows renderer only. The
plugin imports only `node:*` builtins: third-party DSH plugins cannot import
`@deepseek-ai/*`, which is why there is no schemastery config schema and the
settings live in their own JSON file.

## Choosing a printer

`printer_chat_config` lists every queue with its live status (`ready`, `offline`,
`paused`, `out of paper`, …) and lets the queue be changed by exact name. An
empty `printer` field keeps the system default. The settings live in
`$DSH_HOME/printer-chat.json`, so changing the queue does not require a restart.

## Verifying without paper

The layout can be checked before a sheet is committed:

- `printer_print` with `preview: true` renders the page to a PNG under
  `$DSH_HOME/printer-chat-preview/` and returns the path (Windows renderer).
- The same renderer draws the print pages, so the preview is the real wrap: same
  font, same size, same margins, same character-by-character line breaking.

![A rendered page: title, time, separator, and the wrapped conversation text](preview.png)

## Known limits

- **Preview is Windows-only**, because it needs the Windows graphics stack.
- **Plain text only.** Markdown emphasis, tables and code fences are printed as
  typed characters, not formatted.
- **A turn is printed when it ends**, so very long turns arrive as one longer
  sheet (split into several jobs above `maxChars`).
- **Queues that report `offline` still accept the job.** Nothing is lost; the
  paper appears when the printer comes back.
- **No printing for history.** Only live turns print; replaying an old session
  does not reprint it.

## Privacy

Printed sheets are physical copies of the conversation, including anything the
user typed into it. Turning `enabled` off stops all automatic printing at once;
disabling the plugin does the same and also unloads the tools.
