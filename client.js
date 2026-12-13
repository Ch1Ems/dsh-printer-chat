/**
 * dsh-printer-chat — client half.
 *
 * Two seats:
 *   - `settings.section` : a full "打印" settings page (switch, trigger mode,
 *     printer picker with the Windows properties dialog, layout controls and a
 *     live page preview);
 *   - `main` + `sidebar.panellist` : the same page as a sidebar panel, so the
 *     switch and the layout preview are one click away while chatting.
 *
 * Fail-open discipline: every host call resolves `{ ok:false, error }` instead
 * of throwing, and the panel keeps rendering the last good state when the host
 * is unreachable. Only `react` is required from the browser module table; all
 * colours come from `--dsw-*` theme tokens.
 */
window.__ModuleLoader__.load({
  id: 'dsh-printer-chat',
  factory: function (require) {
    var React = require('react')
    var h = React.createElement

    var PACKAGE_ID = 'dsh-printer-chat'
    var API_ROOT = 'printer-chat/api/'
    var PANEL_ID = 'printer-chat'
    var SETTINGS_ID = 'printer-chat-settings'
    var SETTINGS_ORDER = 84
    var TOKEN_HEADER = 'x-printer-chat-token'
    var PAPER = {
      A4: { widthMm: 210, heightMm: 297 },
      A5: { widthMm: 148, heightMm: 210 },
      Letter: { widthMm: 215.9, heightMm: 279.4 },
    }
    var FONT_CHOICES = ['Microsoft YaHei', 'DengXian', 'SimSun', 'SimHei', 'KaiTi', 'Consolas', 'Segoe UI']

    /**
     * Fonts the panel can fetch for the preview. They are drawn in the browser
     * through @font-face only: printing still needs the family installed on the
     * machine, which the picker says out loud. jsDelivr mirrors Fontsource, and
     * every failure path is a message, never a thrown error.
     */
    var WEB_FONTS = [
      { name: 'Noto Sans SC', note: '思源黑体', url: 'https://cdn.jsdelivr.net/npm/@fontsource/noto-sans-sc@5.0.20/files/noto-sans-sc-chinese-simplified-400-normal.woff2' },
      { name: 'Noto Serif SC', note: '思源宋体', url: 'https://cdn.jsdelivr.net/npm/@fontsource/noto-serif-sc@5.0.20/files/noto-serif-sc-chinese-simplified-400-normal.woff2' },
      { name: 'ZCOOL XiaoWei', note: '站酷小薇', url: 'https://cdn.jsdelivr.net/npm/@fontsource/zcool-xiaowei@5.0.0/files/zcool-xiaowei-chinese-simplified-400-normal.woff2' },
      { name: 'Ma Shan Zheng', note: '马善政楷书', url: 'https://cdn.jsdelivr.net/npm/@fontsource/ma-shan-zheng@5.0.0/files/ma-shan-zheng-chinese-simplified-400-normal.woff2' },
      { name: 'Long Cang', note: '龙藏体', url: 'https://cdn.jsdelivr.net/npm/@fontsource/long-cang@5.0.0/files/long-cang-chinese-simplified-400-normal.woff2' },
      { name: 'ZCOOL QingKe HuangYou', note: '站酷庆科黄油体', url: 'https://cdn.jsdelivr.net/npm/@fontsource/zcool-qingke-huangyou@5.0.0/files/zcool-qingke-huangyou-chinese-simplified-400-normal.woff2' },
    ]

    var loadedWebFonts = {}

    /** Fetch a web font for the preview; resolves true when it is usable. */
    function loadWebFont(font) {
      if (loadedWebFonts[font.name] === true) return Promise.resolve(true)
      if (typeof FontFace === 'undefined') return Promise.resolve(false)
      try {
        var face = new FontFace(font.name, 'url(' + font.url + ')')
        return face.load().then(function (loaded) {
          document.fonts.add(loaded)
          loadedWebFonts[font.name] = true
          return true
        }).catch(function () { return false })
      } catch (error) {
        return Promise.resolve(false)
      }
    }
    var STYLE_ID = PACKAGE_ID + '-styles'

    /** Same-origin URL for a host route, anchored on document.baseURI. */
    function apiUrl(path) {
      var relative = String(path).replace(/^\/+/, '')
      try {
        if (typeof document === 'undefined') return '/' + relative
        return new URL(relative, document.baseURI).pathname
      } catch (error) {
        return '/' + relative
      }
    }

    var tokenPromise = null
    function readToken() {
      if (tokenPromise === null) {
        tokenPromise = fetch(apiUrl(API_ROOT + 'token'), { cache: 'no-store', headers: { accept: 'application/json' } })
          .then(function (response) {
            if (!response.ok) throw new Error('HTTP ' + response.status)
            return response.json()
          })
          .then(function (body) {
            if (!body || body.ok !== true || typeof body.token !== 'string') throw new Error('token unavailable')
            return body.token
          })
          .catch(function (error) {
            tokenPromise = null
            throw error
          })
      }
      return tokenPromise
    }

    /** POST one API method. Always resolves an object, never rejects. */
    function api(method, body) {
      return readToken()
        .then(function (token) {
          return fetch(apiUrl(API_ROOT + method), {
            method: 'POST',
            cache: 'no-store',
            headers: { 'content-type': 'application/json', accept: 'application/json', [TOKEN_HEADER]: token },
            body: JSON.stringify(body === undefined ? {} : body),
          })
        })
        .then(function (response) {
          return response.json().catch(function () { return { ok: false, error: 'HTTP ' + response.status } })
        })
        .catch(function (error) {
          return { ok: false, error: String((error && error.message) || error) }
        })
    }

    function text(value) {
      return typeof value === 'string' ? value : ''
    }

    function useStyles() {
      React.useEffect(function () {
        if (typeof document === 'undefined') return
        if (document.getElementById(STYLE_ID) !== null) return
        var style = document.createElement('style')
        style.id = STYLE_ID
        style.textContent = [
          '.pc-root{display:flex;flex-direction:column;gap:16px;padding:20px 22px 28px;max-width:1180px;box-sizing:border-box;color:var(--dsw-alias-label-primary,#1f2328);font-size:13px;line-height:1.6}',
          '.pc-root.pc-settings{padding:8px 2px 12px}',
          '.pc-settings .pc-title{display:none}',
          '.pc-head{display:flex;align-items:flex-start;gap:14px;justify-content:space-between;flex-wrap:wrap}',
          '.pc-title{font-size:17px;font-weight:650;letter-spacing:.2px;display:flex;align-items:center;gap:8px}',
          '.pc-sub{color:var(--dsw-alias-label-secondary,#6b7280);font-size:12px;margin-top:2px}',
          '.pc-grid{display:flex;flex-wrap:wrap;gap:14px;align-items:flex-start;width:100%}',
          '.pc-col{display:flex;flex-direction:column;gap:14px;flex:1 1 340px;min-width:0}',
          '.pc-col.pc-previewCol{flex:1 1 300px;max-width:470px}',
          '.pc-card{width:100%;min-width:0;box-sizing:border-box;background:var(--dsw-alias-bg-layer-1,#fff);border:1px solid var(--dsw-alias-border-l1,rgba(31,35,40,.12));border-radius:12px;padding:14px 16px}',
          '.pc-card h3{margin:0 0 10px;font-size:13px;font-weight:650;display:flex;align-items:center;gap:8px;justify-content:space-between}',
          '.pc-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:9px 0}',
          '.pc-row>label.pc-label{min-width:76px;color:var(--dsw-alias-label-secondary,#6b7280);font-size:12px}',
          '.pc-field{display:flex;flex-direction:column;gap:4px;flex:1;min-width:120px}',
          '.pc-field>span{color:var(--dsw-alias-label-secondary,#6b7280);font-size:11.5px}',
          '.pc-input,.pc-select{height:30px;border-radius:7px;border:1px solid var(--dsw-alias-border-l1,rgba(31,35,40,.18));background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1f2328);padding:0 8px;font:inherit;font-size:12.5px;min-width:0}',
          '.pc-input[type=number]{width:86px}',
          '.pc-input[type=range]{height:auto;padding:0;flex:1}',
          '.pc-btn{height:30px;padding:0 12px;border-radius:7px;border:1px solid var(--dsw-alias-border-l1,rgba(31,35,40,.18));background:var(--dsw-alias-bg-layer-2,rgba(0,0,0,.03));color:var(--dsw-alias-label-primary,#1f2328);font:inherit;font-size:12.5px;cursor:pointer;white-space:nowrap}',
          '.pc-btn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06))}',
          '.pc-btn[disabled]{opacity:.5;cursor:default}',
          '.pc-btn.pc-primary{background:var(--dsw-alias-brand-primary,#3b82f6);border-color:transparent;color:#fff}',
          '.pc-btn.pc-primary:hover{filter:brightness(1.05)}',
          '.pc-toggle{position:relative;width:42px;height:24px;border-radius:999px;border:none;background:var(--dsw-alias-border-l1,rgba(31,35,40,.2));cursor:pointer;transition:background .15s ease;flex:none}',
          '.pc-toggle[data-on=true]{background:var(--dsw-alias-brand-primary,#3b82f6)}',
          '.pc-toggle:after{content:"";position:absolute;top:3px;left:3px;width:18px;height:18px;border-radius:50%;background:#fff;transition:transform .15s ease;box-shadow:0 1px 2px rgba(0,0,0,.2)}',
          '.pc-toggle[data-on=true]:after{transform:translateX(18px)}',
          '.pc-seg{display:flex;width:100%;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l1,rgba(31,35,40,.18));border-radius:8px;overflow:hidden}',
          '.pc-seg button{flex:1 1 0;min-width:0;border:none;background:transparent;padding:6px 8px;font:inherit;font-size:12px;white-space:nowrap;cursor:pointer;color:var(--dsw-alias-label-secondary,#6b7280)}',
          '.pc-seg button[data-on=true]{background:rgba(59,130,246,.16);color:var(--dsw-alias-label-primary,#111);font-weight:600;box-shadow:inset 0 0 0 1px rgba(59,130,246,.5)}',
          '.pc-hint{font-size:11.5px;color:var(--dsw-alias-label-secondary,#6b7280);line-height:1.5}',
          '.pc-bad{color:#dc2626}',
          '.pc-ok{color:#16a34a}',
          '.pc-sheetWrap{display:flex;flex-direction:column;gap:8px}',
          '.pc-sheet{position:relative;width:100%;max-width:430px;margin:0 auto;background:#fff;box-shadow:0 6px 22px rgba(0,0,0,.14);border-radius:2px;overflow:hidden;color:#111;border:1px solid rgba(0,0,0,.08)}',
          '.pc-sheet .pc-paperPad{position:absolute;inset:0;box-sizing:border-box}',
          '.pc-sheet .pc-rule{height:1px;background:#d1d5db;margin:6px 0}',
          '.pc-sheet .pc-foot{position:absolute;left:0;right:0;text-align:left;color:#9ca3af;font-size:10px}',
          '.pc-previewMeta{display:flex;justify-content:space-between;gap:8px;align-items:center;flex-wrap:wrap}',
          '.pc-img{width:100%;border:1px solid var(--dsw-alias-border-l1,rgba(31,35,40,.12));border-radius:6px;display:block;background:#fff}',
          '.pc-status{font-size:12px;min-height:18px;color:var(--dsw-alias-label-secondary,#6b7280)}',
          '.pc-split{display:flex;gap:8px;flex-wrap:wrap}',
          '.pc-kv{display:grid;grid-template-columns:auto 1fr;gap:2px 10px;font-size:11.5px;color:var(--dsw-alias-label-secondary,#6b7280)}',
          '.pc-kv b{font-weight:600;color:var(--dsw-alias-label-primary,#1f2328)}',
          '.pc-banner{border:1px solid rgba(59,130,246,.45);background:rgba(59,130,246,.10);border-radius:12px;padding:12px 14px;display:flex;flex-direction:column;gap:8px}',
          '.pc-bannerHead{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap}',
          '.pc-bannerHead b{color:var(--dsw-alias-brand-primary,#3b82f6);font-size:13px}',
          '.pc-fontPicker{display:flex;flex-direction:column;gap:2px;min-width:0;position:relative}',
          '.pc-fontList{position:absolute;top:calc(100% + 4px);left:0;right:0;z-index:30;max-height:260px;overflow:auto;border:1px solid var(--dsw-alias-border-l1,rgba(31,35,40,.16));border-radius:8px;background:var(--dsw-alias-bg-layer-1,#fff);box-shadow:0 12px 28px rgba(0,0,0,.22);padding:6px;display:flex;flex-direction:column;gap:2px}',
          '.pc-fontGroup{font-size:11px;color:var(--dsw-alias-label-secondary,#6b7280);padding:6px 6px 2px}',
          '.pc-fontItem{text-align:left;border:none;background:transparent;color:var(--dsw-alias-label-primary,#1f2328);font-size:13px;padding:6px 8px;border-radius:6px;cursor:pointer;font-family:inherit}',
          '.pc-fontItem:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06))}',
          '.pc-fontItem[disabled]{opacity:.6;cursor:default}',
          '.pc-fontItemOn{background:rgba(59,130,246,.14)}',
        ].join('\n')
        document.head.appendChild(style)
      }, [])
    }

    function sampleLine(config) {
      var paper = PAPER[config.layout.paper] || PAPER.A4
      return '这是一张 ' + paper.widthMm + '×' + paper.heightMm + 'mm 的模拟页面：中文、English mixed text 与 0123456789 都在这里检查换行。'
    }

    /**
     * CSS-only page mock. It reflects paper, font, size, margins, line spacing,
     * header and footer live while the controls move; the exact renderer output
     * is one "真实预览" click away.
     */
    function MockSheet(props) {
      var config = props.config
      var width = props.width
      var layout = config.layout
      var paper = PAPER[layout.paper] || PAPER.A4
      var pxPerMm = width / paper.widthMm
      var pageWidthPx = width
      var pageHeightPx = Math.round(paper.heightMm * pxPerMm)
      var marginPx = Math.round(layout.marginMm * pxPerMm * 3.7795275591)
      var fontPx = Math.max(4, (Number(layout.fontSize) || 10.5) * (96 / 72) * pxPerMm * 3.7795275591 / 3.7795275591)
      // pt -> px at 96dpi is 96/72; then the page is scaled from 96dpi pixels
      // to the preview width, so the factor is (96/72) * (width / pageWidthAt96).
      var pageWidthAt96 = paper.widthMm / 25.4 * 96
      fontPx = Math.max(4, (Number(layout.fontSize) || 10.5) * (96 / 72) * (width / pageWidthAt96))
      var padPx = Math.round(layout.marginMm / 25.4 * 96 * (width / pageWidthAt96))
      var lineHeight = Number(layout.lineSpacing) || 1.45
      return h('div', {
        className: 'pc-sheet',
        style: { height: pageHeightPx, fontFamily: '"' + (layout.fontName || 'Microsoft YaHei') + '", "Microsoft YaHei", sans-serif' },
      },
        h('div', { className: 'pc-paperPad', style: { padding: padPx } },
          layout.header ? h('div', null,
            h('div', { style: { fontWeight: 600, fontSize: fontPx * 1.05 } }, text(layout.title) || 'DSH 对话打印'),
            h('div', { style: { fontSize: fontPx * 0.82, color: '#4b5563' } }, '时间：2026-12-13 00:52:29'),
            h('div', { className: 'pc-rule' }),
          ) : null,
          h('div', { style: { fontSize: fontPx * 0.86, fontWeight: 600, marginBottom: 2 } }, '[你]'),
          h('div', { style: { fontSize: fontPx, lineHeight: lineHeight, textAlign: 'justify' } }, sampleLine(config)),
          h('div', { className: 'pc-rule', style: { marginTop: 8 } }),
          h('div', { style: { fontSize: fontPx * 0.86, fontWeight: 600, marginBottom: 2 } }, '[DeepSeek]'),
          h('div', { style: { fontSize: fontPx, lineHeight: lineHeight, textAlign: 'justify' } },
            '打印之前，先在这里检查字号、行距、页边距与纸张尺寸；' +
            'The same paragraph in English checks the greedy character wrapping and the font fallback.'),
          layout.footer ? h('div', { className: 'pc-foot', style: { bottom: padPx * 0.6, left: padPx, fontSize: Math.max(8, fontPx * 0.8) } }, '第 1 页 / 共 1 页') : null,
        ),
      )
    }

    /**
     * Font picker: the installed families (from the host) and a handful of
     * downloadable ones, each row drawn in its own typeface so the choice is a
     * look, not a name. Typing still works for a family the list misses.
     */
    function FontPicker(props) {
      var value = text(props.value)
      var installed = Array.isArray(props.installed) ? props.installed : []
      var [query, setQuery] = React.useState('')
      var [open, setOpen] = React.useState(false)
      var [loading, setLoading] = React.useState(null)
      var [error, setError] = React.useState('')

      var needle = query.trim().toLowerCase()
      var installedShown = installed
        .filter(function (name) { return needle === '' || name.toLowerCase().indexOf(needle) !== -1 })
        .slice(0, 40)
      var webShown = WEB_FONTS.filter(function (font) {
        return needle === '' || font.name.toLowerCase().indexOf(needle) !== -1 || font.note.indexOf(query.trim()) !== -1
      })

      function choose(name) {
        setOpen(false)
        setQuery('')
        setError('')
        props.onChange(name)
      }

      function download(font) {
        setLoading(font.name)
        loadWebFont(font).then(function (ok) {
          setLoading(null)
          if (ok === true) {
            choose(font.name)
          } else {
            setError('下载失败：「' + font.name + '」需要可用的网络（jsDelivr）。')
          }
        })
      }

      return h('div', { className: 'pc-fontPicker' },
        h('div', { className: 'pc-row', style: { gap: 6, margin: 0 } },
          h('input', {
            className: 'pc-input', value: open ? query : value, placeholder: '搜索或输入字体名',
            onFocus: function () { setOpen(true); setQuery('') },
            onChange: function (event) {
              setOpen(true)
              setQuery(event.target.value)
              if (!open) props.onChange(event.target.value)
            },
          }),
          h('button', {
            type: 'button', className: 'pc-btn', onClick: function () { setOpen(!open) },
          }, open ? '收起' : '选择'),
        ),
        h('div', { className: 'pc-hint', style: { marginTop: 4 } },
          '当前：' + (value || '未选择') + '（打印需要本机已安装该字体）'),
        error !== '' ? h('div', { className: 'pc-hint pc-bad', style: { marginTop: 4 } }, error) : null,
        open ? h('div', { className: 'pc-fontList' },
          installedShown.length > 0
            ? h('div', { className: 'pc-fontGroup' }, '已安装')
            : null,
          installedShown.map(function (name) {
            return h('button', {
              type: 'button', key: 'i-' + name,
              className: 'pc-fontItem' + (name === value ? ' pc-fontItemOn' : ''),
              style: { fontFamily: '"' + name + '"' },
              onClick: function () { choose(name) },
            }, name)
          }),
          h('div', { className: 'pc-fontGroup' }, '可下载预览'),
          webShown.map(function (font) {
            return h('button', {
              type: 'button', key: 'w-' + font.name,
              className: 'pc-fontItem' + (loadedWebFonts[font.name] === true ? ' pc-fontItemOn' : ''),
              style: { fontFamily: '"' + font.name + '", "Microsoft YaHei", sans-serif' },
              disabled: loading !== null,
              onClick: function () { download(font) },
            },
              font.name + ' · ' + font.note + (loading === font.name ? ' · 下载中…' : loadedWebFonts[font.name] === true ? ' · 已就绪' : ' · 下载'),
            )
          }),
        ) : null,
      )
    }

    function useWidth() {
      var pair = React.useState(360)
      var width = pair[0]
      var setWidth = pair[1]
      React.useEffect(function () {
        if (typeof window === 'undefined' || typeof ResizeObserver === 'undefined') return
        var node = null
        var observer = new ResizeObserver(function (entries) {
          var entry = entries[0]
          if (entry && entry.contentRect.width > 0) setWidth(Math.floor(entry.contentRect.width))
        })
        var timer = setTimeout(function () {
          node = document.querySelector('.pc-sheetWrap')
          if (node !== null) observer.observe(node)
        }, 0)
        return function () {
          clearTimeout(timer)
          observer.disconnect()
        }
      }, [])
      return width
    }

    function PrinterChatView(props) {
      useStyles()
      var surface = props.surface === 'settings' ? 'settings' : 'panel'
      var width = useWidth()

      var viewPair = React.useState({ phase: 'loading', error: null, data: null, loaded: false })
      var view = viewPair[0]
      var setView = viewPair[1]

      var formPair = React.useState(null)
      var form = formPair[0]
      var setForm = formPair[1]
      var [dirty, setDirty] = React.useState(false)
      var [busy, setBusy] = React.useState(null)
      var [message, setMessage] = React.useState({ kind: '', text: '' })
      var [previewImage, setPreviewImage] = React.useState(null)
      var [installedFonts, setInstalledFonts] = React.useState([])
      var [tick, setTick] = React.useState(0)

      var load = React.useCallback(function (silent) {
        if (silent !== true) setView(function (old) { return { ...old, phase: old.data ? 'ready' : 'loading' } })
        api('state').then(function (body) {
          if (!body || body.ok !== true) {
            setView({ phase: 'error', data: null, error: text(body && body.error) || '无法读取打印设置', loaded: true })
            return
          }
          setView({ phase: 'ready', data: body, error: null, loaded: true })
          setForm(function (old) {
            if (old === null || !dirtyRef.current) return body.config
            return old
          })
        })
      }, [])

      var dirtyRef = React.useRef(false)
      dirtyRef.current = dirty
      var formRef = React.useRef(null)
      formRef.current = form
      var saveRef = React.useRef(function () {})

      React.useEffect(function () { load(false) }, [])

      React.useEffect(function () {
        api('fonts').then(function (body) {
          if (body && body.ok === true && Array.isArray(body.fonts)) setInstalledFonts(body.fonts)
        })
      }, [])

      // The host stages an automatic print and announces it on the window; the
      // panel reloads so the "about to print" banner and countdown appear.
      React.useEffect(function () {
        function onStaged() { load(true) }
        window.addEventListener('printer-chat:staged', onStaged)
        return function () { window.removeEventListener('printer-chat:staged', onStaged) }
      }, [load])

      React.useEffect(function () {
        var timer = setInterval(function () { setTick(function (value) { return value + 1 }) }, 1000)
        return function () { clearInterval(timer) }
      }, [])

      var data = view.data
      var printers = data && Array.isArray(data.printers) ? data.printers : []
      var platform = data ? text(data.platform) : ''
      var pending = data && data.pending && typeof data.pending === 'object' ? data.pending : null
      var secondsLeft = pending && pending.autoAt > 0
        ? Math.max(0, Math.ceil((pending.autoAt - Date.now()) / 1000))
        : 0

      function update(patch) {
        setForm(function (old) {
          if (old === null) return old
          var next = { ...old, ...patch }
          return next
        })
        setDirty(true)
        setMessage({ kind: '', text: '' })
      }

      function updateLayout(patch) {
        setForm(function (old) {
          if (old === null) return old
          return { ...old, layout: { ...old.layout, ...patch } }
        })
        setDirty(true)
        setMessage({ kind: '', text: '' })
        setPreviewImage(null)
      }

      function saveNow(patch) {
        var base = formRef.current
        if (base === null && patch === undefined) return Promise.resolve({ ok: false, error: 'settings not loaded yet' })
        var next = patch === undefined ? base : { ...(base || {}), ...patch }
        setBusy('save')
        return api('save', { config: next }).then(function (body) {
          setBusy(null)
          if (!body || body.ok !== true) {
            setMessage({ kind: 'bad', text: '保存失败：' + (text(body && body.error) || '未知错误') })
            return body
          }
          setForm(body.config)
          setDirty(false)
          setMessage({ kind: 'ok', text: '设置已保存' })
          setView(function (old) { return old.data ? { ...old, data: { ...old.data, config: body.config } } : old })
          return body
        })
      }
      saveRef.current = saveNow

      function toggleEnabled() {
        if (form === null) return
        var next = !form.enabled
        setForm({ ...form, enabled: next })
        setDirty(false)
        api('save', { config: { ...form, enabled: next } }).then(function (body) {
          if (body && body.ok === true) {
            setForm(body.config)
            setMessage({ kind: 'ok', text: next ? '打印已开启' : '打印已暂停' })
            setView(function (old) { return old.data ? { ...old, data: { ...old.data, config: body.config } } : old })
          } else {
            setForm({ ...form, enabled: !next })
            setMessage({ kind: 'bad', text: '切换失败：' + (text(body && body.error) || '未知错误') })
          }
        })
      }

      function refreshPrinters() {
        setBusy('printers')
        api('printers').then(function (body) {
          setBusy(null)
          if (body && body.ok === true) {
            setView(function (old) {
              if (!old.data) return old
              return { ...old, data: { ...old.data, printers: body.printers, defaultPrinter: body.defaultPrinter } }
            })
            if (body.error) setMessage({ kind: 'bad', text: body.error })
          } else {
            setMessage({ kind: 'bad', text: '刷新打印机失败：' + (text(body && body.error) || '未知错误') })
          }
        })
      }

      function printTest() {
        setBusy('print')
        api('print', { test: true }).then(function (body) {
          setBusy(null)
          if (body && body.ok === true) {
            setMessage({ kind: 'ok', text: '测试页已发送：' + (text(body.printer) || '默认打印机') + (body.pages ? '，' + body.pages + ' 页' : '') })
          } else {
            setMessage({ kind: 'bad', text: '打印失败：' + (text(body && body.error) || '未知错误') })
          }
        })
      }

      function confirmStaged() {
        setBusy('confirm')
        api('confirm').then(function (body) {
          setBusy(null)
          if (body && body.ok === true) {
            setMessage({ kind: 'ok', text: '已发送：' + (text(body.printer) || '默认打印机') + (body.pages ? '，' + body.pages + ' 页' : '') })
          } else {
            setMessage({ kind: 'bad', text: '发送失败：' + (text(body && body.error) || '未知错误') })
          }
          load(true)
        })
      }

      function cancelStaged() {
        setBusy('cancel')
        api('cancel').then(function (body) {
          setBusy(null)
          if (body && body.ok === true) setMessage({ kind: 'ok', text: '已取消这次打印' })
          load(true)
        })
      }

      function renderPreview() {
        setBusy('preview')
        setPreviewImage(null)
        api('preview', { test: true }).then(function (body) {
          setBusy(null)
          if (body && body.ok === true && typeof body.dataUrl === 'string') {
            setPreviewImage(body.dataUrl)
            setMessage({ kind: 'ok', text: '真实预览已生成（' + (text(body.page) || 'A4') + '）' })
          } else {
            setMessage({ kind: 'bad', text: '预览失败：' + (text(body && body.error) || '未知错误') })
          }
        })
      }

      function openProperties() {
        setBusy('properties')
        api('properties', { printer: form ? form.printer : '' }).then(function (body) {
          setBusy(null)
          if (body && body.ok === true) setMessage({ kind: 'ok', text: '已打开「' + text(body.printer) + '」的打印机属性' })
          else setMessage({ kind: 'bad', text: '无法打开属性：' + (text(body && body.error) || '未知错误') })
        })
      }

      function switchPanelMode(mode) {
        update({ trigger: mode })
      }

      if (view.phase === 'loading') {
        return h('div', { className: 'pc-root' + (surface === 'settings' ? ' pc-settings' : '') }, h('div', { className: 'pc-status' }, '正在读取打印设置…'))
      }
      if (view.phase === 'error') {
        return h('div', { className: 'pc-root' + (surface === 'settings' ? ' pc-settings' : '') },
          h('div', { className: 'pc-card' },
            h('h3', null, '打印对话'),
            h('div', { className: 'pc-hint pc-bad' }, view.error),
            h('div', { className: 'pc-row' }, h('button', { className: 'pc-btn', onClick: function () { load(false) } }, '重试')),
          ),
        )
      }
      if (form === null) {
        return h('div', { className: 'pc-root' + (surface === 'settings' ? ' pc-settings' : '') }, h('div', { className: 'pc-status' }, '正在准备设置…'))
      }

      var effectivePrinter = form.printer && form.printer !== '' ? form.printer : (data.defaultPrinter || '')
      var platformLabel = platform === 'win32' ? 'Windows spooler' : platform === 'posix' ? 'CUPS（macOS / Linux）' : platform
      var status = data.status || {}
      var lastPrint = status.lastPrint || null

      var header = h('div', { className: 'pc-head' },
        h('div', null,
          h('div', { className: 'pc-title' }, '🖨 打印对话', h('span', { className: 'pc-sub', style: { marginLeft: 6 } }, 'v' + text(data.version))),
          h('div', { className: 'pc-sub' }, form.enabled ? '每一轮对话按设置出纸 · ' + platformLabel : '已暂停：对话不会自动出纸'),
        ),
        h('div', { className: 'pc-row', style: { margin: 0 } },
          h('span', { className: 'pc-sub' }, form.enabled ? '已开启' : '已关闭'),
          h('button', {
            className: 'pc-toggle', 'data-on': form.enabled ? 'true' : 'false', type: 'button',
            title: form.enabled ? '关闭打印' : '开启打印', 'aria-label': '打印开关',
            onClick: toggleEnabled,
          }),
        ),
      )

      var modeCard = h('div', { className: 'pc-card' },
        h('h3', null, '什么时候打印'),
        h('div', { className: 'pc-seg' },
          h('button', { 'data-on': form.trigger === 'turn' ? 'true' : 'false', onClick: function () { switchPanelMode('turn') } }, '每轮自动'),
          h('button', { 'data-on': form.trigger === 'ai' ? 'true' : 'false', onClick: function () { switchPanelMode('ai') } }, 'AI 判断'),
          h('button', { 'data-on': form.trigger === 'manual' ? 'true' : 'false', onClick: function () { switchPanelMode('manual') } }, '仅手动'),
        ),
        h('div', { className: 'pc-hint', style: { marginTop: 8 } },
          form.trigger === 'turn' ? '每一轮对话结束都会出纸。'
            : form.trigger === 'ai' ? 'AI 在每轮结束时判断是否需要落纸：值得保存的总结、长文、代码、步骤与表格才会调用打印工具。'
              : '不自动打印，只有工具调用或这里的测试按钮会出纸。'),
        h('div', { className: 'pc-row', style: { marginTop: 10 } },
          h('label', { className: 'pc-row', style: { gap: 6, margin: 0 } },
            h('input', {
              type: 'checkbox', checked: form.previewBeforePrint !== false,
              onChange: function (event) { update({ previewBeforePrint: event.target.checked }) },
            }),
            h('span', null, '打印前在侧边栏预览'),
          ),
          h('div', { className: 'pc-field', style: { maxWidth: 190 } },
            h('span', null, form.previewBeforePrint === false
              ? '直接出纸'
              : '倒计时：' + (form.previewSeconds || 0) + ' 秒（0 = 等我点确认）'),
            h('input', {
              className: 'pc-input', type: 'range', min: 0, max: 30, step: 1,
              value: form.previewSeconds === undefined ? 8 : form.previewSeconds,
              disabled: form.previewBeforePrint === false,
              onChange: function (event) { update({ previewSeconds: Number(event.target.value) }) },
            }),
          ),
        ),
        h('div', { className: 'pc-row' },
          h('div', { className: 'pc-field' },
            h('span', null, '打印机（留空用系统默认）'),
            h('select', {
              className: 'pc-select', value: form.printer || '',
              onChange: function (event) { update({ printer: event.target.value }) },
            },
              h('option', { value: '' }, '系统默认' + (data.defaultPrinter ? ' · ' + data.defaultPrinter : '')),
              printers.map(function (printer) {
                return h('option', { key: printer.name, value: printer.name }, printer.name + ' · ' + (printer.statusText || '就绪'))
              }),
            ),
          ),
        ),
        h('div', { className: 'pc-split' },
          h('button', { className: 'pc-btn', disabled: busy !== null, onClick: refreshPrinters }, busy === 'printers' ? '刷新中…' : '刷新打印机'),
          h('button', { className: 'pc-btn', disabled: busy !== null, onClick: openProperties }, busy === 'properties' ? '打开中…' : '打印机属性'),
          h('button', { className: 'pc-btn', disabled: busy !== null, onClick: printTest }, busy === 'print' ? '发送中…' : '打印测试页'),
        ),
        h('div', { className: 'pc-hint' },
          '当前队列：' + (effectivePrinter || '未发现可用打印机') +
          (printers.length === 0 && data.printerError ? ' · ' + data.printerError : '')),
        lastPrint ? h('div', { className: 'pc-kv', style: { marginTop: 6 } },
          h('span', null, '上次打印'), h('b', null, lastPrint.at + ' · ' + (lastPrint.printer || '默认') + ' · ' + (lastPrint.pages || 0) + ' 页'),
        ) : null,
      )

      function slider(label, value, min, max, step, format, onChange) {
        return h('div', { className: 'pc-field' },
          h('span', null, label + '：' + format(value)),
          h('div', { className: 'pc-row', style: { margin: 0 } },
            h('input', {
              className: 'pc-input', type: 'range', min, max, step, value,
              onChange: function (event) { onChange(Number(event.target.value)) },
            }),
          ),
        )
      }

      var layoutCard = h('div', { className: 'pc-card' },
        h('h3', null, '排版', h('span', { className: 'pc-hint' }, '改动即时反映在右侧预览')),
        h('div', { className: 'pc-row' },
          h('div', { className: 'pc-field' }, h('span', null, '纸张'),
            h('select', { className: 'pc-select', value: form.layout.paper, onChange: function (e) { updateLayout({ paper: e.target.value }) } },
              Object.keys(PAPER).map(function (key) { return h('option', { key, value: key }, key) }),
            )),
          h('div', { className: 'pc-field' }, h('span', null, '字体'),
            h(FontPicker, {
              value: form.layout.fontName,
              installed: installedFonts,
              onChange: function (name) { updateLayout({ fontName: name }) },
            }),
          ),
        ),
        h('div', { className: 'pc-row' },
          slider('字号', form.layout.fontSize, 6, 30, 0.5, function (v) { return v + ' pt' }, function (v) { updateLayout({ fontSize: v }) }),
        ),
        h('div', { className: 'pc-row' },
          slider('页边距', form.layout.marginMm, 5, 40, 1, function (v) { return v + ' mm' }, function (v) { updateLayout({ marginMm: v }) }),
        ),
        h('div', { className: 'pc-row' },
          slider('行距', form.layout.lineSpacing, 1, 2.5, 0.05, function (v) { return Number(v).toFixed(2) + '×' }, function (v) { updateLayout({ lineSpacing: v }) }),
        ),
        h('div', { className: 'pc-row' },
          h('label', { className: 'pc-row', style: { gap: 6, margin: 0 } },
            h('input', { type: 'checkbox', checked: form.layout.header === true, onChange: function (e) { updateLayout({ header: e.target.checked }) } }),
            h('span', null, '打印页眉（标题 / 时间 / 会话）'),
          ),
          h('label', { className: 'pc-row', style: { gap: 6, margin: 0 } },
            h('input', { type: 'checkbox', checked: form.layout.footer === true, onChange: function (e) { updateLayout({ footer: e.target.checked }) } }),
            h('span', null, '页脚页码'),
          ),
        ),
        h('div', { className: 'pc-row' },
          h('div', { className: 'pc-field' }, h('span', null, '文档标题'),
            h('input', { className: 'pc-input', value: form.layout.title, onChange: function (e) { updateLayout({ title: e.target.value }) } }),
          ),
        ),
        h('div', { className: 'pc-row' },
          h('label', { className: 'pc-row', style: { gap: 6, margin: 0 } },
            h('input', { type: 'checkbox', checked: form.includeUser === true, onChange: function (e) { update({ includeUser: e.target.checked }) } }),
            h('span', null, '包含我的消息'),
          ),
          h('label', { className: 'pc-row', style: { gap: 6, margin: 0 } },
            h('input', { type: 'checkbox', checked: form.includeAssistant === true, onChange: function (e) { update({ includeAssistant: e.target.checked }) } }),
            h('span', null, '包含 AI 回复'),
          ),
          h('div', { className: 'pc-field', style: { maxWidth: 150 } }, h('span', null, '单次字符上限'),
            h('input', {
              className: 'pc-input', type: 'number', min: 500, max: 40000, step: 500, value: form.maxChars,
              onChange: function (e) { update({ maxChars: Number(e.target.value) || 8000 }) },
            }),
          ),
        ),
        h('div', { className: 'pc-split', style: { marginTop: 10 } },
          h('button', { className: 'pc-btn pc-primary', disabled: busy !== null || !dirty, onClick: function () { saveRef.current() } }, dirty ? '保存设置' : '已保存'),
          h('button', { className: 'pc-btn', disabled: busy !== null || !dirty, onClick: function () { setForm(data.config); setDirty(false); setPreviewImage(null) } }, '还原'),
        ),
      )

      var previewCard = h('div', { className: 'pc-card' },
        h('h3', null, '排版预览', h('span', { className: 'pc-hint' }, '拖动左侧滑杆即可调整')),
        h('div', { className: 'pc-sheetWrap' },
          previewImage !== null
            ? h('img', { className: 'pc-img', src: previewImage, alt: '真实排版预览' })
            : h(MockSheet, { config: form, width: Math.max(220, Math.min(width, 430)) }),
        ),
        h('div', { className: 'pc-previewMeta', style: { marginTop: 8 } },
          h('span', { className: 'pc-hint' }, form.layout.paper + ' · ' + form.layout.fontName + ' ' + form.layout.fontSize + 'pt · 边距 ' + form.layout.marginMm + 'mm'),
          previewImage !== null
            ? h('button', { className: 'pc-btn', onClick: function () { setPreviewImage(null) } }, '回到模拟预览')
            : h('button', { className: 'pc-btn', disabled: busy !== null, onClick: renderPreview }, busy === 'preview' ? '渲染中…' : '真实预览'),
        ),
        h('div', { className: 'pc-hint', style: { marginTop: 6 } },
          '模拟预览随滑杆即时变化；真实预览用系统渲染器生成 PNG（仅 Windows），与出纸效果一致。'),
      )

      var statusLine = message.text !== ''
        ? h('div', { className: 'pc-status ' + (message.kind === 'bad' ? 'pc-bad' : 'pc-ok') }, message.text)
        : h('div', { className: 'pc-status' }, form.enabled ? '就绪' : '已暂停')

      var stagedBanner = pending !== null
        ? h('div', { className: 'pc-banner' },
          h('div', { className: 'pc-bannerHead' },
            h('b', null, '即将打印'),
            h('span', { className: 'pc-hint' },
              pending.title ? '「' + pending.title + '」' : '本轮对话',
              ' · ' + (pending.chars || 0) + ' 字'
              + (secondsLeft > 0 ? ' · ' + secondsLeft + ' 秒后出纸' : ' · 等待确认')),
          ),
          h('div', { className: 'pc-split' },
            h('button', { className: 'pc-btn pc-primary', disabled: busy !== null, onClick: confirmStaged }, busy === 'confirm' ? '发送中…' : '立即打印'),
            h('button', { className: 'pc-btn', disabled: busy !== null, onClick: cancelStaged }, busy === 'cancel' ? '取消中…' : '取消这次打印'),
          ),
          h('div', { className: 'pc-hint', style: { marginTop: 6 } },
            '右侧预览就是即将出纸的页面；调整字号、行距或纸张后，打印时按最新设置排版。'),
        )
        : null

      return h('div', { className: 'pc-root' + (surface === 'settings' ? ' pc-settings' : '') },
        header,
        stagedBanner,
        h('div', { className: 'pc-grid' },
          h('div', { className: 'pc-col' }, modeCard, layoutCard, statusLine),
          h('div', { className: 'pc-col pc-previewCol' }, previewCard),
        ),
      )
    }

    var PrinterIcon = function () {
      return h('svg', { viewBox: '0 0 20 20', width: '18', height: '18', fill: 'none', stroke: 'currentColor', strokeWidth: '1.5', 'aria-hidden': 'true' },
        h('path', { d: 'M6 7V3.8h8V7' }),
        h('rect', { x: '3.2', y: '7', width: '13.6', height: '6.4', rx: '1.4' }),
        h('path', { d: 'M6 13.4h8v3H6z' }),
        h('circle', { cx: '14.6', cy: '9.4', r: '0.7', fill: 'currentColor', stroke: 'none' }),
      )
    }

    return {
      inject: ['slots'],
      apply: function (ctx) {
        try {
          ctx.slots.register({
            name: 'settings.section',
            id: SETTINGS_ID,
            order: SETTINGS_ORDER,
            label: function () { return '打印 / 打印机' },
            inject: function () { return { surface: 'settings' } },
          }, function (props) { return h(PrinterChatView, { surface: 'settings', close: props && props.close }) })

          ctx.slots.register({
            name: 'main',
            key: PANEL_ID,
            label: function () { return '打印对话' },
            inject: function () { return { surface: 'panel' } },
          }, function () { return h(PrinterChatView, { surface: 'panel' }) })

          ctx.slots.register({
            name: 'sidebar.panellist',
            id: PANEL_ID,
            order: 3,
            label: function () { return '打印对话' },
          }, PrinterIcon)
        } catch (error) {
          /* a missing slot must not take the shell down */
          try { ctx.logger && ctx.logger.warn && ctx.logger.warn('printer-chat: ' + String(error)) } catch (ignored) { /* noop */ }
        }

        // Watch the host for a staged print: the panel opens by itself and the
        // preview shows the page that is about to come out. Best-effort: a shell
        // without these services still prints, it just does not pop the panel.
        var layout = null
        try {
          ctx.inject(['layout'], function (scoped) { layout = scoped && scoped.layout ? scoped.layout : null })
        } catch (error) {
          /* the layout service is optional */
        }
        var lastStaged = null
        var revealTimer = null

        function activePanelId() {
          try {
            var info = layout && layout.panelInfo
            return info && typeof info.getSnapshot === 'function' ? info.getSnapshot().activePanelId : null
          } catch (error) {
            return null
          }
        }

        // selectPanel is the documented way in (dsh-market and the archive
        // manager call it the same way); retry while the shell finishes booting.
        function revealPanel() {
          if (!layout || typeof layout.selectPanel !== 'function') return false
          if (activePanelId() === PANEL_ID) return true
          try {
            layout.selectPanel(PANEL_ID)
            return activePanelId() === PANEL_ID
          } catch (error) {
            return false
          }
        }

        function onStaged(pending) {
          try {
            window.dispatchEvent(new CustomEvent('printer-chat:staged', { detail: pending }))
          } catch (error) {
            /* optional */
          }
          if (revealTimer !== null) clearInterval(revealTimer)
          var tries = 0
          revealTimer = setInterval(function () {
            tries += 1
            if (revealPanel() || tries >= 12) {
              clearInterval(revealTimer)
              revealTimer = null
            }
          }, 500)
        }

        var timer = setInterval(function () {
          api('state').then(function (body) {
            if (!body || body.ok !== true) return
            var pending = body.pending && body.pending.id ? body.pending : null
            if (pending !== null && String(pending.id) !== lastStaged) {
              lastStaged = String(pending.id)
              onStaged(pending)
            }
            if (pending === null) lastStaged = null
          })
        }, 2500)
        try {
          ctx.effect(function () {
            return function () {
              clearInterval(timer)
              if (revealTimer !== null) clearInterval(revealTimer)
            }
          })
        } catch (error) {
          /* disposal is best-effort */
        }
      },
    }
  },
})
