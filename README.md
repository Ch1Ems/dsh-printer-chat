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
turn ends.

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
| `printer_chat_config` | Read or patch the settings, and list the installed queues with their live status. |

Fields available in `printer_chat_config`:

| Field | Default | Meaning |
|---|---|---|
| `enabled` | `true` | Print finished turns automatically. |
| `printer` | `""` | Exact queue name; empty uses the system default queue. |
| `fontName` | `Microsoft YaHei` | Font used for the page (Windows renderer). |
| `fontSize` | `10.5` | Point size, 6–30 (Windows renderer). |
| `marginMm` | `12` | Margin on every edge, 5–40 mm (Windows renderer). |
| `includeUser` | `true` | Print your side of the turn. |
| `includeAssistant` | `true` | Print the assistant's side of the turn. |
| `maxChars` | `8000` | Characters per print job; longer text becomes several sheets. |
| `title` | `DSH 对话打印` | Document title on each page. |
| `debugEvents` | `false` | Append every received session event to `printer-chat-events.log`, for diagnosing why a turn did not print. |

## Verify without paper

On Windows, `printer_print` with `preview: true` renders the exact page layout to
a PNG in `$DSH_HOME/printer-chat-preview/` and returns the path. The same
renderer draws the print pages, so the preview is the real wrap: same font, same
size, same margins, same line breaking.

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
npm test              # 15 unit tests + 3 CUPS integration tests
npm run validate      # manifest, exports, locales, icons, imports
npm pack              # build the installable tarball into dist/
```

The integration tests stub `lp` and `lpstat` on `PATH` and force the CUPS branch
with the `DSH_PRINTER_CHAT_PLATFORM=posix` seam, so the macOS/Linux code path is
exercised on Linux CI; on Windows they are skipped. `node --check lib/index.js`
guards the syntax of the host entry.

Layout:

```
lib/index.js      host plugin: event wiring, tools, settings
lib/text.js       pure helpers: sanitize, splitForPrint, messageText, isMainSession
lib/posix.js      pure helpers: lpstat parsing, lp arguments
lib/print.ps1     Windows renderer: wrap, draw, spool, PNG preview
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
