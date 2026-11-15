# Changelog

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
