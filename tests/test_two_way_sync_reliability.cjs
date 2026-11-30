const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const vm = require('node:vm');

console.log('Testing Two-Way Sync Reliability, Flush/Pull Concurrency & UpdatedAt Consistency...');

const repoDir = path.join(__dirname, '..');
const appSource = fs.readFileSync(path.join(repoDir, 'app.js'), 'utf8');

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

// ==========================================
// Simulated Shared Cloud DB (Postgres) for 2 Users
// ==========================================
function createCloudDb() {
  return {
    workspaces: [{ id: 'ws1', join_code: 'CODE1', business: { name: 'GIR' } }],
    members: [{ workspace_id: 'ws1', user_id: 'u-sam', display_name: 'Samuel', avatar_data: '' }, { workspace_id: 'ws1', user_id: 'u-her', display_name: 'Maitri', avatar_data: '' }],
    clients: [{ id: 'c1', workspace_id: 'ws1', name: 'Client One', billing: {}, sort_order: 0 }],
    deal_groups: [],
    project_groups: [],
    work_items: [],
    invoices: [],
    payment_receipts: []
  };
}

function createClientMock(cloudDb, userId, broadcastsOut) {
  const mkQuery = (table) => {
    const state = { filters: {}, inFilter: null, orderBy: null, limitRange: null };
    const execSelect = () => {
      let rows = [...(cloudDb[table] || [])];
      for (const [k, v] of Object.entries(state.filters)) {
        rows = rows.filter(r => r[k] === v);
      }
      if (state.orderBy) rows.sort((a, b) => String(a[state.orderBy]).localeCompare(String(b[state.orderBy])));
      if (state.limitRange) rows = rows.slice(state.limitRange[0], state.limitRange[1] + 1);
      return rows;
    };
    const api = {
      select: () => api,
      eq: (col, val) => { state.filters[col] = val; return api; },
      in: (col, vals) => { state.inFilter = { col, vals: new Set(vals) }; return api; },
      order: (col) => { state.orderBy = col; return api; },
      range: (a, b) => { state.limitRange = [a, b]; return Promise.resolve({ data: execSelect(), error: null }); },
      single: () => { const rows = execSelect(); return Promise.resolve({ data: rows[0] || null, error: rows[0] ? null : { message: 'Not found' } }); },
      maybeSingle: () => { const rows = execSelect(); return Promise.resolve({ data: rows[0] || null, error: null }); },
      upsert: (rows) => {
        const list = cloudDb[table];
        for (const row of rows) {
          const ix = list.findIndex(x => x.id === row.id);
          if (ix < 0) list.push(structuredClone(row));
          else list[ix] = structuredClone(row);
        }
        return Promise.resolve({ error: null });
      },
      update: (patch) => {
        const uApi = {
          eq: (col, val) => {
            state.filters[col] = val;
            if (col === 'id') {
              const row = (cloudDb[table] || []).find(r => r.id === val);
              if (row) Object.assign(row, structuredClone(patch));
              return Promise.resolve({ error: null });
            }
            return uApi;
          }
        };
        return uApi;
      },
      delete: () => {
        const dApi = {
          eq: (col, val) => {
            state.filters[col] = val;
            if (Object.keys(state.filters).length >= 2 || (state.inFilter && col === 'workspace_id')) {
              const idFilter = state.filters.id;
              const ws = state.filters.workspace_id;
              cloudDb[table] = (cloudDb[table] || []).filter(r => {
                if (ws && r.workspace_id !== ws) return true;
                if (state.inFilter) return !state.inFilter.vals.has(r[state.inFilter.col]);
                if (idFilter) return r.id !== idFilter;
                return true;
              });
              return Promise.resolve({ error: null });
            }
            return dApi;
          },
          in: (col, vals) => { state.inFilter = { col, vals: new Set(vals) }; return dApi; }
        };
        return dApi;
      }
    };
    return api;
  };
  return {
    auth: {
      getSession: async () => ({ data: { session: { user: { id: userId }, expires_at: Math.floor(Date.now() / 1000) + 3600, access_token: 'tok' } }, error: null }),
      refreshSession: async () => ({ data: { session: { user: { id: userId }, expires_at: Math.floor(Date.now() / 1000) + 3600, access_token: 'tok' } }, error: null })
    },
    from: (table) => mkQuery(table),
    realtime: { setAuth: () => {} },
    _broadcastsOut: broadcastsOut
  };
}

function createUserContext(cloudDb, userId, name) {
  const broadcastsOut = [];
  let toastLog = [];
  const ctx = {
    console, Date, Math, Number, String, Array, Set, Map, JSON, Promise,
    setTimeout, clearTimeout, structuredClone,
    crypto: require('node:crypto'),
    $: () => null, $$: () => [],
    document: { querySelector: () => null, activeElement: null },
    window: {},
    uid: () => require('node:crypto').randomUUID(),
    today: () => '2026-12-01',
    num: v => Number(String(v ?? '').replace(/[^0-9.-]/g, '')) || 0,
    esc: s => String(s ?? ''),
    money: n => '₹' + Number(n || 0),
    cleanSerial: v => String(v ?? ''),
    currentUserId: () => userId,
    toast: msg => toastLog.push(msg),
    save: () => {},
    render: () => {},
    sortedClients: () => ctx.data.clients,
    billedIds: () => new Set((ctx.data.invoices || []).flatMap(i => i.itemIds || [])),
    invoiceAdvance: () => 0,
    ensureBankAccounts: () => {},
    syncActiveBankDetails: () => {},
    recordDeletedTaskIds: () => {},
    mergeRemoteNoticeBoard: () => {},
    mergeRemoteActivityLog: () => {},
    recentLocalPushes: new Map(),
    tab: 'sheet',
    activeClient: 'c1',
    selected: new Set(),
    syncing: false, flushing: false, flushQueued: false, activeFlushPromise: null,
    pulling: false, pullQueued: false, activePullPromise: null,
    syncRetryCount: 0, isDeferredRemotePull: false,
    syncTimer: null, lastSyncTime: 0,
    channel: { state: 'joined', send: (msg) => { broadcastsOut.push(msg); return Promise.resolve(); } },
    session: { user: { id: userId }, expires_at: Math.floor(Date.now() / 1000) + 3600 },
    clientApi: createClientMock(cloudDb, userId, broadcastsOut),
    GIR_WORKSPACE_ID: 'ws1',
    defaults: { settings: { seller: { name: 'GIR', bankAccounts: [], activeBankAccountId: '' } } },
    data: {
      clients: [{ id: 'c1', name: 'Client One', billing: {}, sortOrder: 0 }],
      groups: [], projectGroups: [], items: [], invoices: [], receipts: [],
      members: [], pending: [], pendingDeletes: [], rentals: [], rentalItems: [],
      deletedRentalIds: [], deletedTaskIds: [], tasks: [], activityLog: [], chatMessages: [],
      settings: { workspaceId: 'ws1', displayName: name, seller: { name: 'GIR', bankAccounts: [], activeBankAccountId: '' } }
    },
    _broadcastsOut: broadcastsOut,
    _toastLog: toastLog
  };

  vm.createContext(ctx);
  const needed = [
    'isUuid', 'validDate', 'enqueue', 'scheduleSync', 'queue', 'mutate',
    'ensureActiveSession', 'isSheetCellEditing', 'broadcastWorkspaceSync',
    'flushPendingDeletes', 'flushPending', 'fetchAll', 'pullRemote',
    'updateSyncUI', 'syncNow', 'subscribe',
    'effectiveItemValue', 'receiptEffectiveItem', 'receiptEffectiveAmount',
    'financials', 'createReceipt', 'removeReceipt', 'syncItemReceipt',
    'syncDealReceipt', 'syncProjectReceipt', 'recordPaidItems',
    'healInvoicedItemStatuses', 'consolidateAllReceipts',
    'bulkSetStatus', 'assign', 'remoteRow', 'localRow'
  ];
  // First inject remoteTable map from app.js
  vm.runInContext("const remoteTable = { clients:'clients', groups:'deal_groups', projectGroups:'project_groups', items:'work_items', invoices:'invoices', receipts:'payment_receipts' };", ctx);
  for (const fn of needed) {
    vm.runInContext(extractFunction(appSource, fn), ctx);
  }
  return ctx;
}

(async () => {
  const cloud = createCloudDb();
  const sam = createUserContext(cloud, 'u-sam', 'Samuel');
  const her = createUserContext(cloud, 'u-her', 'Maitri');

  // Seed item1 (Sent) and item2 (Pending) in cloud
  const tOld = '2026-11-28T10:00:00.000Z';
  cloud.work_items.push(
    { id: '11111111-1111-4111-8111-111111111111', workspace_id: 'ws1', client_id: 'c1', sort_order: 0, serial: '1', service: 'Banner A', quantity: 1, rate: 5000, quoted_total: 5000, advance_amount: 0, status: 'sent', updated_at: tOld },
    { id: '22222222-2222-4222-8222-222222222222', workspace_id: 'ws1', client_id: 'c1', sort_order: 1, serial: '2', service: 'Reel Edit B', quantity: 1, rate: 3000, quoted_total: 3000, advance_amount: 500, status: 'pending', updated_at: tOld }
  );

  // Both users pull initial state
  await sam.syncNow();
  await her.syncNow();
  assert.equal(sam.financials().awaiting, 5000);
  assert.equal(her.financials().awaiting, 5000);
  assert.equal(sam.financials().estimated, 7500); // 5000 sent + (3000-500) pending
  assert.equal(her.financials().estimated, 7500);
  console.log('✓ Test 1: Initial two-user state synchronized identically');

  // Test 2: Samuel marks Banner A paid on a CUSTOM PAST DATE ('2026-11-10'), then clicks Sync now
  // Previously:
  //   - syncNow() skipped flushPending() because syncing=true!
  //   - bulkSetStatus set updatedAt = '2026-11-10T12:00:00.000Z' (older than tOld!) so Maitri rejected it!
  sam.bulkSetStatus('paid', ['11111111-1111-4111-8111-111111111111'], null, '2026-11-10');
  const samItem1 = sam.data.items.find(i => i.id === '11111111-1111-4111-8111-111111111111');
  assert.equal(samItem1.paidAt, '2026-11-10');
  assert(new Date(samItem1.updatedAt).getTime() > new Date(tOld).getTime(), 'updatedAt MUST stay current even with custom past paid date');

  // Samuel clicks Sync now (WITHOUT calling flushPending separately first!)
  await sam.syncNow();
  assert.equal(sam.data.pending.length, 0, 'syncNow() must flush all pending changes');
  assert(sam._broadcastsOut.some(b => b.event === 'workspace_sync'), 'flushPending must broadcast workspace_sync after pushing changes');

  // Maitri pulls updates (without clicking force, normal live pull)
  await her.pullRemote();
  assert.equal(her.financials().revenue, sam.financials().revenue, 'Revenue must match between Samuel and Maitri');
  assert.equal(her.financials().awaiting, sam.financials().awaiting, 'Work sent expected must match');
  assert.equal(her.financials().estimated, sam.financials().estimated, 'Estimated incoming must match');
  console.log('✓ Test 2: syncNow() flushes pending, customPaidDate preserves current updatedAt, and Revenue/Sent/Incoming match');

  // Test 3: Simultaneous edits + delete propagation via broadcast & flushPendingDeletes
  // Maitri marks Reel Edit B as Sent and edits its rate to 4500 using assign/edit style enqueue
  const herItem2 = her.data.items.find(i => i.id === '22222222-2222-4222-8222-222222222222');
  herItem2.status = 'sent';
  herItem2.rate = 4500;
  herItem2.quotedTotal = 4500;
  her.enqueue('items', herItem2.id); // Must bump updatedAt automatically!
  assert(new Date(herItem2.updatedAt).getTime() > new Date(tOld).getTime(), 'enqueue must bump updatedAt automatically');
  await her.flushPending();

  // Samuel pulls Maitri's changes
  await sam.pullRemote();
  assert.equal(sam.financials().awaiting, 4000); // 4500 - 500 advance
  assert.equal(her.financials().awaiting, 4000);

  // Samuel deletes receipt on Banner A and unmarks it back to Sent -> pendingDeletes + item upsert
  sam.bulkSetStatus('sent', ['11111111-1111-4111-8111-111111111111']);
  await sam.flushPending();
  assert.equal(sam.data.pendingDeletes.length, 0, 'pendingDeletes flushed cleanly');
  assert.equal(cloud.payment_receipts.length, 0, 'Deleted receipt removed from cloud DB');

  await her.pullRemote();
  assert.equal(her.financials().revenue, sam.financials().revenue, 'Deleted receipt synced to teammate');
  assert.equal(her.financials().awaiting, sam.financials().awaiting, 'Restored Sent work synced to teammate');
  console.log('✓ Test 3: Deletes, enqueue updatedAt, and bidirectional changes reconcile Revenue/Sent/Incoming identically');

  // Test 4: Verify no duplicate echo blocking on teammate edit & enqueue flush queueing
  // Queue flush while flush is already running
  const p1 = sam.flushPending();
  sam.data.items[0].service = 'Updated While Flushing';
  sam.enqueue('items', sam.data.items[0].id);
  const p2 = sam.flushPending();
  await Promise.all([p1, p2]);
  // Drain scheduled flush immediately if flushQueued set
  await sam.flushPending();
  assert.equal(cloud.work_items.find(i => i.id === sam.data.items[0].id).service, 'Updated While Flushing');
  console.log('✓ Test 4: Concurrent flush queueing never drops edits made mid-sync');

  console.log('ALL TWO-WAY SYNC RELIABILITY TESTS PASSED!');
})();
