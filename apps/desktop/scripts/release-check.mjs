#!/usr/bin/env node
// Fail-closed preflight for the manual Track A release workflow.
// Usage: node release-check.mjs --channel preview --version 0.2.0-preview.1 [--local]

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import {
  parseCargoPackageVersion,
  parsePersistenceFormatVersion,
  parseWorkspaceSchemaVersion,
  preflightRelease,
} from './release-policy.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

function argValue(name) {
  const index = process.argv.indexOf(`--${name}`)
  return index >= 0 ? process.argv[index + 1] : undefined
}

export function runPreflight({ repoRoot = root, env = process.env, channel, version, local = false }) {
  const cargoToml = readFileSync(resolve(repoRoot, 'apps/desktop/src-tauri/Cargo.toml'), 'utf8')
  const tauri = JSON.parse(readFileSync(resolve(repoRoot, 'apps/desktop/src-tauri/tauri.conf.json'), 'utf8'))
  const store = readFileSync(resolve(repoRoot, 'apps/desktop/src-tauri/src/store.rs'), 'utf8')
  const updatesSource = readFileSync(resolve(repoRoot, 'apps/desktop/src-tauri/src/updates.rs'), 'utf8')
  const schemaVersion = parseWorkspaceSchemaVersion(store)
  const persistenceVersion = parsePersistenceFormatVersion(updatesSource)
  const result = preflightRelease({
    channel,
    version,
    cargoVersion: parseCargoPackageVersion(cargoToml),
    tauri,
    pubkey: env.LIBRAVION_UPDATER_PUBKEY,
    privateKey: env.TAURI_SIGNING_PRIVATE_KEY,
    local,
  })
  if (!schemaVersion) result.errors.push('无法读取 store.rs 的 WORKSPACE_SCHEMA_VERSION')
  if (!persistenceVersion) result.errors.push('无法读取 updates.rs 的 PERSISTENCE_FORMAT_VERSION')
  return {
    ...result,
    ok: result.errors.length === 0,
    schemaVersion,
    persistenceVersion,
  }
}

function main() {
  const channel = argValue('channel')
  const version = argValue('version')
  if (!channel || !version) throw new Error('需要 --channel 与 --version')
  const result = runPreflight({
    channel,
    version,
    local: process.argv.includes('--local'),
  })
  if (!result.ok) {
    for (const error of result.errors) console.error(`RELEASE PREFLIGHT: ${error}`)
    process.exit(1)
  }
  console.log(JSON.stringify({ ok: true, channel, version, schemaVersion: result.schemaVersion, persistenceVersion: result.persistenceVersion }))
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main()
  } catch (error) {
    console.error(`release-check: ${error.message}`)
    process.exit(1)
  }
}
