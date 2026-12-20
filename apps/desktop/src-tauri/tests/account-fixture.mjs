// Process fixture for the Agent & Account Center offline tests only. It speaks
// the documented Codex app-server account surface with synthetic values taken
// from the public protocol examples. No real runtime, account or network.
import { createInterface } from 'node:readline'
import assert from 'node:assert/strict'

const emit = v => console.log(JSON.stringify(v))
const mode = process.argv[2] ?? 'chatgpt'

const accounts = {
  chatgpt: {
    account: { type: 'chatgpt', email: 'user@example.com', planType: 'pro', workspaceName: 'Acme' },
    userId: 'acct_123',
    requiresOpenaiAuth: true,
    workspaceRouting: null,
  },
  apiKey: { account: { type: 'apiKey' }, userId: null, requiresOpenaiAuth: true, workspaceRouting: null },
  signedOut: { account: null, requiresOpenaiAuth: true },
}
// `signedOut` answers without an account, `accountError` fails the account
// read; every other mode starts from the signed-in ChatGPT account (or the
// API-key account for `apiKey`), so the fixture crashes if quota or usage is
// ever requested for a mode that has no account.
const signedIn = m => m !== 'signedOut' && m !== 'accountError'
const account = m => (m === 'signedOut' ? accounts.signedOut : accounts[m] ?? accounts.chatgpt)
const window = (usedPercent, windowDurationMins, resetsAt) => ({ usedPercent, windowDurationMins, resetsAt })
const emptyBucket = {
  limitId: null, limitName: null, normalModelSlug: null, primary: null, secondary: null, credits: null,
  individualLimit: null, spendControlReached: null, planType: null, rateLimitReachedType: null,
}
const emptyLimits = {
  ordinaryUsageAllowed: null, rateLimits: emptyBucket, rateLimitsByLimitId: null,
  rateLimitResetCredits: null, accountId: null, rateLimitUpsell: null,
}
const limits = {
  ordinaryUsageAllowed: true,
  rateLimits: { ...emptyBucket, limitId: 'codex', primary: window(25, 300, 1730947200) },
  rateLimitsByLimitId: {
    codex: {
      ...emptyBucket, limitId: 'codex', planType: 'pro', primary: window(25, 300, 1730947200),
      credits: { hasCredits: true, unlimited: false, balance: '12.5' },
    },
    codex_other: { ...emptyBucket, limitId: 'codex_other', limitName: 'codex_other', primary: window(42, 60, 1730950800) },
  },
  rateLimitResetCredits: {
    availableCount: 2,
    credits: [{
      id: 'RateLimitResetCredit_1', resetType: 'codexRateLimits', status: 'available',
      grantedAt: 1781654400, expiresAt: 1784246400, title: 'Rate-limit reset',
      description: 'Reset an eligible Codex rate-limit window.',
    }],
  },
  accountId: 'acct_123',
  rateLimitUpsell: { banner: 'BUY MORE CREDITS NOW' },
}
const legacyLimits = {
  ordinaryUsageAllowed: false,
  rateLimits: {
    limitId: 'codex', limitName: null, primary: window(10, 300, 1730947200),
    secondary: window(59.5, 10080, 1731552000), credits: null, planType: 'plus', rateLimitReachedType: null,
  },
}
const usage = {
  summary: {
    lifetimeTokens: 1234567, peakDailyTokens: 45678, longestRunningTurnSec: 540,
    currentStreakDays: 8, longestStreakDays: 14,
  },
  dailyUsageBuckets: [{ startDate: '2026-06-18', tokens: 12345 }],
}

for await (const line of createInterface({ input: process.stdin })) {
  if (mode === 'silent') continue
  const { method, id, params } = JSON.parse(line)
  switch (method) {
    case 'account/read':
      // Never ask the runtime to refresh a token: that is a write to the login state.
      assert.deepEqual(params, { refreshToken: false })
      if (mode === 'accountError') {
        emit({ id, error: { code: -32000, message: 'PRIVATE not signed in' } })
      } else {
        emit({ id, result: account(mode) })
      }
      break
    case 'account/rateLimits/read':
      // Quota is only asked for once the runtime has reported an account, and
      // never with an experiment or a thread attached.
      assert.ok(signedIn(mode), 'no quota read without an account')
      assert.ok(params === undefined || (typeof params === 'object' && !('supportsLunaReserve' in params) && !('threadId' in params)))
      if (mode === 'limitsError') {
        emit({ id, error: { code: -32001, message: 'PRIVATE limit read rejected' } })
      } else if (mode === 'limitsCrash') {
        process.stderr.write('PRIVATE diagnostic line\n')
        process.exit(7)
      } else if (mode === 'legacy') {
        emit({ id, result: legacyLimits })
      } else if (mode === 'sparse' || mode === 'apiKey') {
        emit({ id, result: emptyLimits })
      } else {
        emit({ id, result: limits })
      }
      break
    case 'account/usage/read':
      assert.ok(signedIn(mode), 'no usage read without an account')
      assert.ok(params === undefined || (typeof params === 'object' && !('threadId' in params)))
      if (mode === 'usageUnsupported') {
        emit({ id, error: { code: -32601, message: 'Method not found' } })
      } else if (mode === 'apiKey') {
        emit({ id, error: { code: -32000, message: 'usage requires chatgpt auth' } })
      } else {
        emit({ id, result: usage })
      }
      break
    default:
      // No other method is part of a read: login, logout, reset-credit
      // consumption and thread calls must never reach this fixture.
      throw Error('unexpected method ' + method)
  }
}
