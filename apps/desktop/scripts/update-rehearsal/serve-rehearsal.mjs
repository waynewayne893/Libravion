import https from 'node:https'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const base = path.dirname(fileURLToPath(import.meta.url))
const address = 'https://127.0.0.1:47848'
const repo = 'waynewayne893/Libravion'
const versions = ['0.2.0-preview.1', '0.2.0-preview.2']
const files = new Map()
const releases = []
for (const version of versions) {
  const tag = 'v' + version
  const prefix = '/' + repo + '/releases/download/' + tag + '/'
  const exe = 'Libravion_' + version + '_x64-setup.exe'
  const manifest = JSON.parse(fs.readFileSync(path.join(base, 'feeds', tag, 'latest.json'), 'utf8'))
  const file = path.join(base, 'feeds', tag, exe)
  if (manifest.version !== version || manifest.platforms?.['windows-x86_64']?.url !== address + prefix + exe || !fs.statSync(file).isFile()) {
    throw new Error('Incomplete isolated feed: ' + tag)
  }
  files.set(prefix + 'latest.json', {json:manifest})
  files.set(prefix + exe, {file})
  releases.push({ tag_name: tag, draft: false, prerelease: true, html_url: address + prefix, assets: [{name:'latest.json',browser_download_url:address + prefix + 'latest.json'}] })
}
const server = https.createServer({
  key: fs.readFileSync(path.join(base, 'mock-https-key.pem')),
  cert: fs.readFileSync(path.join(base, 'mock-https-cert.pem'))
}, (req,res) => {
  if (req.method !== 'GET') { res.writeHead(405).end(); return }
  if (req.url === '/repos/' + repo + '/releases?per_page=100') {
    res.writeHead(200, {'content-type':'application/json'}).end(JSON.stringify(releases)); return
  }
  const allowed = files.get(req.url)
  if (!allowed) { res.writeHead(404).end(); return }
  if (allowed.json) { res.writeHead(200, {'content-type':'application/json'}).end(JSON.stringify(allowed.json)); return }
  res.writeHead(200, {'content-type':'application/octet-stream','content-length':fs.statSync(allowed.file).size})
  fs.createReadStream(allowed.file).pipe(res)
})
server.listen(47848, '127.0.0.1', () => console.log('Isolated Libravion HTTPS feed ready'))
