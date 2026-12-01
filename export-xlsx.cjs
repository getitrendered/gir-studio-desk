const zlib = require('node:zlib');

// Precompute CRC32 table for ZIP archive entries
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime(date = new Date()) {
  const year = Math.max(1980, date.getFullYear());
  const dosTime = ((date.getHours() & 0x1f) << 11) |
    ((date.getMinutes() & 0x3f) << 5) |
    ((date.getSeconds() >> 1) & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) |
    (((date.getMonth() + 1) & 0x0f) << 5) |
    (date.getDate() & 0x1f);
  return { dosTime, dosDate };
}

/**
 * Builds an uncompressed-header/deflated-payload standard ZIP buffer from `{ name, data }[]`.
 */
function buildZip(entries) {
  const { dosTime, dosDate } = dosDateTime();
  const localChunks = [];
  const centralChunks = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const rawBuf = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(String(entry.data), 'utf8');
    const compBuf = zlib.deflateRawSync(rawBuf);
    const crc = crc32(rawBuf);

    // Local file header (30 bytes + name)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4); // version needed: 2.0
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(8, 8); // compression method: DEFLATE
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compBuf.length, 18);
    localHeader.writeUInt32LE(rawBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra len

    localChunks.push(localHeader, nameBuf, compBuf);

    // Central directory header (46 bytes + name)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 flag
    centralHeader.writeUInt16LE(8, 10); // DEFLATE
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compBuf.length, 20);
    centralHeader.writeUInt32LE(rawBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra len
    centralHeader.writeUInt16LE(0, 32); // comment len
    centralHeader.writeUInt16LE(0, 34); // disk number start
    centralHeader.writeUInt16LE(0, 36); // internal attrs
    centralHeader.writeUInt32LE(0, 38); // external attrs
    centralHeader.writeUInt32LE(offset, 42); // relative offset of local header

    centralChunks.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compBuf.length;
  }

  const centralSize = centralChunks.reduce((s, b) => s + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localChunks, ...centralChunks, eocd]);
}

function sanitizeXmlText(val) {
  if (val == null) return '';
  // Strip characters forbidden in XML 1.0
  return String(val).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/g, '');
}

function escXml(val) {
  return sanitizeXmlText(val).replace(/[&<>"']/g, ch => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&apos;'
  }[ch]));
}

function colLetter(colIndex1Based) {
  let n = colIndex1Based;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function sanitizeSheetName(rawName, usedLowerNames) {
  let base = sanitizeXmlText(rawName || 'Client')
    .replace(/[\\/?*\[\]:]/g, '-')
    .replace(/^'+|'+$/g, '')
    .trim();
  if (!base) base = 'Client';
  if (base.toLowerCase() === 'history') base = 'History Sheet';

  let candidate = base.slice(0, 31).replace(/'+$/, '').trim() || 'Client';
  let counter = 2;
  while (usedLowerNames.has(candidate.toLowerCase())) {
    const suffix = ` (${counter})`;
    const maxBase = Math.max(1, 31 - suffix.length);
    candidate = (base.slice(0, maxBase).trim() || 'Client') + suffix;
    counter++;
  }
  usedLowerNames.add(candidate.toLowerCase());
  return candidate;
}

function numVal(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  const parsed = Number(String(v ?? '').replace(/[^0-9.-]/g, ''));
  return Number.isFinite(parsed) ? parsed : 0;
}

function createSharedStrings() {
  const indexByStr = new Map();
  const list = [];
  return {
    intern(raw) {
      const s = sanitizeXmlText(raw);
      if (indexByStr.has(s)) return indexByStr.get(s);
      const idx = list.length;
      indexByStr.set(s, idx);
      list.push(s);
      return idx;
    },
    toXml() {
      const items = list.map(s => {
        const needsPreserve = /^\s|\s$|\n|\r/.test(s);
        return `<si><t${needsPreserve ? ' xml:space="preserve"' : ''}>${escXml(s)}</t></si>`;
      }).join('');
      return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${list.length}" uniqueCount="${list.length}">${items}</sst>`;
    }
  };
}

// Style indices matching stylesXml() cellXfs order
const STYLES = {
  TEXT: 0,
  HEADER: 1,
  TITLE: 2,
  SUBTITLE: 3,
  CURRENCY: 4,
  NUMBER: 5,
  DEAL_TEXT: 6,
  DEAL_CURRENCY: 7,
  DEAL_NUMBER: 8,
  TOTAL_TEXT: 9,
  TOTAL_CURRENCY: 10,
  TOTAL_NUMBER: 11,
  STATUS_PAID: 12,
  STATUS_SENT: 13,
  STATUS_WORKING: 14,
  STATUS_PENDING: 15,
  STATUS_DISCARDED: 16,
  TEXT_WRAP: 17,
  DEAL_TEXT_WRAP: 18,
  TEXT_CENTER: 19,
  DEAL_TEXT_CENTER: 20
};

function stylesXml() {
  const borderThin = `<border><left style="thin"><color rgb="FFE2E8F0"/></left><right style="thin"><color rgb="FFE2E8F0"/></right><top style="thin"><color rgb="FFE2E8F0"/></top><bottom style="thin"><color rgb="FFE2E8F0"/></bottom></border>`;
  const borderDeal = `<border><left style="thin"><color rgb="FFFDE047"/></left><right style="thin"><color rgb="FFFDE047"/></right><top style="thin"><color rgb="FFFDE047"/></top><bottom style="thin"><color rgb="FFFDE047"/></bottom></border>`;
  const borderTotal = `<border><left style="thin"><color rgb="FFCBD5E1"/></left><right style="thin"><color rgb="FFCBD5E1"/></right><top style="medium"><color rgb="FF94A3B8"/></top><bottom style="double"><color rgb="FF64748B"/></bottom></border>`;
  const borderHeader = `<border><left style="thin"><color rgb="FF0D7443"/></left><right style="thin"><color rgb="FF0D7443"/></right><top style="thin"><color rgb="FF0D7443"/></top><bottom style="medium"><color rgb="FF0D7443"/></bottom></border>`;

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="2">
    <numFmt numFmtId="164" formatCode="&quot;₹&quot;#,##0.##"/>
    <numFmt numFmtId="165" formatCode="#,##0.##"/>
  </numFmts>
  <fonts count="9">
    <font><sz val="10"/><color rgb="FF1F2933"/><name val="Segoe UI"/></font>
    <font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Segoe UI"/></font>
    <font><b/><sz val="14"/><color rgb="FF1A2941"/><name val="Segoe UI"/></font>
    <font><sz val="10"/><color rgb="FF64748B"/><name val="Segoe UI"/></font>
    <font><b/><sz val="10"/><color rgb="FF1E293B"/><name val="Segoe UI"/></font>
    <font><b/><sz val="10"/><color rgb="FF166534"/><name val="Segoe UI"/></font>
    <font><b/><sz val="10"/><color rgb="FF1E40AF"/><name val="Segoe UI"/></font>
    <font><b/><sz val="10"/><color rgb="FF9A3412"/><name val="Segoe UI"/></font>
    <font><i/><sz val="10"/><color rgb="FF991B1B"/><name val="Segoe UI"/></font>
  </fonts>
  <fills count="10">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF158650"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFEF9C3"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF1F5F9"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFDCFCE7"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFDBEAFE"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFFEDD5"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFEE2E2"/></patternFill></fill>
  </fills>
  <borders count="5">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    ${borderThin}
    ${borderDeal}
    ${borderTotal}
    ${borderHeader}
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="21">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="4" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="2" fillId="0" borderId="0" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf>
    <xf numFmtId="0" fontId="3" fillId="0" borderId="0" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="1" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="165" fontId="0" fillId="0" borderId="1" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="3" borderId="2" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
    <xf numFmtId="164" fontId="0" fillId="3" borderId="2" applyNumberFormat="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="165" fontId="0" fillId="3" borderId="2" applyNumberFormat="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="4" fillId="4" borderId="3" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
    <xf numFmtId="164" fontId="4" fillId="4" borderId="3" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="165" fontId="4" fillId="4" borderId="3" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="5" fillId="5" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="6" fillId="6" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="7" fillId="7" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="4" fillId="8" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="8" fillId="9" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="3" borderId="2" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="3" borderId="2" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
  </cellXfs>
  <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
  <dxfs count="0"/>
  <tableStyles count="0" defaultTableStyle="TableStyleMedium2" defaultPivotStyle="PivotStyleLight16"/>
</styleSheet>`;
}

function statusStyle(statusKey) {
  const s = String(statusKey || '').toLowerCase();
  if (s === 'paid') return STYLES.STATUS_PAID;
  if (s === 'sent') return STYLES.STATUS_SENT;
  if (s === 'working' || s === 'changes') return STYLES.STATUS_WORKING;
  if (s === 'discarded' || s === '-') return STYLES.STATUS_DISCARDED;
  return STYLES.STATUS_PENDING;
}

function buildWorksheetXml({ rows, colWidths, freezeRow = 0, autoFilterRef = '' }, shared) {
  const colsXml = colWidths.length
    ? `<cols>${colWidths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w.toFixed(2)}" customWidth="1"/>`).join('')}</cols>`
    : '';

  const sheetViewsXml = freezeRow > 0
    ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${freezeRow}" topLeftCell="A${freezeRow + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
    : `<sheetViews><sheetView workbookViewId="0"/></sheetViews>`;

  const rowXmlParts = rows.map(row => {
    const htAttr = row.height ? ` ht="${row.height}" customHeight="1"` : '';
    const cellsXml = row.cells.map(c => {
      const ref = `${colLetter(c.col)}${row.index}`;
      const styleAttr = ` s="${c.style ?? STYLES.TEXT}"`;
      if (c.formula != null) {
        const cached = (typeof c.value === 'number' && Number.isFinite(c.value)) ? `<v>${c.value}</v>` : '';
        return `<c r="${ref}"${styleAttr}><f>${escXml(c.formula)}</f>${cached}</c>`;
      }
      if (c.type === 'number') {
        const val = Number.isFinite(c.value) ? c.value : 0;
        return `<c r="${ref}"${styleAttr}><v>${val}</v></c>`;
      }
      if (c.value === '' || c.value == null) {
        return `<c r="${ref}"${styleAttr}/>`;
      }
      const sstIdx = shared.intern(c.value);
      return `<c r="${ref}" t="s"${styleAttr}><v>${sstIdx}</v></c>`;
    }).join('');
    return `<row r="${row.index}"${htAttr}>${cellsXml}</row>`;
  }).join('');

  const filterXml = autoFilterRef ? `<autoFilter ref="${autoFilterRef}"/>` : '';

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  ${sheetViewsXml}
  <sheetFormatPr defaultRowHeight="20"/>
  ${colsXml}
  <sheetData>${rowXmlParts}</sheetData>
  ${filterXml}
</worksheet>`;
}

function trackWidths(widths, colIdx, textOrNum, minW = 8, maxW = 46) {
  const len = String(textOrNum ?? '').length;
  const est = Math.min(maxW, Math.max(minW, len + 4));
  widths[colIdx - 1] = Math.max(widths[colIdx - 1] || minW, est);
}

function buildSummarySheet(payload, clientSheetNames, shared) {
  const clients = payload.clients || [];
  const businessName = payload.businessName || 'MeowSheet';
  const exportedLabel = payload.exportedAtLabel || new Date().toLocaleString('en-IN');

  const headers = [
    'SR',
    'CLIENT',
    'WORKSHEET TAB',
    'ACTIVE ROWS',
    'DISCARDED',
    'PAID ROWS',
    'PENDING / WIP',
    'SENT',
    'QUOTED TOTAL (₹)',
    'AGREED / EFFECTIVE TOTAL (₹)',
    'ADVANCE RECEIVED (₹)',
    'PAID VALUE (₹)',
    'BALANCE DUE (₹)',
    'EMAIL',
    'PHONE'
  ];

  const colWidths = [6, 26, 24, 13, 12, 12, 15, 10, 19, 24, 21, 18, 18, 26, 16];
  const rows = [];

  rows.push({
    index: 1,
    height: 26,
    cells: [{ col: 1, value: `${businessName} — All Clients Worksheet Summary`, style: STYLES.TITLE }]
  });
  rows.push({
    index: 2,
    height: 19,
    cells: [{ col: 1, value: `Exported on ${exportedLabel} · ${clients.length} client${clients.length === 1 ? '' : 's'} · ${payload.totalRowsExported ?? 0} exported rows`, style: STYLES.SUBTITLE }]
  });
  rows.push({ index: 3, height: 10, cells: [] });

  rows.push({
    index: 4,
    height: 28,
    cells: headers.map((h, i) => ({ col: i + 1, value: h, style: STYLES.HEADER }))
  });

  const startDataRow = 5;
  clients.forEach((cl, idx) => {
    const rIdx = startDataRow + idx;
    const sum = cl.summary || {};
    const tabName = clientSheetNames[idx] || cl.name;
    trackWidths(colWidths, 2, cl.name, 16, 36);
    trackWidths(colWidths, 3, tabName, 14, 34);
    trackWidths(colWidths, 14, cl.email || '', 14, 34);
    trackWidths(colWidths, 15, cl.phone || '', 12, 22);

    rows.push({
      index: rIdx,
      height: 21,
      cells: [
        { col: 1, type: 'number', value: idx + 1, style: STYLES.TEXT_CENTER },
        { col: 2, value: cl.name, style: STYLES.TEXT },
        { col: 3, value: tabName, style: STYLES.TEXT },
        { col: 4, type: 'number', value: numVal(sum.activeCount), style: STYLES.NUMBER },
        { col: 5, type: 'number', value: numVal(sum.discardedCount), style: STYLES.NUMBER },
        { col: 6, type: 'number', value: numVal(sum.paidCount), style: STYLES.NUMBER },
        { col: 7, type: 'number', value: numVal(sum.pendingCount), style: STYLES.NUMBER },
        { col: 8, type: 'number', value: numVal(sum.sentCount), style: STYLES.NUMBER },
        { col: 9, type: 'number', value: numVal(sum.quotedTotal), style: STYLES.CURRENCY },
        { col: 10, type: 'number', value: numVal(sum.effectiveTotal), style: STYLES.CURRENCY },
        { col: 11, type: 'number', value: numVal(sum.advanceTotal), style: STYLES.CURRENCY },
        { col: 12, type: 'number', value: numVal(sum.paidTotal), style: STYLES.CURRENCY },
        { col: 13, type: 'number', value: numVal(sum.balanceDue), style: STYLES.CURRENCY },
        { col: 14, value: cl.email || '', style: STYLES.TEXT },
        { col: 15, value: cl.phone || '', style: STYLES.TEXT }
      ]
    });
  });

  if (clients.length > 0) {
    const endDataRow = startDataRow + clients.length - 1;
    const totalRowIdx = endDataRow + 1;
    const sumCols = [
      { col: 4, style: STYLES.TOTAL_NUMBER, val: clients.reduce((s, c) => s + numVal(c.summary?.activeCount), 0) },
      { col: 5, style: STYLES.TOTAL_NUMBER, val: clients.reduce((s, c) => s + numVal(c.summary?.discardedCount), 0) },
      { col: 6, style: STYLES.TOTAL_NUMBER, val: clients.reduce((s, c) => s + numVal(c.summary?.paidCount), 0) },
      { col: 7, style: STYLES.TOTAL_NUMBER, val: clients.reduce((s, c) => s + numVal(c.summary?.pendingCount), 0) },
      { col: 8, style: STYLES.TOTAL_NUMBER, val: clients.reduce((s, c) => s + numVal(c.summary?.sentCount), 0) },
      { col: 9, style: STYLES.TOTAL_CURRENCY, val: clients.reduce((s, c) => s + numVal(c.summary?.quotedTotal), 0) },
      { col: 10, style: STYLES.TOTAL_CURRENCY, val: clients.reduce((s, c) => s + numVal(c.summary?.effectiveTotal), 0) },
      { col: 11, style: STYLES.TOTAL_CURRENCY, val: clients.reduce((s, c) => s + numVal(c.summary?.advanceTotal), 0) },
      { col: 12, style: STYLES.TOTAL_CURRENCY, val: clients.reduce((s, c) => s + numVal(c.summary?.paidTotal), 0) },
      { col: 13, style: STYLES.TOTAL_CURRENCY, val: clients.reduce((s, c) => s + numVal(c.summary?.balanceDue), 0) }
    ];
    const sumMap = new Map(sumCols.map(x => [x.col, x]));
    const totalCells = [];
    for (let col = 1; col <= headers.length; col++) {
      if (col === 2) {
        totalCells.push({ col, value: `TOTAL (${clients.length} clients)`, style: STYLES.TOTAL_TEXT });
      } else if (sumMap.has(col)) {
        const entry = sumMap.get(col);
        const letter = colLetter(col);
        totalCells.push({
          col,
          formula: `SUM(${letter}${startDataRow}:${letter}${endDataRow})`,
          value: Math.round(entry.val * 100) / 100,
          style: entry.style
        });
      } else {
        totalCells.push({ col, value: '', style: STYLES.TOTAL_TEXT });
      }
    }
    rows.push({ index: totalRowIdx, height: 24, cells: totalCells });
  }

  const autoFilterRef = clients.length ? `A4:${colLetter(headers.length)}${startDataRow + clients.length - 1}` : '';
  return buildWorksheetXml({ rows, colWidths, freezeRow: 4, autoFilterRef }, shared);
}

function buildClientSheet(client, options, shared) {
  const items = client.items || [];
  const sum = client.summary || {};
  const includeGroups = options.includeGroupColumns !== false;

  const baseHeaders = [
    'SR NO',
    'DATE',
    'SERVICE PROVIDED',
    'QTY',
    'RATE',
    'TOTAL',
    'STATUS',
    'ADVANCE',
    'ASSIGNED',
    'REMARKS'
  ];
  const extraHeaders = includeGroups
    ? ['PROJECT GROUP', 'DEAL GROUP', 'CLOSED AT (DEAL)', 'PAID DATE']
    : [];
  const headers = [...baseHeaders, ...extraHeaders];

  const colWidths = includeGroups
    ? [7, 13, 38, 9, 12, 14, 13, 13, 16, 30, 22, 22, 17, 13]
    : [7, 13, 38, 9, 12, 14, 13, 13, 16, 32];

  const contactBits = [client.email, client.phone, client.taxId ? `GST: ${client.taxId}` : ''].filter(Boolean);
  const titleLine = contactBits.length ? `${client.name}  (${contactBits.join(' · ')})` : client.name;
  const subLine = `Active: ${numVal(sum.activeCount)} · Paid: ${numVal(sum.paidCount)} · Quoted: ₹${numVal(sum.quotedTotal).toLocaleString('en-IN')} · Effective/Agreed: ₹${numVal(sum.effectiveTotal).toLocaleString('en-IN')} · Advance: ₹${numVal(sum.advanceTotal).toLocaleString('en-IN')} · Balance Due: ₹${numVal(sum.balanceDue).toLocaleString('en-IN')}`;

  const rows = [
    { index: 1, height: 26, cells: [{ col: 1, value: titleLine, style: STYLES.TITLE }] },
    { index: 2, height: 19, cells: [{ col: 1, value: subLine, style: STYLES.SUBTITLE }] },
    { index: 3, height: 10, cells: [] },
    {
      index: 4,
      height: 28,
      cells: headers.map((h, i) => ({ col: i + 1, value: h, style: STYLES.HEADER }))
    }
  ];

  const startDataRow = 5;
  const seenDealAgreed = new Set();

  items.forEach((item, idx) => {
    const rIdx = startDataRow + idx;
    const isDeal = Boolean(item.dealGroupId);
    const tStyle = isDeal ? STYLES.DEAL_TEXT : STYLES.TEXT;
    const tWrap = isDeal ? STYLES.DEAL_TEXT_WRAP : STYLES.TEXT_WRAP;
    const tCenter = isDeal ? STYLES.DEAL_TEXT_CENTER : STYLES.TEXT_CENTER;
    const cStyle = isDeal ? STYLES.DEAL_CURRENCY : STYLES.CURRENCY;
    const nStyle = isDeal ? STYLES.DEAL_NUMBER : STYLES.NUMBER;

    trackWidths(colWidths, 2, item.workDate || '', 12, 15);
    trackWidths(colWidths, 3, item.service || '', 24, 52);
    trackWidths(colWidths, 9, item.assigned || '', 12, 24);
    trackWidths(colWidths, 10, item.remarks || '', 18, 44);
    if (includeGroups) {
      trackWidths(colWidths, 11, item.projectGroupLabel || '', 14, 30);
      trackWidths(colWidths, 12, item.dealGroupLabel || '', 14, 30);
    }

    const cells = [
      { col: 1, value: item.serial ?? String(idx + 1), style: tCenter },
      { col: 2, value: item.workDate || '', style: tCenter },
      { col: 3, value: item.service || '', style: tWrap },
      { col: 4, type: 'number', value: numVal(item.quantity), style: nStyle },
      { col: 5, type: 'number', value: numVal(item.rate), style: cStyle },
      { col: 6, type: 'number', value: numVal(item.quotedTotal), style: cStyle },
      { col: 7, value: item.statusLabel || item.status || '', style: statusStyle(item.status) },
      { col: 8, type: 'number', value: numVal(item.advanceAmount), style: cStyle },
      { col: 9, value: item.assigned || '', style: tStyle },
      { col: 10, value: item.remarks || '', style: tWrap }
    ];

    if (includeGroups) {
      let dealClosedCell;
      if (isDeal && item.dealAgreedAmount != null && item.dealAgreedAmount !== '' && !seenDealAgreed.has(item.dealGroupId)) {
        seenDealAgreed.add(item.dealGroupId);
        dealClosedCell = { col: 13, type: 'number', value: numVal(item.dealAgreedAmount), style: cStyle };
      } else {
        dealClosedCell = { col: 13, value: '', style: cStyle };
      }
      cells.push(
        { col: 11, value: item.projectGroupLabel || '', style: tStyle },
        { col: 12, value: item.dealGroupLabel || '', style: tStyle },
        dealClosedCell,
        { col: 14, value: item.paidDate || '', style: tCenter }
      );
    }

    const serviceLines = Math.max(1, Math.ceil((item.service || '').length / 36));
    const remarkLines = Math.max(1, Math.ceil((item.remarks || '').length / 28));
    const lineCount = Math.min(4, Math.max(serviceLines, remarkLines));
    const rowHeight = lineCount > 1 ? 16 + lineCount * 13 : 21;

    rows.push({ index: rIdx, height: rowHeight, cells });
  });

  if (items.length > 0) {
    const endDataRow = startDataRow + items.length - 1;
    const totalRowIdx = endDataRow + 1;
    const quotedSum = items.reduce((s, i) => s + numVal(i.quotedTotal), 0);
    const advSum = items.reduce((s, i) => s + numVal(i.advanceAmount), 0);

    const totalCells = [];
    for (let col = 1; col <= headers.length; col++) {
      if (col === 5) {
        totalCells.push({ col, value: `TOTAL (${items.length})`, style: STYLES.TOTAL_TEXT });
      } else if (col === 6) {
        totalCells.push({ col, formula: `SUM(F${startDataRow}:F${endDataRow})`, value: Math.round(quotedSum * 100) / 100, style: STYLES.TOTAL_CURRENCY });
      } else if (col === 8) {
        totalCells.push({ col, formula: `SUM(H${startDataRow}:H${endDataRow})`, value: Math.round(advSum * 100) / 100, style: STYLES.TOTAL_CURRENCY });
      } else if (col === 13 && includeGroups) {
        const agreedSum = Array.from(new Set(items.map(i => i.dealGroupId).filter(Boolean))).reduce((s, gid) => {
          const match = items.find(i => i.dealGroupId === gid && i.dealAgreedAmount != null && i.dealAgreedAmount !== '');
          return s + (match ? numVal(match.dealAgreedAmount) : 0);
        }, 0);
        totalCells.push({
          col,
          formula: `SUM(M${startDataRow}:M${endDataRow})`,
          value: Math.round(agreedSum * 100) / 100,
          style: STYLES.TOTAL_CURRENCY
        });
      } else {
        totalCells.push({ col, value: '', style: STYLES.TOTAL_TEXT });
      }
    }
    rows.push({ index: totalRowIdx, height: 24, cells: totalCells });
  } else {
    rows.push({
      index: 5,
      height: 22,
      cells: [{ col: 3, value: 'No worksheet rows for this client.', style: STYLES.SUBTITLE }]
    });
  }

  const autoFilterRef = items.length ? `A4:${colLetter(headers.length)}${startDataRow + items.length - 1}` : '';
  return buildWorksheetXml({ rows, colWidths, freezeRow: 4, autoFilterRef }, shared);
}

/**
 * Generates an Excel (.xlsx) Buffer containing an optional Summary sheet and one sheet per client.
 *
 * @param {object} payload - Prepared export payload containing `{ businessName, clients, options }`
 * @returns {{ buffer: Buffer, sheetCount: number, clientCount: number, rowCount: number, sheetNames: string[] }}
 */
function buildExcelWorkbook(payload = {}) {
  const clients = Array.isArray(payload.clients) ? payload.clients : [];
  const options = payload.options || {};
  const includeSummary = options.includeSummary !== false;

  const shared = createSharedStrings();
  const usedLowerNames = new Set();
  if (includeSummary) usedLowerNames.add('summary');

  const clientSheetNames = clients.map(cl => sanitizeSheetName(cl.name, usedLowerNames));

  const sheets = [];
  if (includeSummary) {
    sheets.push({
      name: 'Summary',
      xml: buildSummarySheet(payload, clientSheetNames, shared)
    });
  }

  clients.forEach((cl, idx) => {
    sheets.push({
      name: clientSheetNames[idx],
      xml: buildClientSheet(cl, options, shared)
    });
  });

  // Excel requires at least 1 sheet in a valid workbook
  if (sheets.length === 0) {
    sheets.push({
      name: 'Worksheets',
      xml: buildWorksheetXml({
        rows: [
          { index: 1, height: 24, cells: [{ col: 1, value: 'MeowSheet — No client worksheet data found', style: STYLES.TITLE }] }
        ],
        colWidths: [44]
      }, shared)
    });
  }

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-officedocument.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  <Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>
  ${sheets.map((_, idx) => `<Override PartName="/xl/worksheets/sheet${idx + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('\n  ')}
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <bookViews><workbookView xWindow="0" yWindow="0" windowWidth="24000" windowHeight="14000"/></bookViews>
  <sheets>
    ${sheets.map((s, idx) => `<sheet name="${escXml(s.name)}" sheetId="${idx + 1}" r:id="rId${idx + 1}"/>`).join('\n    ')}
  </sheets>
</workbook>`;

  const wbRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${sheets.map((_, idx) => `<Relationship Id="rId${idx + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${idx + 1}.xml"/>`).join('\n  ')}
  <Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  <Relationship Id="rId${sheets.length + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>
</Relationships>`;

  const zipEntries = [
    { name: '[Content_Types].xml', data: contentTypesXml },
    { name: '_rels/.rels', data: rootRelsXml },
    { name: 'xl/workbook.xml', data: workbookXml },
    { name: 'xl/_rels/workbook.xml.rels', data: wbRelsXml },
    { name: 'xl/styles.xml', data: stylesXml() },
    { name: 'xl/sharedStrings.xml', data: shared.toXml() },
    ...sheets.map((s, idx) => ({ name: `xl/worksheets/sheet${idx + 1}.xml`, data: s.xml }))
  ];

  const rowCount = clients.reduce((sum, c) => sum + (c.items?.length || 0), 0);
  return {
    buffer: buildZip(zipEntries),
    sheetCount: sheets.length,
    clientCount: clients.length,
    rowCount,
    sheetNames: sheets.map(s => s.name)
  };
}

module.exports = {
  buildExcelWorkbook,
  buildSummarySheet,
  buildClientSheet,
  buildWorksheetXml,
  createSharedStrings,
  stylesXml,
  statusStyle,
  trackWidths,
  buildZip,
  sanitizeSheetName,
  colLetter,
  escXml,
  numVal,
  STYLES
};
