# Printer Chat

[![ci](https://github.com/Ch1Ems/dsh-printer-chat/actions/workflows/ci.yml/badge.svg)](https://github.com/Ch1Ems/dsh-printer-chat/actions/workflows/ci.yml)

Printer Chat turns the conversation into paper.

While the plugin is enabled, every finished turn of a main DSH session is laid
out as one small page — your message and the assistant's reply — and sent to a
print queue. The desktop keeps working normally; the sheet is a second copy of
what already happened on screen.

![A printed page: title, time, separator, and the wrapped conversation](detail/preview.png)

## Install

Printer Chat is a DSH bundle: a folder with a `package.json`, a
`cordis.patch.yml` and a host plugin.

1. Clone or download this repository.
2. Install the folder as a bundle, either
   - in the desktop app: **Settings → Plugins → Install bundle**, and pick this
     folder, or
   - from a shell: `dsh plugin --profile <profile> add <absolute-path-to-this-folder>`.
3. Confirm the plugin is enabled on the same Plugins page. The two tools appear
   immediately; no restart of the app is needed.
4. Ask the assistant to set the queue, for example
   *"list the printers and use the Canon one"* (it calls `printer_chat_config`).

To print the turn you are reading, do nothing: the page is submitted when the
turn ends. With the print gate on (the default), that submission is a *stage*:
the sidebar opens with the page on it and waits for「立即打印」— or a short
countdown — before paper moves. The page you see is the page that prints.

## The interface

The plugin now has a place in the app:

- **Settings → 打印 / 打印机**: the master switch, when to print (every turn /
  AI decides / manual only), the queue, paper (A4 / A5 / Letter), font, size,
  margins, line spacing, header and footer, document title, what to include and
  the character cap — with a live paper preview on the right.
- **Sidebar panel「打印对话」**: a pinned panel with the current queue, the last
  print, the same controls and the preview beside them. Move a slider and the
  paper reflows immediately.
- **The gate lives in that panel**: a staged page shows up as a banner with
  「立即打印」/「取消这次打印」and a countdown; the panel also opens by itself
  when a page is staged, so the settings and the preview are always one glance
  away from the paper.
- **Font picker**: the font field lists the families installed on the machine
  and a set of free families downloaded for the preview only (`Noto Sans SC`,
  `Noto Serif SC`, `ZCOOL XiaoWei`, `Ma Shan Zheng`, `Long Cang`,
  `ZCOOL QingKe HuangYou`). Each entry is drawn in its own face; printing still
  needs the family installed on the machine.
- **Printer properties**: a button that opens the Windows driver dialog for the
  effective queue (`rundll32 printui.dll,PrintUIEntry /p /n "<queue>"`).
- **AI decides** (`trigger: "ai"`): a system-prompt section explains when a reply
  is worth paper; the model calls `printer_chat_print_turn` when it is, and skips
  the turn when it is not.

The client bundle loads with the page: after editing `client.js`, reload the UI
(restart the app, or reload in DevTools).

## Compatibility

| Platform | Printing | Preview | Queue list | Font / size / margins |
|---|---|---|---|---|
| Windows 10/11 | Windows spooler via `System.Drawing.Printing` | PNG page image | `Get-Printer`, registry fallback | Yes |
| macOS | CUPS `lp` (text filter) | — | `lpstat` | Queue defaults |
| Linux | CUPS `lp` (text filter) | — | `lpstat` | Queue defaults |

- **macOS / Linux** need the CUPS client tools (`lp`, `lpstat`); they ship with
  macOS and with `cups-client` on most distributions. On that path the text is
  printed by the CUPS text filter at the queue's defaults, so `fontName`,
  `fontSize` and `marginMm` are ignored, and `preview` reports that it needs the
  Windows renderer.
- **Windows** needs no extra install: Windows PowerShell 5.1 and
  `System.Drawing` are part of the OS.
- **DSH**: any current desktop build. The plugin imports only `node:*` builtins,
  because third-party plugins cannot import `@deepseek-ai/*` (those packages live
  inside `app.asar`).

## How it prints

- **One sheet per turn.** The user and assistant text is collected per session
  and printed once the turn's `turn/end` event arrives, so a turn with several
  model steps and tool calls does not produce one page per step.
- **Previewed, then printed.** With `previewBeforePrint`, the page is rendered
  first, the panel opens, and only「立即打印」(or the countdown) submits it to the
  queue. Staging a second page commits the first, so a page is never silently
  replaced.
- **Character wrapping.** On Windows the text is wrapped character by character,
  so Chinese, English and long URLs all stay inside the margins.
- **Main sessions only.** Delegated subagent sessions are skipped; only the
  conversation you are having prints.
- **Offline queues do not lose the job.** The spooler accepts the job; the tool
  result and the log say the queue reports `offline`, so you know the paper comes
  out when the printer is back.
- **Bounded.** A turn is split into several jobs when it exceeds `maxChars`, and
  nothing is printed while DSH is closed — the plugin reacts to live session
  events.

Settings live in `$DSH_HOME/printer-chat.json` (by default
`~/.dsh/printer-chat.json`) and change without a restart through
`printer_chat_config`. The plugin also appends to `printer-chat.log` next to it;
the file is truncated once it outgrows 256 KiB.

## Tools

| Tool | Purpose |
|---|---|
| `printer_print` | Print arbitrary text now. Optional `title`, `printer` (exact queue name) and `preview` (render a PNG page image instead of using paper; Windows only). |
| `printer_chat_print_turn` | Print the last turns of this session through the layout pipeline; the AI trigger uses it. |
| `printer_chat_printer_properties` | Open the Windows printer-properties dialog for a queue (or the effective one). |
| `printer_chat_config` | Read or patch the settings, and list the installed queues with their live status. |

Fields available in `printer_chat_config`:

| Field | Default | Meaning |
|---|---|---|
| `enabled` | `true` | Print finished turns automatically. |
| `printer` | `""` | Exact queue name; empty uses the system default queue. |
| `trigger` | `turn` | `turn` prints every turn, `ai` lets the model decide, `manual` only on request. |
| `previewBeforePrint` | `true` | Stage every page in the sidebar and wait before it prints. |
| `previewSeconds` | `8` | Countdown for a staged page, 0–60; `0` waits for your click. |
| `layout.paper` | `A4` | A4 / A5 / Letter; header and footer align to the real page width. |
| `layout.fontName` | `Microsoft YaHei` | Font used for the page (Windows renderer). |
| `layout.fontSize` | `10.5` | Point size, 6–30 (Windows renderer). |
| `layout.marginMm` | `12` | Margin on every edge, 5–40 mm (Windows renderer). |
| `layout.lineSpacing` | `1.45` | Line-height multiplier, 1.0–2.5. |
| `layout.header` | `true` | Print the page header (title / time / session). |
| `layout.footer` | `true` | Print the page-number footer. |
| `includeUser` | `true` | Print your side of the turn. |
| `includeAssistant` | `true` | Print the assistant's side of the turn. |
| `maxChars` | `8000` | Characters per print job; longer text becomes several sheets. |
| `layout.title` | `DSH 对话打印` | Document title on each page. |
| `debugEvents` | `false` | Append every received session event to `printer-chat-events.log`, for diagnosing why a turn did not print. |

## Verify without paper

The settings page and the sidebar panel show a live simulated preview: drag a
slider or switch paper and the page reflows at once. On Windows, "真实预览"
(`printer_print` with `preview: true`) renders the same layout through the
system renderer to a PNG in `$DSH_HOME/printer-chat-preview/`. Simulation and
printing share `layout.js`; the real preview and the paper share the PowerShell
renderer.

## Troubleshooting

- **A turn did not print.** Check `$DSH_HOME/printer-chat.log` for `turn print
  failed`, and turn on `debugEvents` with `printer_chat_config` to log every
  session event; subagent sessions and turns without any text are skipped by
  design.
- **Wrong queue.** `printer_chat_config` lists queues with their live status; the
  `*` marks the default. Pass the exact name.
- **`lp: command not found` (macOS / Linux).** Install the CUPS client tools
  (`cups-client` on Debian/Ubuntu, `cups` on Fedora).
- **`preview` is rejected.** Previews need the Windows renderer; on the CUPS path
  the queue decides the layout.

## Development

```sh
npm test              # 22 unit tests + 3 CUPS integration tests (3 skipped on Windows)
npm run validate      # manifest, exports, locales, icons, imports
npm pack              # build the installable tarball into dist/
```

The integration tests stub `lp` and `lpstat` on `PATH` and force the CUPS branch
with the `DSH_PRINTER_CHAT_PLATFORM=posix` seam, so the macOS/Linux code path is
exercised on Linux CI; on Windows they are skipped. `node --check lib/index.js`
guards the syntax of the host entry.

Layout:

```
lib/index.js      host plugin: events, tools, web API routes
lib/config.js     defaults, normalization, v1 → v2 migration
lib/layout.js     paper geometry, header/footer, text layout (browser + print)
lib/printers.js   queue enumeration, cache, PowerShell calls
lib/print.js      spooling, PNG preview, printer properties
lib/server.js     /printer-chat/api/* HTTP handling and the token
client.js         settings section and sidebar panel (React)
lib/text.js       pure helpers: sanitize, splitForPrint, messageText, isMainSession
lib/posix.js      pure helpers: lpstat parsing, lp arguments
lib/print.ps1     Windows renderer: wrap, draw, header/footer, spool, PNG preview
lib/printers.ps1  Windows queue enumeration (Get-Printer + registry fallback)
test/*.test.mjs   unit tests and the CUPS integration test
scripts/validate.mjs  bundle manifest checks
locale/*.json     UI names and descriptions (en, zh)
detail/*.md       the detail page shown in the app
.github/workflows/ci.yml  ubuntu/windows/macos × Node 20/22
```

A local reload after editing `lib/*.js` means toggling the plugin off and on in
the Plugins page; the `.ps1` helpers are read fresh on every call.

## License

MIT — see [LICENSE](LICENSE).
