import https from 'node:https'
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
const root = process.argv[2]
const ca = fs.readFileSync(path.join(root, 'rehearsal-ca.pem'))
const base = 'https://127.0.0.1:47848'
const repo = 'waynewayne893/Libravion'
function read (url) {
  assert.equal(new URL(url).origin, base)
  return new Promise((resolve, reject) => {
    const req = https.get(url, { ca, rejectUnauthorized: true, timeout: 8000 }, res => {
      if (res.statusCode !== 200) { res.resume(); reject(new Error('Unexpected HTTP ' + res.statusCode)); return }
      const chunks = []
      res.on('data', data => chunks.push(data))
      res.on('error', reject)
      res.on('end', () => resolve(Buffer.concat(chunks)))
    })
    req.on('timeout', () => req.destroy(new Error('TLS fixture timed out')))
    req.on('error', reject)
  })
}
async function listing () {
  for (let i = 0; i < 12; i++) {
    try { return await read(base + '/repos/' + repo + '/releases?per_page=100') }
    catch (err) {
      if (err.code !== 'ECONNREFUSED' || i === 11) throw err
      await new Promise(resolve => setTimeout(resolve, 300))
    }
  }
}
const releases = JSON.parse(await listing())
assert.deepEqual(releases.map(r => r.tag_name).sort(), ['v0.2.0-preview.1', 'v0.2.0-preview.2'])
for (const release of releases) {
  assert.equal(release.draft, false)
  assert.equal(release.prerelease, true)
  const manifest = JSON.parse(await read(release.assets[0].browser_download_url))
  assert.equal(release.tag_name, 'v' + manifest.version)
  assert.equal(manifest.channel, 'preview')
  assert.equal(manifest.schemaVersion, 9)
  assert.equal(manifest.persistenceVersion, 1)
  assert.equal(manifest.commit, process.env.GITHUB_SHA)
  const installer = await read(manifest.platforms['windows-x86_64'].url)
  assert.equal(createHash('sha256').update(installer).digest('hex'), manifest.sha256)
  console.log('Verified loopback HTTPS and installer hash: ' + manifest.version)
}
