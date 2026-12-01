const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const vm = require('node:vm');

console.log('Testing 8-Digit Email OTP Login & Workspace Code Join Flow...');

const repoDir = path.join(__dirname, '..');
const appSource = fs.readFileSync(path.join(repoDir, 'app.js'), 'utf8');
const extrasCss = fs.readFileSync(path.join(repoDir, 'extras.css'), 'utf8');

// CSS verification
assert(extrasCss.includes('.access-otp-input'), 'extras.css must include .access-otp-input');
assert(extrasCss.includes('.access-code-input'), 'extras.css must include .access-code-input');
assert(extrasCss.includes('.access-links-row'), 'extras.css must include .access-links-row');

function extractFunction(source, fnName) {
  const regex = new RegExp(`(?:async\\s+)?function\\s+${fnName}\\s*\\(`);
  const match = regex.exec(source);
  if (!match) throw new Error(`Function ${fnName} not found`);
  const start = match.index;
  let i = start + match[0].length - 1;
  let parenDepth = 0;
  for (; i < source.length; i++) {
    if (source[i] === '(') parenDepth++;
    else if (source[i] === ')') {
      parenDepth--;
      if (parenDepth === 0) break;
    }
  }
  i = source.indexOf('{', i);
  let braceDepth = 0;
  let inSingle = false, inDouble = false, inBacktick = false, escapeNext = false;
  for (; i < source.length; i++) {
    const ch = source[i];
    if (escapeNext) { escapeNext = false; continue; }
    if (ch === '\\') { escapeNext = true; continue; }
    if (inSingle) { if (ch === "'") inSingle = false; continue; }
    if (inDouble) { if (ch === '"') inDouble = false; continue; }
    if (inBacktick) { if (ch === '`') inBacktick = false; continue; }
    if (ch === "'") inSingle = true;
    else if (ch === '"') inDouble = true;
    else if (ch === '`') inBacktick = true;
    else if (ch === '{') braceDepth++;
    else if (ch === '}') {
      braceDepth--;
      if (braceDepth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`Unclosed braces in ${fnName}`);
}

const calls = { otpSent: [], otpVerified: [], rpcCalls: [], synced: 0 };

const ctx = {
  console, Date, Math, Number, String, Array, Set, Map, JSON, Promise,
  setTimeout: fn => fn(), clearTimeout,
  esc: v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c])),
  $: () => null,
  $$: () => [],
  toast: () => {},
  save: () => {},
  syncNow: async () => { calls.synced++; },
  ensureActiveSession: async () => ctx.session,
  GIR_WORKSPACE_ID: '17f39873-e10f-4bdf-93ee-1f92b3e25251',
  authLoading: false,
  workspaceReady: false,
  workspaceResolving: false,
  accessMode: 'otp',
  accessError: '',
  otpPendingEmail: '',
  otpEmailSent: false,
  otpSending: false,
  otpVerifying: false,
  otpPendingJoinPrompt: false,
  session: null,
  data: {
    settings: {
      workspaceId: '',
      displayName: ''
    }
  },
  clientApi: {
    auth: {
      signInWithOtp: async ({ email, options }) => {
        calls.otpSent.push({ email, options });
        return { data: {}, error: null };
      },
      verifyOtp: async ({ email, token, type }) => {
        calls.otpVerified.push({ email, token, type });
        if (token !== '87654321') {
          return { data: { session: null }, error: { message: 'Token has expired or is invalid' } };
        }
        return {
          data: {
            session: { user: { id: 'user-123', email, user_metadata: {} } }
          },
          error: null
        };
      }
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: null, error: null })
          })
        })
      })
    }),
    rpc: async (fnName, params) => {
      calls.rpcCalls.push({ fnName, params });
      if (params.code === 'BADCODE12345') {
        return { data: null, error: { message: 'GIR workspace code not found' } };
      }
      return { data: '17f39873-e10f-4bdf-93ee-1f92b3e25251', error: null };
    }
  }
};
ctx.render = () => { ctx._lastAccessHtml = ctx.renderAccess(); };

vm.createContext(ctx);
for (const fn of ['renderAccess', 'requestEmailOtp', 'verifyEmailOtp', 'resolveWorkspace']) {
  vm.runInContext(extractFunction(appSource, fn), ctx);
}

(async () => {
  // Test 1: Initial access screen defaults to Email OTP request
  ctx.render();
  assert(ctx._lastAccessHtml.includes('id="otpRequestForm"'), 'Initial access screen must render Email OTP request form');
  assert(ctx._lastAccessHtml.includes('Send 8-digit OTP'), 'Must show Send 8-digit OTP CTA');
  console.log('✓ Test 1: Default access screen renders Email OTP request form');

  // Test 2: Requesting OTP calls signInWithOtp and switches to 8-digit OTP verification form
  const sentOk = await ctx.requestEmailOtp('user@studio.com');
  assert.equal(sentOk, true);
  assert.equal(calls.otpSent.length, 1);
  assert.equal(calls.otpSent[0].email, 'user@studio.com');
  assert.equal(calls.otpSent[0].options.shouldCreateUser, true);
  assert.equal(ctx.otpEmailSent, true);
  assert(ctx._lastAccessHtml.includes('id="otpVerifyForm"'), 'Must transition to 8-digit OTP verification screen');
  assert(ctx._lastAccessHtml.includes('maxlength="8"'), 'OTP field must support 8 digits');
  console.log('✓ Test 2: requestEmailOtp calls Supabase signInWithOtp and opens 8-digit OTP prompt');

  // Test 3: Rejects <8 digit OTP without calling verifyOtp
  const shortOk = await ctx.verifyEmailOtp('user@studio.com', '123456');
  assert.equal(shortOk, false);
  assert.equal(calls.otpVerified.length, 0, 'Must reject non-8-digit OTP locally');
  assert(ctx.accessError.includes('8-digit'), 'Error message must clarify 8-digit requirement');
  console.log('✓ Test 3: Non-8-digit OTP rejected cleanly before network call');

  // Test 4: Invalid 8-digit OTP returns server error cleanly and clears pending join prompt
  const wrongOk = await ctx.verifyEmailOtp('user@studio.com', '1111 2222');
  assert.equal(wrongOk, false);
  assert.equal(calls.otpVerified[0].token, '11112222', 'Spaces must be stripped to 8 digits');
  assert.equal(calls.otpVerified[0].type, 'email');
  assert.equal(ctx.otpPendingJoinPrompt, false);
  assert(ctx.accessError.includes('invalid'), 'Server error must display to user');
  console.log('✓ Test 4: Invalid OTP displays error cleanly');

  // Test 5: Valid 8-digit OTP validates, sets session, puts user directly into Workspace Code prompt (not auto-joining!)
  const validOk = await ctx.verifyEmailOtp('user@studio.com', '8765 4321');
  assert.equal(validOk, true);
  assert.equal(calls.otpVerified[1].token, '87654321');
  assert.equal(ctx.session.user.email, 'user@studio.com');
  assert.equal(ctx.otpPendingJoinPrompt, true);
  assert.equal(ctx.data.settings.workspaceId, '');

  // Even if onAuthStateChange triggers resolveWorkspace(), user must stay on Join Workspace prompt!
  await ctx.resolveWorkspace();
  assert.equal(calls.rpcCalls.length, 0, 'Must NOT silently auto-join hardcoded workspace code');
  assert(ctx._lastAccessHtml.includes('id="joinForm"'), 'After OTP validation, user must see Join workspace code prompt');
  assert(ctx._lastAccessHtml.includes('id="accessCode"'), 'Workspace code input must be visible');
  console.log('✓ Test 5: Valid 8-digit OTP puts user directly into Workspace Code Join prompt');

  console.log('ALL OTP LOGIN & WORKSPACE JOIN TESTS PASSED!');
})();
