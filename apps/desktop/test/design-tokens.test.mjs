// Design tokens (LIBRAVION-STABLE-S01-T2). The sheet is read as shipped, so a
// token that drifts fails here before it reaches a screenshot.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'

const source = name => readFileSync(new URL('../src/' + name, import.meta.url), 'utf8')
const sheet = source('design-tokens.css').replace(/\/\*[\s\S]*?\*\//g, '')
const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const block = (selector, text = sheet) => {
  const match = text.match(new RegExp(escapeRegExp(selector) + '\\s*\\{([^}]*)\\}'))
  assert.ok(match, 'block for ' + selector)
  return match[1]
}
const parse = text => Object.fromEntries(
  [...text.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)].map(match => [match[1], match[2].trim()]),
)
const root = parse(block(':root'))
const light = parse(block(":root[data-theme='light']"))
const themes = [['dark', root], ['light', light]]

const resolve = (name, theme, depth = 0) => {
  const raw = theme[name] ?? root[name]
  assert.ok(raw !== undefined, 'token ' + name)
  const reference = raw.match(/^var\((--[a-z0-9-]+)\)$/)
  if (reference && depth < 8) return resolve(reference[1], theme, depth + 1)
  return raw
}
const rgb = value => {
  const match = value.match(/^#([0-9a-fA-F]{6})$/)
  assert.ok(match, 'expected a hex colour, got ' + value)
  const n = parseInt(match[1], 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}
const channel = c => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }
const luminance = ([r, g, b]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
const contrast = (a, b) => {
  const first = luminance(rgb(a)), second = luminance(rgb(b))
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05)
}
const hue = value => {
  const [r, g, b] = rgb(value).map(c => c / 255)
  const max = Math.max(r, g, b), min = Math.min(r, g, b), delta = max - min
  if (delta === 0) return 0
  const raw = max === r ? ((g - b) / delta) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4
  return (raw * 60 + 360) % 360
}

const baseSurfaces = ['canvas', 'titlebar', 'sidebar', 'panel', 'elevated', 'inset']
const interactiveSurfaces = ['row-hover', 'row-selected']
const statuses = ['running', 'success', 'verified', 'reported', 'warning', 'danger', 'neutral', 'unknown']
const environments = ['cloud', 'local', 'remote', 'external', 'github-truth']
const elevations = ['flat', 'panel', 'dropdown', 'drawer', 'modal', 'toast']
const brandTokens = ['blue', 'blue-hover', 'blue-active', 'blue-soft', 'blue-soft-border', 'violet', 'violet-soft', 'violet-soft-border']
const textRoles = ['primary', 'secondary', 'muted', 'disabled', 'on-brand', 'link', 'link-hover']

test('every token follows the --lr-<group>-<role> naming', () => {
  const names = [...new Set([...sheet.matchAll(/(--[a-z0-9-]+)\s*:/g)].map(match => match[1]))]
  assert.ok(names.length >= 120, 'token count ' + names.length)
  for (const name of names) assert.match(name, /^--lr-[a-z0-9]+(-[a-z0-9]+)*$/, name)
})

test('both themes define the same semantic groups', () => {
  for (const [name, theme] of themes) {
    for (const surface of [...baseSurfaces, ...interactiveSurfaces]) assert.ok(theme['--lr-surface-' + surface], name + ' surface ' + surface)
    for (const border of ['subtle', 'default', 'strong', 'focus']) assert.ok(theme['--lr-border-' + border], name + ' border ' + border)
    for (const role of textRoles) assert.ok(theme['--lr-text-' + role], name + ' text ' + role)
    for (const status of statuses) {
      for (const part of ['fg', 'bg', 'border']) assert.ok(theme['--lr-status-' + status + '-' + part], name + ' status ' + status + ' ' + part)
    }
    for (const environment of environments) {
      for (const part of ['fg', 'bg', 'border']) assert.ok(theme['--lr-env-' + environment + '-' + part], name + ' env ' + environment + ' ' + part)
    }
    for (const elevation of elevations) assert.ok(theme['--lr-elevation-' + elevation], name + ' elevation ' + elevation)
    for (const token of brandTokens) assert.ok(theme['--lr-color-brand-' + token], name + ' brand ' + token)
  }
  for (const token of ['--lr-space-4', '--lr-radius-md', '--lr-font-sans', '--lr-font-mono', '--lr-weight-semibold', '--lr-duration-normal', '--lr-ease-standard', '--lr-z-modal', '--lr-focus-ring-width']) {
    assert.ok(root[token], token)
  }
  assert.equal(root['--lr-status-unknown-border-style'], 'dashed')
})

test('the dark base is graphite neutral and the accent stays blue-violet', () => {
  for (const surface of baseSurfaces) {
    const [r, g, b] = rgb(resolve('--lr-surface-' + surface, root))
    assert.ok(Math.max(r, g, b) - Math.min(r, g, b) <= 4, surface + ' is neutral')
  }
  for (const border of ['subtle', 'default', 'strong']) {
    const [r, g, b] = rgb(resolve('--lr-border-' + border, root))
    assert.ok(Math.max(r, g, b) - Math.min(r, g, b) <= 4, 'border ' + border + ' is neutral')
  }
  for (const [name, theme] of themes) {
    const blue = hue(resolve('--lr-color-brand-blue', theme))
    const violet = hue(resolve('--lr-color-brand-violet', theme))
    assert.ok(blue >= 210 && blue <= 250, name + ' brand blue hue ' + blue)
    assert.ok(violet >= 240 && violet <= 280, name + ' brand violet hue ' + violet)
  }
})

test('text meets WCAG AA on every base surface', () => {
  for (const [name, theme] of themes) {
    for (const surface of baseSurfaces) {
      const background = resolve('--lr-surface-' + surface, theme)
      for (const role of ['primary', 'secondary', 'muted', 'link']) {
        const ratio = contrast(resolve('--lr-text-' + role, theme), background)
        assert.ok(ratio >= 4.5, name + ' ' + role + ' on ' + surface + ': ' + ratio.toFixed(2))
      }
    }
  }
})

test('primary and secondary text meet WCAG AA on the hover and selected rows', () => {
  for (const [name, theme] of themes) {
    for (const surface of interactiveSurfaces) {
      const background = resolve('--lr-surface-' + surface, theme)
      for (const role of ['primary', 'secondary']) {
        const ratio = contrast(resolve('--lr-text-' + role, theme), background)
        assert.ok(ratio >= 4.5, name + ' ' + role + ' on ' + surface + ': ' + ratio.toFixed(2))
      }
    }
  }
})

test('interactive states read muted text as secondary, so AA holds on hover and selected rows', () => {
  const styles = source('styles.css').replace(/\/\*[\s\S]*?\*\//g, '')
  for (const selector of [
    'button:hover small', 'button:hover p',
    'tr:hover small', 'tr:hover p',
    '.agent-picker-item:hover small', '.agent-picker-item.is-selected small',
    '.alpha2-session-row:hover small', '.alpha2-session-row.is-active small',
    '.alpha2-project-row:hover small', '.alpha2-project-row.is-active small',
    '.alpha2-recent-row:hover small', '.alpha2-recent-row:hover p',
    '.control-chip.is-idle:hover',
    '.alpha2-dock-profile-settings:hover kbd',
    '.alpha2-dock-profile-trigger:hover .alpha2-dock-profile-chevron',
    '.task-row.selected small', '.profile-card.selected small',
  ]) {
    assert.ok(styles.includes(selector), 'interactive rule for ' + selector)
  }
  assert.match(styles, /button:hover small[\s\S]*?color:var\(--lr-text-secondary\)/)
  for (const [name, theme] of themes) {
    for (const surface of interactiveSurfaces) {
      const background = resolve('--lr-surface-' + surface, theme)
      const ratio = contrast(resolve('--lr-text-secondary', theme), background)
      assert.ok(ratio >= 4.5, name + ' secondary on ' + surface + ': ' + ratio.toFixed(2))
    }
  }
})

test('the global muted token is unchanged and stays out of the interactive states', () => {
  const muted = resolve('--lr-text-muted', root)
  for (const surface of interactiveSurfaces) {
    const ratio = contrast(muted, resolve('--lr-surface-' + surface, root))
    assert.ok(ratio > 3.9 && ratio < 4.5, surface + ': ' + ratio.toFixed(2) + ' is the gap the interactive rules avoid')
  }
})

test('every status and environment chip meets WCAG AA on its own fill', () => {
  for (const [name, theme] of themes) {
    for (const group of ['status', 'env']) {
      for (const key of group === 'status' ? statuses : environments) {
        const ratio = contrast(resolve('--lr-' + group + '-' + key + '-fg', theme), resolve('--lr-' + group + '-' + key + '-bg', theme))
        assert.ok(ratio >= 4.5, name + ' ' + group + ' ' + key + ': ' + ratio.toFixed(2))
      }
    }
  }
})

test('brand fills and the focus ring stay readable', () => {
  for (const [name, theme] of themes) {
    const onBrand = resolve('--lr-text-on-brand', theme)
    for (const fill of ['--lr-color-brand-blue', '--lr-color-brand-blue-active']) {
      const ratio = contrast(onBrand, resolve(fill, theme))
      assert.ok(ratio >= 4.5, name + ' label on ' + fill + ': ' + ratio.toFixed(2))
    }
    const link = resolve('--lr-text-link', theme)
    for (const fill of ['--lr-color-brand-blue-soft', '--lr-color-brand-violet-soft']) {
      const ratio = contrast(link, resolve(fill, theme))
      assert.ok(ratio >= 4.5, name + ' link on ' + fill + ': ' + ratio.toFixed(2))
    }
    for (const surface of [...baseSurfaces, ...interactiveSurfaces]) {
      const ratio = contrast(resolve('--lr-border-focus', theme), resolve('--lr-surface-' + surface, theme))
      assert.ok(ratio >= 3, name + ' focus ring on ' + surface + ': ' + ratio.toFixed(2))
    }
  }
})

test('the theme sheets alias tokens and carry no colour of their own', () => {
  for (const file of ['styles.css', 'alpha2.css']) {
    const text = source(file).replace(/\/\*[\s\S]*?\*\//g, '')
    const blocks = [...text.matchAll(/:root[^{]*\{([^}]*)\}/g)].map(match => match[1])
    assert.ok(blocks.length >= 1, file + ' has a :root block')
    for (const body of blocks) {
      assert.doesNotMatch(body, /#[0-9a-fA-F]{3,8}/, file + ' keeps a hex colour in a theme block')
      assert.doesNotMatch(body, /rgba?\(/, file + ' keeps an rgb colour in a theme block')
      for (const [property, value] of Object.entries(parse(body + ';'))) {
        if (property.startsWith('--alpha2-')) continue
        assert.match(value, /^var\(--lr-[a-z0-9-]+\)$/, file + ' ' + property)
      }
    }
  }
})

test('the token sheet loads first in the shipped entry and in both harness entries', () => {
  assert.match(source('main.tsx'), /import '\.\/design-tokens\.css'\s*\r?\nimport '\.\/styles\.css'/)
  for (const entry of ['main.tsx', 'narrow-window.tsx']) {
    const harness = readFileSync(new URL('../harness/' + entry, import.meta.url), 'utf8')
    assert.match(harness, /import '\.\.\/src\/design-tokens\.css'\s*\r?\nimport '\.\.\/src\/styles\.css'/, entry)
  }
})

test('keyboard focus and reduced motion are supported by the sheet', () => {
  assert.match(sheet, /:where\(:focus-visible\)\s*\{[^}]*outline:[^}]*var\(--lr-border-focus\)/)
  assert.match(sheet, /@media \(prefers-reduced-motion: reduce\)/)
  assert.match(sheet, /animation-duration:\s*1ms\s*!important/)
  assert.match(sheet, /transition-duration:\s*1ms\s*!important/)
})

// Every sheet that ships with the app, read from the directory: a new sheet
// must not be able to skip the scale.
const FEATURE_SHEETS = readdirSync(new URL('../src/', import.meta.url))
  .filter(name => name.endsWith('.css') && !['design-tokens.css', 'component-tokens.css'].includes(name))
  .sort()

test('every font size in the feature sheets comes from the type scale', () => {
  for (const name of FEATURE_SHEETS) {
    const text = source(name)
    for (const match of text.matchAll(/font(?:-size)?\s*:([^;}]*)/g)) {
      const value = match[1]
      const raw = value.match(/(?<![-\w.])(\d+(?:\.\d+)?)px/)
      assert.equal(raw, null, name + ' uses a raw font size: ' + value.trim())
    }
  }
})

test('the semantic font names point into the type scale', () => {
  for (const name of ['--lr-font-size-wordmark', '--lr-font-size-page-title', '--lr-font-size-section-title',
    '--lr-font-size-kpi-value', '--lr-font-size-body', '--lr-font-size-table-cell',
    '--lr-font-size-table-header', '--lr-font-size-badge', '--lr-font-size-caption', '--lr-font-size-mono']) {
    assert.match(root[name], /^var\(--lr-type-[\d-]+\)$/, name + ' reads the scale')
    const size = resolve(name, root)
    assert.match(size, /^\d+(?:\.\d+)?px$/, name + ' resolves to a size')
  }
})
