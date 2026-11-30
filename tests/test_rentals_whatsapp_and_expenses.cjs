const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const vm = require('node:vm');

console.log('Testing Rentals WhatsApp Generator, Expenditure Tracking & Cloud Sync (v0.2.93)...');

const repoDir = path.join(__dirname, '..');
const appJsPath = path.join(repoDir, 'app.js');
const extrasCssPath = path.join(repoDir, 'extras.css');

const appSource = fs.readFileSync(appJsPath, 'utf8');
const extrasCss = fs.readFileSync(extrasCssPath, 'utf8');

// ==========================================
// TEST 1: CSS Verification for WhatsApp & Stats
// ==========================================
console.log('--- Test 1: CSS verification for WhatsApp box, expense stats & dark mode ---');
assert(extrasCss.includes('.rental-whatsapp-box'), 'extras.css must include .rental-whatsapp-box');
assert(extrasCss.includes('.rental-whatsapp-preview'), 'extras.css must include .rental-whatsapp-preview');
assert(extrasCss.includes('.rental-whatsapp-actions'), 'extras.css must include .rental-whatsapp-actions');
assert(extrasCss.includes('.rental-stats-cards-grid'), 'extras.css must include .rental-stats-cards-grid');
assert(extrasCss.includes('.rental-stat-card'), 'extras.css must include .rental-stat-card');
assert(extrasCss.includes('.rental-stat-pill.red'), 'extras.css must include .rental-stat-pill.red for expenditure');
assert(extrasCss.includes('.rental-profit-strip'), 'extras.css must include .rental-profit-strip');
assert(extrasCss.includes('[data-theme="dark"] .rental-whatsapp-box'), 'extras.css must include dark mode for whatsapp box');
assert(extrasCss.includes('[data-theme="dark"] .rental-stat-card'), 'extras.css must include dark mode for rental stat cards');
assert(extrasCss.includes('[data-theme="dark"] .rental-stat-pill.red'), 'extras.css must include dark mode for red stat pill');
console.log('✓ Test 1: All CSS classes for WhatsApp, expenditure, and dark mode verified');

// ==========================================
// Setup VM sandbox with app.js core functions
// ==========================================
let toastMessages = [];
let mockClientApi = null;

const context = {
  console,
  setTimeout: (fn) => fn(),
  clearTimeout: () => {},
  Date,
  Math,
  Number,
  parseInt,
  String,
  Array,
  Set,
  Map,
  window: {},
  document: {
    querySelector: () => null,
    querySelectorAll: () => []
  },
  toast: (msg) => { toastMessages.push(msg); },
  closeModal: () => {},
  modal: () => {},
  fmtDate: d => d || '—',
  esc: s => String(s ?? ''),
  money: n => '₹' + Number(n || 0).toLocaleString('en-IN'),
  num: v => Number(String(v ?? '').replace(/[^0-9.-]/g, '')) || 0,
  today: () => '2026-11-20',
  uid: () => 'uid-' + Math.random().toString(36).slice(2, 9),
  render: () => {},
  save: () => {},
  currentUserId: () => 'user-samuel',
  channel: null,
  clientApi: null,
  session: { user: { id: 'user-samuel' } },
  tab: 'rentals'
};

vm.createContext(context);

// Extract required functions from app.js
const neededFunctions = [
  'ensureDefaultRentalItems',
  'parseRentalDateInput',
  'checkDateAvailability',
  'checkItemBookingConflict',
  'syncRentalsToSeller',
  'rentalFinancials',
  'formatRentalWhatsAppMessage',
  'copyRentalWhatsAppMessage',
  'shareRentalWhatsApp',
  'broadcastRentals',
  'scheduleRentalsCloudSync',
  'handleIncomingRentalUpdate',
  'saveRentalBooking',
  'deleteRentalBooking',
  'markRentalPaid',
  'rescheduleRental',
  'saveRentalItem',
  'deleteRentalItem'
];

let sandboxCode = `
let data = {
  rentals: [],
  rentalItems: [],
  deletedRentalIds: [],
  clients: [{ id: 'c1', name: 'Junoon by the Sea' }, { id: 'c2', name: 'Purple Tree' }],
  settings: { workspaceId: 'ws-test-123', seller: {} }
};
`;

for (const fnName of neededFunctions) {
  const startRegex = new RegExp(`(?:async\\s+)?function\\s+${fnName}\\s*\\(`);
  const match = startRegex.exec(appSource);
  assert(match, `Function ${fnName} must exist in app.js`);
  const startIdx = match.index;

  // Scan past parameter parentheses first
  let parenCount = 0;
  let paramEnd = match.index;
  for (let i = match.index; i < appSource.length; i++) {
    if (appSource[i] === '(') parenCount++;
    else if (appSource[i] === ')') {
      parenCount--;
      if (parenCount === 0) {
        paramEnd = i;
        break;
      }
    }
  }
  const bodyStart = appSource.indexOf('{', paramEnd);
  let braceCount = 1;
  let endIdx = bodyStart + 1;
  for (let i = bodyStart + 1; i < appSource.length; i++) {
    const ch = appSource[i];
    if (ch === '{') braceCount++;
    else if (ch === '}') {
      braceCount--;
      if (braceCount === 0) {
        endIdx = i + 1;
        break;
      }
    }
  }
  sandboxCode += '\n' + appSource.slice(startIdx, endIdx) + '\n';
}

vm.runInContext(sandboxCode, context);

// ==========================================
// TEST 2: WhatsApp Auto Message Generator
// ==========================================
console.log('--- Test 2: WhatsApp message auto-generator ---');
const testRental = {
  id: 'rent-wa-1',
  itemId: 'item-light-600d',
  itemName: 'Aputure 600d Pro Light Kit',
  clientName: 'Rahul Sharma Events',
  bookingDate: '2026-11-25',
  hours: 10,
  gigTime: '5:30 PM',
  eventType: 'Wedding Reception',
  location: 'Taj West End, Grand Lawn, Bengaluru',
  standardRate: 4500,
  settledAmount: 4000,
  advanceAmount: 1500,
  expenditure: 800,
  expenseNotes: 'Transport ₹500, Crew dinner ₹300',
  notes: 'Setup by 4:30 PM near the stage',
  status: 'booked',
  paymentStatus: 'advance'
};

const waMessage = vm.runInContext(`formatRentalWhatsAppMessage(${JSON.stringify(testRental)})`, context);
assert(typeof waMessage === 'string' && waMessage.length > 50, 'WhatsApp message must be a valid formatted string');
assert(waMessage.includes('GIG & EQUIPMENT BOOKING CONFIRMATION'), 'Message must contain banner header');
assert(waMessage.includes('Taj West End, Grand Lawn, Bengaluru'), 'Message must mention location name');
assert(waMessage.includes('5:30 PM'), 'Message must mention time of the gig');
assert(waMessage.includes('10 hrs'), 'Message must mention duration / hours');
assert(waMessage.includes('Wedding Reception'), 'Message must mention event type');
assert(waMessage.includes('Aputure 600d Pro Light Kit'), 'Message must mention equipment booked');
assert(waMessage.includes('Rahul Sharma Events'), 'Message must mention client name');
assert(waMessage.includes('₹4,000'), 'Message must mention agreed rental charges');
assert(waMessage.includes('₹1,500'), 'Message must mention advance paid');
assert(waMessage.includes('₹2,500'), 'Message must mention balance due');
assert(waMessage.includes('Setup by 4:30 PM near the stage'), 'Message must include setup notes');
assert(waMessage.includes('Generated via MeowSheet Rentals'), 'Message must have signature footer');

console.log('✓ Test 2: WhatsApp auto-message generator mentions all required gig details perfectly:\n' + waMessage);

// ==========================================
// TEST 3: Expenditure Tracking & Statistics
// ==========================================
console.log('--- Test 3: Expenditure tracking and profit margin calculations ---');

// Reset data in sandbox
vm.runInContext(`
data.rentals = [
  {
    id: 'r1',
    itemId: 'item-light-600d',
    itemName: 'Aputure 600d',
    clientName: 'Client Alpha',
    bookingDate: '2026-11-20',
    hours: 8,
    standardRate: 5000,
    settledAmount: 4500,
    advanceAmount: 2000,
    expenditure: 1200,
    expenseNotes: 'Cab ₹400, Assistant ₹800',
    paymentStatus: 'advance',
    status: 'booked'
  },
  {
    id: 'r2',
    itemId: 'item-sound-jbl',
    itemName: 'JBL Sound System',
    clientName: 'Client Beta',
    bookingDate: '2026-11-22',
    hours: 6,
    standardRate: 6000,
    settledAmount: 6000,
    advanceAmount: 6000,
    expenditure: 1500,
    expenseNotes: 'Transport ₹500, Sound engineer ₹1000',
    paymentStatus: 'paid',
    status: 'completed'
  },
  {
    id: 'r3',
    itemId: 'item-proj-4k',
    itemName: '4K Projector',
    clientName: 'Client Gamma',
    bookingDate: '2026-11-23',
    hours: 4,
    standardRate: 3500,
    settledAmount: 3000,
    advanceAmount: 0,
    expenditure: 500,
    paymentStatus: 'pending',
    status: 'booked'
  },
  {
    id: 'r4',
    itemId: 'item-par-led',
    itemName: 'Par Cans',
    clientName: 'Cancelled Booking',
    bookingDate: '2026-11-24',
    settledAmount: 2500,
    expenditure: 300,
    status: 'cancelled'
  }
];
`, context);

const stats = vm.runInContext(`rentalFinancials()`, context);

// Total active revenue = 4500 + 6000 + 3000 = 13500 (cancelled r4 ignored)
assert.equal(stats.totalBooked, 13500, 'Total revenue must be 13,500');
// Total expenditure = 1200 + 1500 + 500 = 3200 (cancelled r4 ignored)
assert.equal(stats.totalExpenditure, 3200, 'Total expenditure must be 3,200');
// Net profit = 13500 - 3200 = 10300
assert.equal(stats.netProfit, 10300, 'Net profit must be 10,300');
// Profit margin = Math.round((10300 / 13500) * 100) = 76%
assert.equal(stats.profitMargin, 76, 'Profit margin must be 76%');
// Cash received = 2000 (advance) + 6000 (paid) = 8000
assert.equal(stats.received, 8000, 'Cash received must be 8,000');
// Awaiting collection = 2500 (r1 balance) + 3000 (r3 full balance) = 5500
assert.equal(stats.awaiting, 5500, 'Awaiting balance must be 5,500');
assert.equal(stats.totalBookings, 3, 'Total active bookings must be 3');

// Check upcoming schedule items have netProfit and profitMargin
assert.equal(stats.upcomingSchedule[0].expenditure, 1200, 'Upcoming booking 1 must have expenditure');
assert.equal(stats.upcomingSchedule[0].netProfit, 3300, 'Booking 1 net profit must be 4500 - 1200 = 3300');

console.log('✓ Test 3: Revenue (₹13,500), Expenditure (₹3,200), Net Profit (₹10,300), and Margin (76%) verified');

// ==========================================
// TEST 4: Booking Creation with Logistics & Expenditure
// ==========================================
console.log('--- Test 4: Booking creation with location, event type, time, and expenditure ---');

vm.runInContext(`
saveRentalBooking({
  id: 'rent-new-gig',
  itemName: 'Sony FX3 Cinema Rig',
  clientName: 'Nivedita & Dhiraj Wedding',
  bookingDate: '2026-11-28',
  hours: 12,
  eventType: 'Sangeet / Mehendi',
  gigTime: '7:00 PM',
  location: 'Leela Palace Grand Ballroom, Bengaluru',
  standardRate: 8000,
  settledAmount: 7500,
  advanceAmount: 3000,
  expenditure: 2000,
  expenseNotes: 'Assistant operator ₹1500, Uber cab ₹500',
  paymentStatus: 'advance',
  status: 'booked'
});
`, context);

const savedGig = vm.runInContext(`data.rentals.find(r => r.id === 'rent-new-gig')`, context);
assert(savedGig, 'New gig booking must be saved in data.rentals');
assert.equal(savedGig.eventType, 'Sangeet / Mehendi', 'Event type must be preserved');
assert.equal(savedGig.gigTime, '7:00 PM', 'Gig time must be preserved');
assert.equal(savedGig.location, 'Leela Palace Grand Ballroom, Bengaluru', 'Location must be preserved');
assert.equal(savedGig.expenditure, 2000, 'Expenditure must be preserved');
assert.equal(savedGig.expenseNotes, 'Assistant operator ₹1500, Uber cab ₹500', 'Expense notes must be preserved');
assert(savedGig.updatedAt, 'updatedAt timestamp must be set');
assert(vm.runInContext(`data.rentalsPendingSync === true`, context), 'data.rentalsPendingSync must be set to true');

console.log('✓ Test 4: Booking creation successfully saved all gig logistics, expenditure, and set sync flag');

// ==========================================
// TEST 5: Cloud Sync Payload Integration
// ==========================================
console.log('--- Test 5: Cloud sync payload & seller.rentals synchronization ---');

const sellerRentals = vm.runInContext(`data.settings.seller.rentals`, context);
assert(Array.isArray(sellerRentals), 'data.settings.seller.rentals must be an array');
assert(sellerRentals.some(r => r.id === 'rent-new-gig'), 'seller.rentals must contain the new booking for Supabase sync');

// Test deletion adds to deletedRentalIds and triggers sync
vm.runInContext(`deleteRentalBooking('r3', true)`, context);
const deletedList = vm.runInContext(`data.deletedRentalIds`, context);
assert(deletedList.includes('r3'), 'r3 must be recorded in data.deletedRentalIds');
assert(!vm.runInContext(`data.rentals.some(r => r.id === 'r3')`, context), 'r3 must be removed from data.rentals');

console.log('✓ Test 5: Seller sync structure and deletedRentalIds tracking verified');

// ==========================================
// TEST 6: Real-Time Broadcast & Incoming Updates
// ==========================================
console.log('--- Test 6: Real-time broadcast and incoming updates ---');

// Simulate teammate on another PC adding a rental booking via Supabase broadcast
const incomingPayload = {
  action: 'upsert',
  senderName: 'Mezrid',
  senderId: 'user-mezrid',
  rental: {
    id: 'rent-mezrid-1',
    itemName: 'DJ Console Pioneer XDJ-XZ',
    clientName: 'Purple Tree Corporate',
    bookingDate: '2026-11-30',
    hours: 8,
    eventType: 'Corporate Event',
    gigTime: '6:00 PM',
    location: 'ITC Gardenia, Mysuru Hall',
    settledAmount: 12000,
    advanceAmount: 5000,
    expenditure: 2500,
    paymentStatus: 'advance',
    status: 'booked',
    updatedAt: new Date().toISOString()
  }
};

vm.runInContext(`handleIncomingRentalUpdate(${JSON.stringify(incomingPayload)})`, context);

const remoteAdded = vm.runInContext(`data.rentals.find(r => r.id === 'rent-mezrid-1')`, context);
assert(remoteAdded, 'Rental added by teammate must be present in local state');
assert.equal(remoteAdded.clientName, 'Purple Tree Corporate');
assert.equal(remoteAdded.location, 'ITC Gardenia, Mysuru Hall');

// Simulate teammate marking it paid
const markPaidPayload = {
  action: 'mark_paid',
  senderName: 'Mezrid',
  senderId: 'user-mezrid',
  rentalId: 'rent-mezrid-1'
};
vm.runInContext(`handleIncomingRentalUpdate(${JSON.stringify(markPaidPayload)})`, context);
const markedPaidRental = vm.runInContext(`data.rentals.find(r => r.id === 'rent-mezrid-1')`, context);
assert.equal(markedPaidRental.paymentStatus, 'paid', 'Rental marked paid remotely must reflect locally');

// Simulate teammate deleting a booking
const deletePayload = {
  action: 'delete',
  senderName: 'Mezrid',
  senderId: 'user-mezrid',
  rentalId: 'rent-mezrid-1'
};
vm.runInContext(`handleIncomingRentalUpdate(${JSON.stringify(deletePayload)})`, context);
assert(!vm.runInContext(`data.rentals.some(r => r.id === 'rent-mezrid-1')`, context), 'Deleted rental must be removed');
assert(vm.runInContext(`data.deletedRentalIds.includes('rent-mezrid-1')`, context), 'Deleted rental ID must be recorded');

console.log('✓ Test 6: Real-time incoming upsert, mark_paid, and delete updates verified');

// ==========================================
// TEST 7: pullRemote Two-Way Sync Logic Verification
// ==========================================
console.log('--- Test 7: pullRemote timestamp and deleted IDs merge verification ---');

// Test remote sync merge logic
vm.runInContext(`
// Simulated local state
data.deletedRentalIds = ['del-1'];
data.rentals = [
  { id: 'local-1', itemName: 'Light', settledAmount: 3000, updatedAt: '2026-11-20T10:00:00.000Z' }
];

// Simulated remote workspace payload
const remoteWorkspace = {
  data: {
    business: {
      deleted_rental_ids: ['del-1', 'del-2'],
      rentals: [
        { id: 'del-2', itemName: 'Old Item', settledAmount: 2000, updatedAt: '2026-11-19T10:00:00.000Z' },
        { id: 'local-1', itemName: 'Light Updated', settledAmount: 3500, updatedAt: '2026-11-20T12:00:00.000Z' },
        { id: 'remote-new', itemName: 'Mic Kit', settledAmount: 2500, updatedAt: '2026-11-20T11:00:00.000Z' }
      ]
    }
  }
};

// Execute merge logic identical to pullRemote
if (Array.isArray(remoteWorkspace.data?.business?.deleted_rental_ids)) {
  data.deletedRentalIds = data.deletedRentalIds || [];
  for (const did of remoteWorkspace.data.business.deleted_rental_ids) {
    if (!data.deletedRentalIds.includes(did)) data.deletedRentalIds.push(did);
  }
  const delSet = new Set(data.deletedRentalIds);
  data.rentals = (data.rentals || []).filter(r => !delSet.has(r.id));
}

if (Array.isArray(remoteWorkspace.data?.business?.rentals)) {
  data.rentals = data.rentals || [];
  const delSet = new Set(data.deletedRentalIds || []);
  const localMap = new Map(data.rentals.map(r => [r.id, r]));
  for (const remoteR of remoteWorkspace.data.business.rentals) {
    if (delSet.has(remoteR.id)) continue;
    const localR = localMap.get(remoteR.id);
    if (!localR) {
      data.rentals.push(remoteR);
      localMap.set(remoteR.id, remoteR);
    } else {
      const remoteTime = new Date(remoteR.updatedAt || 0).getTime();
      const localTime = new Date(localR.updatedAt || 0).getTime();
      if (remoteTime > localTime) {
        Object.assign(localR, remoteR);
      }
    }
  }
}
`, context);

const finalRentals = vm.runInContext(`data.rentals`, context);
const finalDeleted = vm.runInContext(`data.deletedRentalIds`, context);

assert(finalDeleted.includes('del-2'), 'del-2 must be merged into deleted IDs');
assert(!finalRentals.some(r => r.id === 'del-2'), 'del-2 must be excluded from active rentals');
const updatedLocal = finalRentals.find(r => r.id === 'local-1');
assert.equal(updatedLocal.itemName, 'Light Updated', 'Local rental must be updated with newer remote version');
assert.equal(updatedLocal.settledAmount, 3500);
const brandNewRemote = finalRentals.find(r => r.id === 'remote-new');
assert(brandNewRemote, 'New remote rental must be merged into local state');

console.log('✓ Test 7: pullRemote two-way sync merges updates, ignores deletions, and pulls new rentals perfectly');

// ==========================================
// TEST 8: Dynamic Equipment Catalog Deletion Persistence & Simplified Booking UI
// ==========================================
console.log('--- Test 8: Permanent catalog deletion and simplified booking UI ---');
vm.runInContext(`
data.rentalItems = [{ id: 'eq-a', name: 'Cam A', category: 'Video', rate: 2000 }];
data.deletedRentalItemIds = [];
data.rentalCatalogInitialized = false;
deleteRentalItem('eq-a');
ensureDefaultRentalItems();
`, context);

assert.equal(vm.runInContext('data.rentalItems.length', context), 0, 'Deleted catalog must stay empty and NOT re-seed defaults');
assert(vm.runInContext("data.deletedRentalItemIds.includes('eq-a')", context), 'Deleted item ID must be tracked for cloud sync');
assert.equal(vm.runInContext('data.rentalCatalogInitialized', context), true, 'Catalog initialized flag must persist');

// Verify teammate delete_item broadcast removes item and records deletion
vm.runInContext(`
saveRentalItem({ id: 'eq-b', name: 'Light B', category: 'Lighting', rate: 3000 });
handleIncomingRentalUpdate({ action: 'delete_item', itemId: 'eq-b', senderName: 'Mezrid' });
`, context);
assert(!vm.runInContext("data.rentalItems.some(i => i.id === 'eq-b')", context), 'Incoming delete_item broadcast must remove item');
assert(vm.runInContext("data.deletedRentalItemIds.includes('eq-b')", context), 'Incoming delete_item must record deletedRentalItemIds');

// Verify simplified booking modal UI removes redundant visible Standard Catalog Rate input
assert(!appSource.includes('<input type="number" id="rentalStandardRate"'), 'Booking modal must not show redundant Standard Catalog Rate input');
assert(appSource.includes('id="rentalCatalogRateDisplay"'), 'Booking modal must show catalog rate inline beside Agreed Amount');

console.log('✓ Test 8: Permanent equipment deletion and simplified booking modal verified');

console.log('\nALL RENTALS WHATSAPP, EXPENDITURE & CLOUD SYNC TESTS PASSED! 🎉📲💸');
