# Changelog

## 0.3.0 — 2026-12-13

The page is seen before it is printed.

- **Print gate**: with `previewBeforePrint` (default on) every print — a finished
  turn, the AI trigger, `printer_print` — is staged first. The sidebar panel
  opens by itself, shows the exact page that is about to come out, and waits
  for「立即打印」or「取消这次打印」. `previewSeconds` (0–60, default 8) is a
  countdown: 0 waits for the click, otherwise the page is committed when the
  timer runs out. Staged prints are serialized: staging a new page commits the
  previous one, so nothing is lost.
- **Font picker with downloadable previews**: the font field is now a picker.
  It lists installed families (enumerated on the host through
  `System.Drawing.FontFamily`) and a set of free families fetched from jsDelivr
  for the preview (`Noto Sans SC`, `Noto Serif SC`, `ZCOOL XiaoWei`,
  `Ma Shan Zheng`, `Long Cang`, `ZCOOL QingKe HuangYou`), each drawn in its own
  face. The picker says out loud that printing still needs the family installed.
- **Panel shows the settings themselves**: the sidebar exposes the queue, the
  mode, the gate, paper, font, size, margins, spacing, header/footer and title —
  the preview stays beside them, so the layout can be tuned right before the
  page goes out.
- Fixed: PowerShell 5.1 needs a BOM to read the non-ASCII scripts; the `.ps1`
  files are written as UTF-8 with BOM again, so printing no longer fails with
  `TerminatorExpectedAtEndOfString`.
- New host routes: `POST /printer-chat/api/confirm`, `POST /printer-chat/api/cancel`,
  `POST /printer-chat/api/fonts`; `GET /printer-chat/api/state` now carries
  `pending`.

## 0.2.0 — 2026-12-13

The plugin grows an interface.

- **Settings section**「设置 → 打印 / 打印机」: master switch, trigger mode,
  printer queue, paper / font, font size, margins, line spacing, header, footer,
  document title, what to include, character cap, and a live paper preview.
- **Sidebar panel**「打印对话」: a pinned panel that shows the current queue,
  the last print, and the same layout controls with the preview beside them.
- **Layout that can be adjusted and previewed**: A4 / A5 / Letter, line spacing
  `lineSpacing`, page header and footer with page numbers, and the preview is
  drawn from the same `layout.js` that renders the page — move a slider and the
  paper follows.
- **AI decides** (`trigger: "ai"`): the plugin adds a system-prompt section that
  tells the model when a reply is worth paper, and the model calls
  `printer_chat_print_turn` for that turn. `turn` keeps the old every-turn
  behavior; `manual` only prints on request.
- **Printer properties** from the UI (`rundll32 printui.dll,PrintUIEntry
  /p /n "<queue>"`), plus the properties dialog for the effective queue.
- New tools: `printer_chat_print_turn` (the AI trigger), `printer_chat_printer_properties`.
  `printer_print`, `printer_chat_config` stay.
- Config is now nested (`layout.*`) with the old flat keys still accepted;
  v1 files are upgraded on read. New `trigger` field.

## 0.1.0 — 2026-11-15

First public release.

- Print every finished turn of a main DSH session: the user's message and the
  assistant's reply are buffered per session and submitted once `turn/end`
  arrives, one sheet per turn.
- Windows renderer: `System.Drawing.Printing` through Windows PowerShell 5.1,
  character-by-character wrapping, configurable font, size and margins, and a
  PNG preview (`printer_print` with `preview: true`) that uses the same layout
  code as printing.
- macOS / Linux: the same text goes to CUPS through `lp`; queues are listed with
  `lpstat`. Font, size and margins are the queue's text-filter defaults there,
  and preview is Windows-only.
- `printer_print` (print text now, optional title / queue / preview) and
  `printer_chat_config` (read and patch settings, list queues and their status).
- Settings in `$DSH_HOME/printer-chat.json`; one-line log in
  `printer-chat.log`; optional `debugEvents` event log.
- Offline queues are reported instead of failing silently; subagent sessions and
  turns without text are skipped.
- 15 unit tests for wrapping, session selection and CUPS parsing, plus 3 CUPS
  integration tests that run against stubbed `lp`/`lpstat` on macOS and Linux.
