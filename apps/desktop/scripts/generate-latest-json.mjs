#!/usr/bin/env node
// Generate the per-release Tauri static updater manifest and integrity data.
// Usage: node generate-latest-json.mjs --channel preview --version 0.2.0-preview.1
//          --commit <40hex> --schema-version 9 --notes-file notes.md
//          --installer path/Libravion_..._x64-setup.exe --signature path.exe.sig
//          --output latest.json [--macos-archive Libravion.app.tar.gz --macos-signature path.sig]

import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  buildUpdaterManifest,
  installerFilename,
  parsePersistenceFormatVersion,
  parseWorkspaceSchemaVersion,
  releaseDownloadUrl,
} from './release-policy.mjs'

function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (!arg.startsWith('--')) throw new Error(`unexpected argument: ${arg}`)
    const key = arg.slice(2)
    const value = argv[i + 1]
    if (value === undefined || value.startsWith('--')) throw new Error(`missing value for ${arg}`)
    out[key] = value
    i += 1
  }
  return out
}

function required(args, key) {
  const value = args[key]
  if (!value) throw new Error(`missing required --${key}`)
  return value
}

export function generateManifestFiles({ spec }) {
  const channel = required(spec, 'channel')
  const version = required(spec, 'version')
  const commit = required(spec, 'commit')
  const schemaVersion = Number(required(spec, 'schema-version'))
  const persistenceVersion = Number(required(spec, 'persistence-version'))
  const installerPath = required(spec, 'installer')
  const signaturePath = required(spec, 'signature')
  const notes = readFileSync(required(spec, 'notes-file'), 'utf8')
  const installer = readFileSync(installerPath)
  const sha256 = createHash('sha256').update(installer).digest('hex')
  const macBuild = 'mac-build' in spec ? Number(required(spec, 'mac-build')) : undefined
  const expectedFilename = macBuild !== undefined ? 'Libravion.app.tar.gz' : installerFilename(version)
  if (basename(installerPath) !== expectedFilename) {
    throw new Error(`安装包文件名必须为 ${expectedFilename}`)
  }
  const signature = readFileSync(signaturePath, 'utf8').trim()
  const manifest = buildUpdaterManifest({
    version,
    channel,
    commit,
    notes,
    pubDate: new Date().toISOString(),
    signature,
    sha256,
    schemaVersion,
    persistenceVersion,
    macBuild,
    url: releaseDownloadUrl(version, expectedFilename),
  })
  // Keep the historical Windows digest. A Darwin archive always has a
  // distinct digest and signed version, never the install DMG or dependency.
  if ('macos-archive' in spec || 'macos-signature' in spec) {
    if (macBuild !== undefined) throw new Error('重复的 Mac 更新包')
    const build = 'macos-build' in spec ? Number(required(spec, 'macos-build')) : undefined
    if (build !== undefined && (!Number.isSafeInteger(build) || build <= 0 || build > 9999999999)) {
      throw new Error('无效的 Mac Build')
    }
    const archive = required(spec, 'macos-archive')
    const sidecar = required(spec, 'macos-signature')
    if (basename(archive) !== 'Libravion.app.tar.gz') throw new Error('预期 Libravion.app.tar.gz')
    const macSignature = readFileSync(sidecar, 'utf8').trim()
    if (!macSignature || macSignature === signature) throw new Error('需要独立的 macOS 更新签名')
    const bytes = readFileSync(archive)
    if (!bytes.length) throw new Error('macOS 更新包为空')
    manifest.platforms['darwin-aarch64'] = {
      url: releaseDownloadUrl(version, basename(archive)),
      signature: macSignature,
      ...(build === undefined ? {} : { build }),
      sha256: createHash('sha256').update(bytes).digest('hex'),
    }
  }
  return { manifest, sha256 }
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  if (!args['schema-version']) {
    const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
    const store = readFileSync(resolve(root, 'apps/desktop/src-tauri/src/store.rs'), 'utf8')
    const schemaVersion = parseWorkspaceSchemaVersion(store)
    if (!schemaVersion) throw new Error('无法从 store.rs 读取 WORKSPACE_SCHEMA_VERSION')
    args['schema-version'] = String(schemaVersion)
  }
  if (!args['persistence-version']) {
    const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
    const updates = readFileSync(resolve(root, 'apps/desktop/src-tauri/src/updates.rs'), 'utf8')
    const persistenceVersion = parsePersistenceFormatVersion(updates)
    if (!persistenceVersion) throw new Error('无法从 updates.rs 读取 PERSISTENCE_FORMAT_VERSION')
    args['persistence-version'] = String(persistenceVersion)
  }
  const { manifest, sha256 } = generateManifestFiles({ spec: args })
  const output = required(args, 'output')
  writeFileSync(output, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  console.log(JSON.stringify({ output, sha256, version: manifest.version, channel: manifest.channel }))
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main()
  } catch (error) {
    console.error(`generate-latest-json: ${error.message}`)
    process.exit(1)
  }
}
