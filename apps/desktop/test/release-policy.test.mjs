import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  buildUpdaterManifest,
  installerFilename,
  parseCargoPackageVersion,
  parseWorkspaceSchemaVersion,
  preflightRelease,
  releaseDownloadUrl,
  releaseTag,
  validateChannelVersion,
} from '../scripts/release-policy.mjs'
import { generateManifestFiles } from '../scripts/generate-latest-json.mjs'
import { runPreflight } from '../scripts/release-check.mjs'

const repoRoot = fileURLToPath(new URL('../../..', import.meta.url))
const tauri = JSON.parse(readFileSync(join(repoRoot, 'apps/desktop/src-tauri/tauri.conf.json'), 'utf8'))
const cargo = readFileSync(join(repoRoot, 'apps/desktop/src-tauri/Cargo.toml'), 'utf8')
const version = parseCargoPackageVersion(cargo)
const SHA = 'a'.repeat(40)
const DIGEST = 'b'.repeat(64)

function validInput(overrides = {}) {
  return {
    version: '1.2.3',
    channel: 'stable',
    commit: SHA,
    notes: '更新说明\n- 保留数据',
    pubDate: '2026-12-20T08:00:00Z',
    signature: 'dummy-signature',
    sha256: DIGEST,
    schemaVersion: 9,
    persistenceVersion: 1,
    url: releaseDownloadUrl('1.2.3'),
    ...overrides,
  }
}

test('Mac-only manifest binds its archive, build and digest independently of Windows', () => {
  const url = releaseDownloadUrl('1.2.3', 'Libravion.app.tar.gz')
  const manifest = buildUpdaterManifest(validInput({ macBuild: 420, url }))
  assert.deepEqual(Object.keys(manifest.platforms), ['darwin-aarch64'])
  assert.deepEqual(manifest.platforms['darwin-aarch64'], { url, signature: 'dummy-signature', sha256: DIGEST, build: 420 })
  for (const macBuild of [0, -1, 1.5, 1e10, '420']) assert.throws(() => buildUpdaterManifest(validInput({ macBuild, url })))
  assert.throws(() => buildUpdaterManifest(validInput({ macBuild: 420 })))
})

test('channel/version naming policy is strict and tags use v prefix', () => {
  assert.equal(validateChannelVersion('stable', '1.2.3').ok, true)
  assert.equal(validateChannelVersion('stable', '1.2.3-preview.1').ok, false)
  assert.equal(validateChannelVersion('preview', '1.2.3-preview.1').ok, true)
  assert.equal(validateChannelVersion('preview', '1.2.3-preview.0').ok, false)
  assert.equal(validateChannelVersion('preview', '1.2.3-preview').ok, false)
  assert.equal(validateChannelVersion('preview', 'v1.2.3-preview.1').ok, false)
  assert.equal(releaseTag('1.2.3-preview.1'), 'v1.2.3-preview.1')
  assert.equal(installerFilename('1.2.3-preview.1'), 'Libravion_1.2.3-preview.1_x64-setup.exe')
})

test('updater manifest binds channel, commit, SHA-256 and exact repository download URL', () => {
  const manifest = buildUpdaterManifest(validInput())
  assert.equal(manifest.version, '1.2.3')
  assert.equal(manifest.channel, 'stable')
  assert.equal(manifest.commit, SHA)
  assert.equal(manifest.sha256, DIGEST)
  assert.equal(manifest.persistenceVersion, 1)
  assert.equal(manifest.platforms['windows-x86_64'].signature, 'dummy-signature')
  assert.equal(manifest.platforms['windows-x86_64'].url, releaseDownloadUrl('1.2.3'))
  assert.equal(manifest.pub_date, '2026-12-20T08:00:00.000Z')
  for (const patch of [
    { signature: '' },
    { commit: 'A'.repeat(40) },
    { sha256: 'xyz' },
    { channel: 'preview' },
    { url: 'https://example.invalid/Libravion.exe' },
    { schemaVersion: 0 },
    { persistenceVersion: 0 },
  ]) {
    assert.throws(() => buildUpdaterManifest(validInput(patch)), JSON.stringify(patch))
  }
})

test('generator reads the real installer bytes, signature sidecar and notes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'libravion-release-test-'))
  try {
    const installer = join(dir, installerFilename('1.2.3'))
    const signature = `${installer}.sig`
    const notes = join(dir, 'notes.md')
    writeFileSync(installer, 'signed-installer-placeholder')
    writeFileSync(signature, '  signature-from-tauri-signer  \n')
    writeFileSync(notes, '## Changes\n- keep data')
    const { manifest, sha256 } = generateManifestFiles({
      spec: {
        channel: 'stable',
        version: '1.2.3',
        commit: SHA,
        'schema-version': '9',
        'persistence-version': '1',
        installer,
        signature,
        'notes-file': notes,
      },
    })
    assert.equal(sha256, createHash('sha256').update('signed-installer-placeholder').digest('hex'))
    assert.equal(manifest.sha256, sha256)
    assert.equal(manifest.notes, '## Changes\n- keep data')
    assert.equal(manifest.platforms['windows-x86_64'].signature, 'signature-from-tauri-signer')
    assert.equal(manifest.platforms['windows-x86_64'].url, releaseDownloadUrl('1.2.3'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Darwin feed adds a separately signed app archive without changing Windows', () => {
  const dir = mkdtempSync(join(tmpdir(), 'libravion-dual-feed-'))
  try {
    const installer = join(dir, installerFilename('1.2.3'))
    const archive = join(dir, 'Libravion.app.tar.gz')
    const spec = {
      channel: 'stable', version: '1.2.3', commit: SHA, 'schema-version': '10', 'persistence-version': '1',
      installer, signature: installer + '.sig', 'notes-file': join(dir, 'notes'),
    }
    for (const [name, value] of [[installer, 'windows'], [spec.signature, 'windows-fixture-sig'],
      [spec['notes-file'], 'changes'], [archive, 'mac'], [archive + '.sig', 'mac-fixture-sig']]) {
      writeFileSync(name, value)
    }
    const original = generateManifestFiles({ spec }).manifest
    const both = { ...spec, 'macos-archive': archive, 'macos-signature': archive + '.sig' }
    const { manifest } = generateManifestFiles({ spec: both })
    assert.equal(manifest.sha256, original.sha256)
    assert.deepEqual(manifest.platforms['windows-x86_64'], original.platforms['windows-x86_64'])
    assert.deepEqual(manifest.platforms['darwin-aarch64'], {
      url: releaseDownloadUrl('1.2.3', 'Libravion.app.tar.gz'),
      signature: 'mac-fixture-sig', sha256: createHash('sha256').update('mac').digest('hex'),
    })
    for (const patch of [{ 'macos-signature': '' }, { 'macos-signature': spec.signature },
      { 'macos-archive': installer }, { 'macos-archive': 'Libravion.dmg' }]) {
      assert.throws(() => generateManifestFiles({ spec: { ...both, ...patch } }))
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('release preflight rejects unsigned/misconfigured releases', () => {
  const good = {
    channel: 'stable',
    version: '1.2.3',
    cargoVersion: '1.2.3',
    tauri: { ...tauri, version: '1.2.3' },
    pubkey: 'dummy-public-key',
    privateKey: 'dummy-private-key',
  }
  const ok = preflightRelease(good)
  assert.deepEqual(ok.errors, [])
  const missing = preflightRelease({ ...good, pubkey: '', privateKey: '' })
  assert.equal(missing.ok, false)
  assert.ok(missing.errors.some(error => error.includes('TAURI_SIGNING_PRIVATE_KEY')))
  assert.ok(missing.errors.some(error => error.includes('LIBRAVION_UPDATER_PUBKEY')))
  const noSignedVersion = preflightRelease({
    ...good,
    tauri: { ...tauri, plugins: { updater: { ...tauri.plugins.updater, requireSignedVersion: false } } },
  })
  assert.equal(noSignedVersion.ok, false)
  assert.ok(noSignedVersion.errors.some(error => error.includes('requireSignedVersion')))
})

test('repository version fields, schema constant and local preflight agree', () => {
  assert.equal(tauri.version, version)
  const schema = parseWorkspaceSchemaVersion(
    readFileSync(join(repoRoot, 'apps/desktop/src-tauri/src/store.rs'), 'utf8'),
  )
  assert.equal(schema, 14)
  const safety = readFileSync(join(repoRoot, 'apps/desktop/src-tauri/src/workflow_v14.sql'), 'utf8')
  assert.match(safety, /PRAGMA user_version=14;\s*$/)
  for (const name of ['workflow_interlock', 'workflow_relay', 'workflow_relay_history']) {
    assert.ok(safety.includes('CREATE TABLE ' + name + '('), name)
  }
  const migration = readFileSync(join(repoRoot, 'apps/desktop/src-tauri/src/workflow_v13.sql'), 'utf8')
  assert.match(migration, /PRAGMA user_version=13;\s*$/)
  for (const name of ['workflows', 'workflow_events', 'workflow_attempts', 'workflow_previews']) {
    assert.ok(migration.includes('CREATE TABLE ' + name + '('), name)
  }
  const terminal = readFileSync(join(repoRoot, 'apps/desktop/src-tauri/src/human_terminal_v13.sql'), 'utf8')
  assert.match(terminal, /CREATE TABLE human_terminal_runs\s*\(/)
  assert.equal(tauri.bundle.createUpdaterArtifacts, true)
  assert.equal(tauri.plugins.updater.requireSignedVersion, true)
  const channel = version.includes('-preview.') ? 'preview' : 'stable'
  const result = runPreflight({ repoRoot, env: {}, channel, version, local: true })
  assert.deepEqual(result.errors, [])
  assert.equal(result.schemaVersion, schema)
  assert.equal(result.persistenceVersion, 2)
})

test('manual release workflow only creates drafts and uploads signed updater metadata', () => {
  const yaml = readFileSync(join(repoRoot, '.github/workflows/track-a-release.yml'), 'utf8')
  assert.match(yaml, /workflow_dispatch:/)
  assert.doesNotMatch(yaml, /^\s*push:/m)
  assert.match(yaml, /releaseDraft:\s*true/)
  assert.match(yaml, /prerelease:\s*\$\{\{\s*inputs\.channel == 'preview'\s*\}\}/)
  assert.match(yaml, /uploadUpdaterJson:\s*false/)
  assert.match(yaml, /generate-latest-json\.mjs/)
  assert.match(yaml, /release-check\.mjs/)
  assert.match(yaml, /release upload/)
  assert.doesNotMatch(yaml, /release edit[^\n]*--draft\s*=?\s*false/)
  assert.doesNotMatch(yaml, /release publish|gh release create/)
})
