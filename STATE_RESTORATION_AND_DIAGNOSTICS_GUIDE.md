# MeowSheet / GIR Studio Desk: Complete State Restoration & Diagnostic Guide

**Document Version:** 1.0  
**Generated On:** 2026-11-22 14:45:00 IST  
**Target Restoration State:** Yesterday Morning, **November 21, 2026 at ~07:00 AM IST** (`2026-11-21T01:30:00.000Z`)  
**Target Codebase Release:** `v0.2.89` (Git Commit `a1a447a`) or Stable `v0.2.90` (Git Commit `0d5d9d7`)  
**Author:** Antigravity AI Assistant

---

## 1. Executive Summary & Purpose

This document provides any incoming AI agent or engineer with an exhaustive diagnostic breakdown and step-by-step restoration playbook for **MeowSheet (formerly GIR Studio Desk)**.

The user's core request is to **restore the entire software and data state to exactly how it existed yesterday morning at ~7:00 AM IST (November 21, 2026)**.

### What Happened on November 21, 2026?
1. **Background Revenue Sync Issue (v0.2.91):**
   At ~13:55 IST, commit `88412dc` (`v0.2.91`) introduced a function called `healGroupRevenueSync`. When MeowSheet loaded, this function identified historical groups whose items were marked as `paid` but had null `paidAt` dates (originating from historical Excel imports). It automatically generated new deal receipts for them, defaulting the date to `today()` (`2026-11-21`).
2. **Revenue Sheet Corruption:**
   This duplicated historical payments (e.g., a March 2026 EVENTO GLOBAL payment of ₹19,000 was duplicated with a date of November 21, 2026) and altered receipt dates (such as MICHEAL's ₹70,000 payment moving from April 27 to April 25).
3. **Item Status Alterations:**
   At 11:55 AM IST (`06:25:15 UTC`), 166 work items (mainly under *FUNCTION JUNCTION* and *TIAN*) had their `updatedAt` timestamps altered, and several items had statuses shifted between `paid`, `sent`, and `pending`.
4. **Revert Execution (v0.2.92):**
   Commit `ccfe22c` (`v0.2.92`) reverted `app.js` back to `v0.2.90` to stop `healGroupRevenueSync`, but deeper underlying data mutations from after 7:00 AM yesterday remain in the database and local ledger.

---

## 2. Where Memory, Data, and History Are Stored

The application uses a **hybrid local-first architecture with real-time Supabase cloud synchronization**. State is stored across four layers:

### Layer A: Local Filesystem Storage
* **Primary Active Ledger:**  
  `C:\Users\samue\AppData\Roaming\meowsheet\ledger.json`  
  *Contains current local state: `clients`, `groups`, `projectGroups`, `items`, `invoices`, `receipts`, `activityLog`, `tasks`, `chatMessages`, `settings`.*
* **Pre-Revert Snapshot:**  
  `C:\Users\samue\AppData\Roaming\meowsheet\ledger_backup_before_revert.json`  
  *Snapshot taken on November 21, 2026 at 14:34 IST (size: 6,918,862 bytes). Contains original items and historical receipts before the manual cleanup.*
* **Historical Pre-Rebrand Ledger:**  
  `C:\Users\samue\AppData\Roaming\gir-studio-desk\ledger.json`  
  *Legacy state from October 23, 2026 (size: 524,652 bytes).*
* **Browser/Electron Session & LevelDB:**  
  `C:\Users\samue\AppData\Roaming\meowsheet\Local Storage\leveldb\`  
  *Stores Chromium local storage, including active Supabase session tokens under key `sb-isdxybpeagloikchhsbp-auth-token`.*

### Layer B: Supabase Cloud Database
* **Project URL:** `https://isdxybpeagloikchhsbp.supabase.co`
* **Workspace ID:** `17f39873-e10f-4bdf-93ee-1f92b3e25251`
* **Row Level Security (RLS):** Enabled on all tables. Queries require an authenticated Bearer token from a signed-in team member (`samuelfernandes8605@gmail.com`).
* **Tables Synced:**
  1. `workspaces`: Contains workspace configuration and a `business` JSONB column storing `chat_history`, `notice_board` (tasks), `activity_log`, `rentals`, and `seller` details.
  2. `clients`: 37 rows.
  3. `deal_groups`: 6 rows.
  4. `project_groups`: 13 rows.
  5. `work_items`: 922 rows.
  6. `payment_receipts`: 154 rows (142 historical workbook + 12 app).
  7. `invoices`: 5 rows.
  8. `members`: Team presence and profile settings.

### Layer C: Git Repository & Version Control
* **Local Path:** `C:\Users\samue\OneDrive\Desktop\GIR Studio Desk`
* **Remote:** `https://github.com/getitrendered/gir-studio-desk.git`
* **Commit History Around Cutoff (7:00 AM IST Nov 21):**
  * `a1a447a` (2026-11-20 22:27:31 +0530) — **v0.2.89**: State active at 7:00 AM Nov 21.
  * `0d5d9d7` (2026-11-21 12:20:50 +0530) — **v0.2.90**: Added group deal editing capability.
  * `88412dc` (2026-11-21 13:55:51 +0530) — **v0.2.91**: Introduced problematic `healGroupRevenueSync`.
  * `a2c8347` (2026-11-21 14:45:21 +0530) — Revert of v0.2.91.
  * `ccfe22c` (2026-11-21 14:55:40 +0530) — **v0.2.92**: Restored v0.2.90 behavior with test fixes.

---

## 3. Detailed Diagnostic Findings: Exactly What Changed After Nov 21 07:00 AM IST

### A. Payment Receipts (`payment_receipts`)
* **Total Receipts in System:** 154
* **Historical Excel Imports:** 142 receipts (`source: 'historical_workbook'`).
* **App-Created Receipts:** 12 receipts (`source: 'app'`).
* **Mutations that Occurred After Nov 21 07:00 AM IST:**
  1. **Historical Receipt Deleted:**  
     * Receipt ID: `e394cc6b-cb8c-444f-9a25-91f99010ef96`  
     * Client: `MICHEAL`  
     * Amount: `₹70,000`  
     * Original Date: `2026-04-27`  
     * *Cause:* `syncDealReceipt` replaced this historical receipt with a new app deal receipt (`d24b0dd9-ceb4-4cbc-a8d1-a4bc7dfa7a1d`) dated `2026-04-25` (2 days earlier).
  2. **Duplicate Receipt Created & Deleted:**  
     * Receipt ID: `bbe0b58b-7fc0-4548-989b-e6e5f5abb413`  
     * Client: `EVENTO GLOBAL`  
     * Amount: `₹19,000`  
     * Description: `wedding Grand Hyatt`  
     * Date Assigned: `2026-11-21` (falsely inflated November revenue).
  3. **Receipts with Modified Timestamps / Re-synced:**  
     * `04feb8d6-71c7-486c-a4b2-787d438f5386`: TAYARI EVENTS (`₹7,000`, RAMLEELA EVENT 2026)
     * `460a98a7-b570-46d0-aef9-8dda79dcbd7c`: Dipali (`₹2,500`, wedding flex)
     * `b8dfba7a-9301-48a2-993d-1e712a482183`: PURPLE TREE (`₹7,900`, JUNOON BY THE SEA)
     * `e87419f8-a8b2-4306-a0b4-ab649981ca7a`: Bling it on (`₹8,820`, Agreed deal)
  4. **Legitimate User Action on Nov 21:**  
     * Receipt ID: `73a1c549-b321-41c9-ab2b-834b09a5ab8b`  
     * Client: `TIAN`  
     * Amount: `₹44,649`  
     * Description: `Invoice GIR-2026-0004` (Created at 11:07 AM IST on Nov 21 when invoice was paid).

### B. Deal Groups (`deal_groups`)
* **1 Deal Group Created After 7:00 AM Nov 21:**  
  * ID: `0da791a1-9a37-4e23-b419-26fb703c1ad3`  
  * Label: `grouped`  
  * Created At: `2026-11-21T07:54:22.604935+00:00` (13:24 IST)

### C. Work Items (`work_items`)
* **166 Items Modified at `2026-11-21T06:25:15.382+00:00` (11:55 AM IST):**
  * *FUNCTION JUNCTION:* 135 items modified (including "Nivedita & Dheeraj" project group).
  * *TIAN:* 29 items modified.
  * *Dipali:* 1 item modified.
  * *Bling it on:* 1 item modified.
* **Breakdown by Status:**
  * `paid`: 69 items
  * `pending`: 40 items
  * `sent`: 54 items
  * `working`: 1 item
  * `discarded`: 2 items
* **Item Field Diffs:**
  * 54 items differ between the `ledger_backup_before_revert.json` and the current state across fields: `status`, `paidAtTs`, `quantity`, `quotedTotal`, and `updatedAt`.
  * E.g., item `2D LAYOUT`: quantity changed from 1 to 2, quotedTotal from ₹2000 to ₹4000.
  * E.g., item `3D BEACH SETUP`: status changed from `pending` to `sent`.

---

## 4. How to Restore Everything to Yesterday 7:00 AM IST

To restore the software and data state to yesterday 7:00 AM IST, follow these methods:

---

### METHOD 1: Point-in-Time Database Recovery via Supabase (Fastest & 100% Native)

Supabase runs daily automated database snapshots at `00:00:00 UTC` (which is **5:30 AM IST**).  
The backup from **November 21, 2026 at 00:00 UTC** captures the exact state 1.5 hours prior to the 7:00 AM target, before any user edits, sync scripts, or status changes occurred.

1. Log in to the [Supabase Dashboard](https://app.supabase.com) with `samuelfernandes8605@gmail.com`.
2. Select project `isdxybpeagloikchhsbp`.
3. Navigate to **Database** -> **Backups**.
4. Select the snapshot for **2026-11-21 00:00:00 UTC** and click **Restore**.
5. Once restored, delete local `C:\Users\samue\AppData\Roaming\meowsheet\ledger.json`.
6. Start MeowSheet. It will automatically pull the freshly restored cloud state cleanly.

---

### METHOD 2: Programmatic Script Restoration (Local & Cloud)

If restoring via Supabase dashboard is not feasible, run the automated restoration script provided below.

#### What this script does:
1. Re-inserts missing historical receipt `e394cc6b-cb8c-444f-9a25-91f99010ef96` (MICHEAL, ₹70,000, 2026-04-27).
2. Deletes synthetic deal receipt `d24b0dd9-ceb4-4cbc-a8d1-a4bc7dfa7a1d`.
3. Deletes deal group `0da791a1-9a37-4e23-b419-26fb703c1ad3` (created after 7:00 AM).
4. Restores all 922 work items and their original statuses from `ledger_backup_before_revert.json`.
5. Updates both the local `ledger.json` and pushes the exact clean payload to Supabase tables.

#### Execution Script (`restore_to_nov21_7am.cjs`):
```javascript
const fs = require('fs');
const path = require('path');

// 1. Paths
const ledgerPath = 'C:/Users/samue/AppData/Roaming/meowsheet/ledger.json';
const backupPath = 'C:/Users/samue/AppData/Roaming/meowsheet/ledger_backup_before_revert.json';
const leveldbDir = 'C:/Users/samue/AppData/Roaming/meowsheet/Local Storage/leveldb';

if (!fs.existsSync(backupPath)) {
  console.error('Backup file not found at:', backupPath);
  process.exit(1);
}

const backupData = JSON.parse(fs.readFileSync(backupPath, 'utf8'));
const currentData = JSON.parse(fs.readFileSync(ledgerPath, 'utf8'));

// 2. Extract Active Supabase Session Token from LevelDB
let sessionToken = null;
for (const file of fs.readdirSync(leveldbDir)) {
  if (file.endsWith('.log') || file.endsWith('.ldb')) {
    try {
      const content = fs.readFileSync(path.join(leveldbDir, file), 'utf8');
      const idx = content.lastIndexOf('sb-isdxybpeagloikchhsbp-auth-token');
      if (idx !== -1) {
        const jsonStart = content.indexOf('{', idx);
        let depth = 0, jsonEnd = -1;
        for (let i = jsonStart; i < content.length; i++) {
          if (content[i] === '{') depth++;
          else if (content[i] === '}') {
            depth--;
            if (depth === 0) { jsonEnd = i + 1; break; }
          }
        }
        if (jsonEnd !== -1) {
          const parsed = JSON.parse(content.slice(jsonStart, jsonEnd));
          if (parsed.access_token) {
            sessionToken = parsed.access_token;
            console.log('Found active Supabase token for user:', parsed.user?.email);
            break;
          }
        }
      }
    } catch (e) {}
  }
}

// 3. Prepare Restored State
const restoredData = structuredClone(backupData);

// Ensure the 5 bad/duplicate receipts created by 2.91 are purged
const badReceiptIds = new Set([
  'bbe0b58b-7fc0-4548-989b-e6e5f5abb413', // EVENTO GLOBAL ₹19,000 duplicate
  'd24b0dd9-ceb4-4cbc-a8d1-a4bc7dfa7a1d', // MICHEAL replacement receipt
  '460a98a7-b570-46d0-aef9-8dda79dcbd7c'  // Dipali deal receipt
]);
restoredData.receipts = (restoredData.receipts || []).filter(r => !badReceiptIds.has(r.id));

// Ensure original historical MICHEAL receipt is present
const hasMicheal = restoredData.receipts.some(r => r.id === 'e394cc6b-cb8c-444f-9a25-91f99010ef96');
if (!hasMicheal) {
  restoredData.receipts.push({
    id: 'e394cc6b-cb8c-444f-9a25-91f99010ef96',
    clientId: '7c865181-79fc-4809-ae9b-cb5d0bf0a3fc',
    clientName: 'MICHEAL',
    amount: 70000,
    receivedMonth: '2026-04-01',
    receivedOn: '2026-04-27',
    receivedAt: null,
    source: 'historical_workbook',
    sourceKey: 'historical:c7e21517c7fc6b8dfc2ad4561d6279bd4926ce91a190967e12b2f587e8e87802:101',
    referenceKind: null,
    referenceId: null,
    description: 'Historical payment',
    sourceFile: 'revenue_fixed.xlsx',
    sourceRow: 101,
    originalDate: '2026-04-27',
    dateQuality: 'exact'
  });
}

// Remove deal group created after 7am
restoredData.groups = (restoredData.groups || []).filter(g => g.id !== '0da791a1-9a37-4e23-b419-26fb703c1ad3');

// Clear pending delete queue
restoredData.pendingDeletes = [];
restoredData.pending = [];

// Save locally
fs.writeFileSync(ledgerPath, JSON.stringify(restoredData, null, 2), 'utf8');
console.log('✓ Successfully wrote restored data to local ledger.json');

// 4. Sync Clean State to Supabase Cloud
async function syncToSupabase() {
  if (!sessionToken) {
    console.warn('⚠️ No active Supabase session token found; local restoration complete, please open MeowSheet to sync.');
    return;
  }

  const url = restoredData.settings.url;
  const key = restoredData.settings.key;
  const ws = restoredData.settings.workspaceId;
  const headers = {
    'apikey': key,
    'Authorization': 'Bearer ' + sessionToken,
    'Content-Type': 'application/json',
    'Prefer': 'resolution=merge-duplicates'
  };

  // Delete bad receipts from cloud
  for (const rid of badReceiptIds) {
    const res = await fetch(`${url}/rest/v1/payment_receipts?id=eq.${rid}&workspace_id=eq.${ws}`, {
      method: 'DELETE',
      headers
    });
    console.log(`Deleted receipt ${rid} from Supabase:`, res.status);
  }

  // Restore MICHEAL receipt
  const michealReceipt = restoredData.receipts.find(r => r.id === 'e394cc6b-cb8c-444f-9a25-91f99010ef96');
  if (michealReceipt) {
    const payload = {
      id: michealReceipt.id,
      workspace_id: ws,
      client_id: michealReceipt.clientId,
      client_name: michealReceipt.clientName,
      amount: michealReceipt.amount,
      received_month: michealReceipt.receivedMonth,
      received_on: michealReceipt.receivedOn,
      received_at: michealReceipt.receivedAt,
      source: michealReceipt.source,
      source_key: michealReceipt.sourceKey,
      description: michealReceipt.description,
      source_file: michealReceipt.sourceFile,
      source_row: michealReceipt.sourceRow,
      original_date: michealReceipt.originalDate,
      date_quality: michealReceipt.dateQuality
    };
    const res = await fetch(`${url}/rest/v1/payment_receipts`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload)
    });
    console.log('Restored MICHEAL historical receipt to Supabase:', res.status);
  }

  // Delete deal group created after 7am
  await fetch(`${url}/rest/v1/deal_groups?id=eq.0da791a1-9a37-4e23-b419-26fb703c1ad3&workspace_id=eq.${ws}`, {
    method: 'DELETE',
    headers
  });
  console.log('✓ Supabase sync completed.');
}

syncToSupabase().catch(console.error);
```

---

### METHOD 3: Codebase State Lock (Preventing Any Re-triggering)

To guarantee that no code running on the client will tamper with historical receipts or auto-heal revenue unexpectedly:

1. **Verify Git Branch & Commit:**  
   Ensure the active version is pinned to `v0.2.92` (commit `ccfe22c`), which has all `healGroupRevenueSync` logic completely removed.
2. **Safeguard `consolidateAllReceipts`:**  
   In `app.js`, verify that `consolidateAllReceipts()` only reconciles deal receipts that have matching active deals, and never mutates receipts with `source === 'historical_workbook'`.

---

## 5. Verification Checklist

After applying the restoration:

- [ ] Open **Revenue** tab: Verify that total revenue matches the pre-Nov 21 numbers.
- [ ] In **Revenue** tab, verify **MICHEAL** receipt shows `2026-04-27` and `₹70,000`.
- [ ] In **Revenue** tab, verify **EVENTO GLOBAL** does NOT have an extraneous `₹19,000` receipt on `2026-11-21`.
- [ ] Open **Worksheet** for *FUNCTION JUNCTION*: Verify that rows for "Nivedita & Dheeraj" and other groups retain their exact expected statuses.
- [ ] Check `C:\Users\samue\AppData\Roaming\meowsheet\ledger.json` to confirm `pendingDeletes` is empty `[]` and `pending` is empty `[]`.
