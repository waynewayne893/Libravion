// A reference is only a manual pointer. Never open it, derive a successful
// status from it, or substitute it for an independent stop or review record.
const root = 'https://github.com/'
const repoPath = /^([\w-]{1,39})\/([\w.-]{1,100})\/(.+)$/
const positive = (id: string) => /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id))

export function githubKind(url: string): string | null {
  if (!url.startsWith(root) || url.length > root.length + 192 || /\s/.test(url)) return null
  const parts = repoPath.exec(url.slice(root.length))
  if (!parts || parts[2] === '.' || parts[2] === '..') return null
  const path = parts[3]!
  if (/^commit\/0{40}$/.test(path)) return null
  if (/^commit\/[a-fA-F\d]{40}$/.test(path)) return '提交'
  const run = /^(issues|pull|actions\/runs)\/(\d+)$/.exec(path)
  if (run && positive(run[2]!)) return run[1] === 'issues' ? 'Issue' : run[1] === 'pull' ? 'PR' : 'Actions 运行'
  const tag = /^releases\/tag\/([a-zA-Z0-9][\w.-]{0,95})$/.exec(path)?.[1]
  return tag && !tag.includes('..') && !tag.endsWith('.') && !/\.lock$/i.test(tag) ? 'Release' : null
}

export function normalizeEvidence(value: string) {
  const address = value.trim()
  const prefix = /^https:\/\/github\.com\/[^/]+\/[^/]+\/releases\/tag\//i.exec(address)?.[0]
  return prefix ? prefix.toLowerCase() + address.slice(prefix.length) : address.toLowerCase()
}

export function relayEvidence(issue: string, values: string[]): boolean {
  if (values.length < 1 || values.length > 4 || new Set(values).size !== values.length ||
      githubKind(issue) !== 'Issue') return false
  const repo = issue.slice(0, issue.lastIndexOf('/issues/') + 1)
  const comment = issue + '#issuecomment-'
  return values.every(url => {
    if (url.startsWith(comment)) {
      const id = url.slice(comment.length)
      return url.length <= 224 && /^[1-9]\d{0,19}$/.test(id) && BigInt(id) <= 18446744073709551615n
    }
    return url !== issue && url.startsWith(repo) && !!githubKind(url)
  })
}
