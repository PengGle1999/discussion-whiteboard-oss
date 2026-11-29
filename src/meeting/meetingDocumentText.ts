import { documentFormat } from '../preview/documentFormat';

export type DocumentTextLocation = Readonly<{ page?: number; sheet?: number }>;
export type DocumentTextResult = Readonly<{ text: string; format: string; page?: number; pageCount?: number;
  sheet?: number; sheetCount?: number; sheetName?: string }>;
export function meetingDocumentFormat(metadata: {fileName: string; mimeType: string}) {
  if (metadata.fileName.toLowerCase().endsWith('.xlsx') || metadata.mimeType === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') return 'xlsx';
  return documentFormat(metadata);
}

/** Uses the same local, bounded parsers and pagination as the canvas. Never changes the displayed page. */
export async function readMeetingDocumentText(blob: Blob, format: 'pdf' | 'docx' | 'pptx' | 'xlsx',
  location: DocumentTextLocation, signal: AbortSignal): Promise<DocumentTextResult> {
  if (signal.aborted) throw new Error('asset-cancelled');
  const index = format === 'xlsx' ? location.sheet ?? 1 : location.page ?? 1;
  if ((format === 'xlsx' ? location.page !== undefined : location.sheet !== undefined) ||
      !Number.isSafeInteger(index) || index < 1) throw new Error('asset-unsupported');
  if (format === 'xlsx') {
    const {openSpreadsheet} = await import('../preview/spreadsheetRuntime');
    const book = await openSpreadsheet(blob, signal);
    if (signal.aborted) throw new Error('asset-cancelled');
    const sheet = book.sheets[index - 1];
    if (!sheet) throw new Error('asset-unsupported');
    let text = '';
    for (const cell of sheet.cells) {
      // Match the visible workbook view: omit hidden rows and columns. Values are data, not formulas to execute.
      if (!sheet.rows[cell.row] || !sheet.columns[cell.col]) continue;
      const line = JSON.stringify({row: cell.row + 1, column: cell.col + 1, text: cell.text,
        rowSpan: cell.rowSpan, colSpan: cell.colSpan}) + '\n';
      if (text.length + line.length > 100_000) throw new Error('asset-limit');
      text += line;
    }
    return {text, format, sheet: index, sheetCount: book.sheets.length, sheetName: sheet.name};
  }
  const {openDocument} = await import('../preview/documentRuntime');
  const session = await openDocument(blob, format, signal);
  try {
    if (signal.aborted) throw new Error('asset-cancelled');
    if (index > session.pages) throw new Error('asset-unsupported');
    const text = format === 'pdf' ? (await session.readText?.(index))?.text : await session.readPlainText?.(index);
    if (signal.aborted) throw new Error('asset-cancelled');
    if (typeof text !== 'string') throw new Error('asset-unsupported');
    if (text.length > 100_000) throw new Error('asset-limit');
    return {text, format, page: index, pageCount: session.pages};
  } finally { session.close(); }
}
