/**
 * Bundle manifest checks, runnable without DSH: `node scripts/validate.mjs .`
 *
 * These are the rules a third-party DSH bundle has to satisfy before the app
 * will load it (see the DSH plugin docs): a module package, an icon that fits
 * the size cap, a patch file, localized meta for every supported locale, a
 * detail page, and host code that imports only `node:*` builtins and relative
 * files — `@deepseek-ai/*` lives inside app.asar and cannot be resolved.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const root = process.argv[2] ?? '.'
const problems = []
const report = (label, ok, detail = '') => {
  if (!ok) problems.push(detail === '' ? label : `${label}: ${detail}`)
  console.log(`${ok ? 'ok  ' : 'FAIL'}: ${label}${ok || detail === '' ? '' : ` (${detail})`}`)
}

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(join(root, file), 'utf8'))
  } catch (error) {
    report(`json ${file}`, false, error.message)
    return null
  }
}

const isFile = (file) => statSync(join(root, file)).isFile()
const exists = (file) => {
  try { return isFile(file) } catch { return false }
}
const existsDir = (dir) => {
  try { return statSync(join(root, dir)).isDirectory() } catch { return false }
}

const manifest = readJson('package.json')
report('package.json is valid JSON', manifest !== null)
if (manifest === null) process.exit(1)

report('type is module', manifest.type === 'module', manifest.type)
report('main file exists', typeof manifest.main === 'string' && exists(manifest.main), manifest.main)
report('icon file exists', typeof manifest.icon === 'string' && exists(manifest.icon), manifest.icon)
report('icon under 256 KiB', typeof manifest.icon === 'string' && exists(manifest.icon)
  && statSync(join(root, manifest.icon)).size <= 256 * 1024)
report('bundle patch exists', exists('cordis.patch.yml'))
report('manifestVersion is 1', manifest.dsh?.manifestVersion === 1, String(manifest.dsh?.manifestVersion))
report('bundle patch is declared', manifest.dsh?.bundle?.patch === './cordis.patch.yml', manifest.dsh?.bundle?.patch)
report('exports "."', manifest.exports?.['.'] === './lib/index.js', manifest.exports?.['.'])
report('exports "./client"', manifest.exports?.['./client'] === './client.js', manifest.exports?.['./client'])
report('client bundle exists', exists('client.js'))
report('client platform is web', manifest.dsh?.client?.platform === 'web', String(manifest.dsh?.client?.platform))
report('exports "./icon"', typeof manifest.exports?.['./icon'] === 'string')
report('exports "./package.json"', manifest.exports?.['./package.json'] === './package.json')
report('exports "./locale/*.json"', typeof manifest.exports?.['./locale/*.json'] === 'string')
report('license file exists', exists('LICENSE'))
report('README exists', exists('README.md'))
report('CHANGELOG exists', exists('CHANGELOG.md'))

// Host code must be loadable from outside app.asar: node builtins and relative
// modules only.
for (const file of readdirSync(join(root, 'lib')).filter((name) => name.endsWith('.js'))) {
  const source = readFileSync(join(root, 'lib', file), 'utf8')
  const specifiers = [...source.matchAll(/^\s*import\s[^'"]*['"]([^'"]+)['"]/gm)].map((match) => match[1])
  const foreign = specifiers.filter((specifier) => !specifier.startsWith('node:') && !specifier.startsWith('.'))
  report(`lib/${file} imports only node: and relative modules`, foreign.length === 0, foreign.join(', '))
}

// The browser half is loaded through window.__ModuleLoader__, not Node: it may
// only require the host-provided module table (react and friends).
if (exists('client.js')) {
  const client = readFileSync(join(root, 'client.js'), 'utf8')
  report('client registers through __ModuleLoader__', client.includes('window.__ModuleLoader__.load('))
  report('client requires no @deepseek-ai module', !client.includes('@deepseek-ai/'))
  report('client requires react', /require\(['"]react['"]\)/.test(client))
  report('client.js is packed', (manifest.files ?? []).includes('client.js'), 'add "client.js" to files')
  const views = ['settings.section', 'sidebar.panellist', 'main']
  for (const slot of views) {
    report(`client registers ${slot}`, client.includes(`name: '${slot}'`) || client.includes(`name: "${slot}"`))
  }
}

const patch = readFileSync(join(root, 'cordis.patch.yml'), 'utf8')
report('patch inserts the plugin', /id:\s*printer-chat\b/.test(patch))
report('patch names the package', new RegExp(`name:\\s*${manifest.name}\\b`).test(patch))

for (const locale of ['en', 'zh']) {
  const data = readJson(`locale/${locale}.json`)
  if (data === null) continue
  report(`${locale} meta.title`, typeof data.meta?.title === 'string' && data.meta.title !== '')
  report(`${locale} meta.description`, typeof data.meta?.description === 'string' && data.meta.description !== '')
  const detail = data.meta?.detail
  report(`${locale} meta.detail exists`, typeof detail === 'string' && exists(detail), detail)
  if (typeof detail === 'string' && exists(detail)) {
    report(`${locale} meta.detail under 1 MiB`, statSync(join(root, detail)).size < 1024 * 1024)
  }
}

const tests = existsDir('test') ? readdirSync(join(root, 'test')).filter((name) => name.endsWith('.mjs')) : []
report('unit tests exist', tests.length > 0, tests.join(', '))

console.log(problems.length === 0 ? '\nRESULT: OK' : `\nRESULT: FAILED\n  - ${problems.join('\n  - ')}`)
process.exit(problems.length === 0 ? 0 : 1)
