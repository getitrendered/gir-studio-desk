const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');

const repoDir = path.join(__dirname, '..');
const { buildExcelWorkbook, sanitizeSheetName, colLetter, escXml } = require(path.join(repoDir, 'export-xlsx.cjs'));

console.log('Testing Worksheet Excel (.xlsx) Export...');

// ==========================================
// TEST 1: Export module helpers
// ==========================================
assert.equal(colLetter(1), 'A');
assert.equal(colLetter(26), 'Z');
assert.equal(colLetter(27), 'AA');
assert.equal(escXml('A & B <C> "D" \'E\'\x00'), 'A &amp; B &lt;C&gt; &quot;D&quot; &apos;E&apos;');

const used = new Set(['summary']);
assert.equal(sanitizeSheetName('Client: A/B*C?[1]', used), 'Client- A-B-C--1-');
assert.equal(sanitizeSheetName('History', used), 'History Sheet');
const long1 = sanitizeSheetName('Very Long Client Name Exceeding Thirty One Chars A', used);
const long2 = sanitizeSheetName('Very Long Client Name Exceeding Thirty One Chars B', used);
assert(long1.length <= 31 && long2.length <= 31 && long1 !== long2);
console.log('✓ Test 1: Sheet name sanitization, XML escaping, and column letters verified');

// ==========================================
// TEST 2: Extract buildWorksheetExportPayload from app.js
// ==========================================
const appSource = fs.readFileSync(path.join(repoDir, 'app.js'), 'utf8');
const extrasCss = fs.readFileSync(path.join(repoDir, 'extras.css'), 'utf8');
const preloadSource = fs.readFileSync(path.join(repoDir, 'preload.cjs'), 'utf8');
const mainSource = fs.readFileSync(path.join(repoDir, 'main.cjs'), 'utf8');

assert(appSource.includes('data-action="export-excel"'), 'app.js should render Export Excel button');
assert(extrasCss.includes('.export-scope-option'), 'extras.css should include export modal styles');
assert(preloadSource.includes('exportExcel'), 'preload.cjs should expose exportExcel');
assert(mainSource.includes("ipcMain.handle('export-excel-workbook'"), 'main.cjs should handle export-excel-workbook');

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

const context = {
  console, Date, Math, Number, String, Array, Set, Map,
  today: () => '2026-12-01',
  num: v => Number(String(v ?? '').replace(/[^0-9.-]/g, '')) || 0,
  cleanSerial: v => String(v ?? '').replace(/\.0+$/, ''),
  displayStatus: i => i.status === 'changes' ? 'Changes' : i.status[0].toUpperCase() + i.status.slice(1),
  person: id => id === 'u1' ? 'Samuel' : id === 'u2' ? 'Mezrid' : '',
  activeClient: 'c1',
  data: {
    settings: { seller: { name: 'GIR — Get It Rendered' } },
    clients: [
      { id: 'c1', name: 'Nivedita & Dhiraj', sortOrder: 0, billing: { email: 'nd@example.com', phone: '9876543210', taxId: '27ABCDE1234F1Z5' } },
      { id: 'c2', name: 'Studio Alpha / Beta: [2026]', sortOrder: 1, billing: { email: 'alpha@example.com', phone: '', taxId: '' } }
    ],
    projectGroups: [
      { id: 'pg1', clientId: 'c1', label: 'Wedding Renders Project' }
    ],
    groups: [
      { id: 'dg1', clientId: 'c1', label: 'Living + Dining Package', agreedAmount: 3500 }
    ],
    items: [
      { id: 'i1', clientId: 'c1', projectGroupId: 'pg1', groupId: 'dg1', sortOrder: 0, serial: '1', workDate: '2026-11-25', service: 'Living Room View', quantity: 2, rate: 1000, quotedTotal: 2000, status: 'paid', advanceAmount: 500, assigneeId: 'u1', remarks: 'Approved', paidAt: '2026-11-28' },
      { id: 'i2', clientId: 'c1', projectGroupId: 'pg1', groupId: 'dg1', sortOrder: 1, serial: '2', workDate: '2026-11-25', service: 'Dining Area View', quantity: 2, rate: 1000, quotedTotal: 2000, status: 'paid', advanceAmount: 0, assigneeId: 'u2', remarks: 'Delivered', paidAt: '2026-11-28' },
      { id: 'i3', clientId: 'c1', projectGroupId: null, groupId: null, sortOrder: 2, serial: '3', workDate: '2026-11-29', service: 'Bedroom Walkthrough', quantity: 1, rate: 5000, quotedTotal: 5000, status: 'sent', advanceAmount: 1000, assigneeId: 'u1', remarks: 'Client reviewing & comments' },
      { id: 'i4', clientId: 'c1', projectGroupId: null, groupId: null, sortOrder: 3, serial: '4', workDate: '2026-11-30', service: 'Old Concept', quantity: 1, rate: 800, quotedTotal: 800, status: 'discarded', advanceAmount: 0, assigneeId: '', remarks: 'Dropped' },
      { id: 'i5', clientId: 'c2', projectGroupId: null, groupId: null, sortOrder: 0, serial: '1', workDate: '2026-12-01', service: 'Facade Render', quantity: 1, rate: 12000, quotedTotal: 12000, status: 'working', advanceAmount: 3000, assigneeId: 'u2', remarks: 'WIP <night view>' }
    ]
  }
};

vm.createContext(context);
const fns = ['allClientActivities', 'clientActivity', 'sortedClients', 'clientItems', 'groupedSheetItems', 'buildWorksheetExportPayload'];
for (const fn of fns) {
  vm.runInContext(extractFunction(appSource, fn), context);
}

const payloadAll = context.buildWorksheetExportPayload({ scope: 'all' });
assert.equal(payloadAll.clients.length, 2);
assert.equal(payloadAll.totalRowsExported, 5);

const c1Payload = payloadAll.clients.find(c => c.id === 'c1');
assert(c1Payload);
assert.equal(c1Payload.summary.activeCount, 3);
assert.equal(c1Payload.summary.discardedCount, 1);
assert.equal(c1Payload.summary.paidCount, 2);
assert.equal(c1Payload.summary.sentCount, 1);
assert.equal(c1Payload.summary.quotedTotal, 9000);
assert.equal(c1Payload.summary.effectiveTotal, 8500); // 3500 deal + 5000 standalone
assert.equal(c1Payload.summary.paidTotal, 3500); // deal fully paid
assert.equal(c1Payload.summary.advanceTotal, 1500);
assert.equal(c1Payload.summary.balanceDue, 4000); // 5000 sent - 1000 advance

const payloadNoDiscarded = context.buildWorksheetExportPayload({ scope: 'all', includeDiscarded: false });
assert.equal(payloadNoDiscarded.totalRowsExported, 4);

const payloadCurrent = context.buildWorksheetExportPayload({ scope: 'current' });
assert.equal(payloadCurrent.clients.length, 1);
assert.equal(payloadCurrent.clients[0].id, 'c1');
console.log('✓ Test 2: buildWorksheetExportPayload calculations & scopes verified');

// ==========================================
// TEST 3: Build .xlsx Buffer & Validate ZIP + XML + Round-trip import-xlsx.ps1
// ==========================================
const built = buildExcelWorkbook(payloadAll);
assert(Buffer.isBuffer(built.buffer));
assert.equal(built.buffer.slice(0, 2).toString('utf8'), 'PK');
assert.equal(built.sheetCount, 3); // Summary + 2 clients
assert.equal(built.clientCount, 2);
assert.equal(built.rowCount, 5);
assert.deepEqual(built.sheetNames[0], 'Summary');

const tmpFile = path.join(os.tmpdir(), `meowsheet-export-test-${Date.now()}.xlsx`);
fs.writeFileSync(tmpFile, built.buffer);

try {
  // Validate ZIP structure & XML well-formedness via Python
  const pyCheck = `
import zipfile, xml.etree.ElementTree as ET
with zipfile.ZipFile(r'''${tmpFile}''', 'r') as z:
    bad = z.testzip()
    assert bad is None, f"Corrupt zip entry: {bad}"
    names = z.namelist()
    for needed in ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/sharedStrings.xml', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml', 'xl/worksheets/sheet3.xml']:
        assert needed in names, f"Missing {needed}"
    for name in names:
        if name.endswith('.xml') or name.endswith('.rels'):
            ET.fromstring(z.read(name))
print("XML_AND_ZIP_OK")
`;
  const pyOut = execFileSync('python', ['-c', pyCheck], { encoding: 'utf8' }).trim();
  assert.equal(pyOut, 'XML_AND_ZIP_OK');

  // Verify MeowSheet's own import-xlsx.ps1 can parse the exported client sheets cleanly!
  const psScript = path.join(repoDir, 'import-xlsx.ps1');
  const psOut = execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', psScript, '-Path', tmpFile], { encoding: 'utf8' });
  const parsedBack = JSON.parse(psOut);
  assert.equal(parsedBack.clients.length, 2, 'import-xlsx.ps1 should parse both exported client tabs');
  const parsedC1 = parsedBack.clients.find(c => c.name === 'Nivedita & Dhiraj');
  const parsedC2 = parsedBack.clients.find(c => c.name.startsWith('Studio Alpha'));
  assert(parsedC1 && parsedC2, 'Both client sheets should be present');
  assert.equal(parsedC1.items.length, 4, 'Client 1 should have 4 rows parsed back');
  assert.equal(parsedC1.items[0].serial, '1', 'Serial column should round-trip cleanly');
  assert.equal(parsedC1.groups.length, 1, 'Yellow deal group preserved in Excel export');
  assert.equal(parsedC1.groups[0].agreedAmount, 3500, 'Closed-at deal amount 3500 preserved');
  assert.equal(parsedC2.items.length, 1, 'Client 2 should have 1 row parsed back');
  assert.equal(parsedC2.items[0].service, 'Facade Render');
  console.log('✓ Test 3: ZIP integrity, XML validity, and import-xlsx.ps1 round-trip compatibility verified');
} finally {
  if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
}

console.log('ALL EXCEL EXPORT TESTS PASSED!');
