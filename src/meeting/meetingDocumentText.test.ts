import {beforeEach, expect, it, vi} from 'vitest';
import {readMeetingDocumentText} from './meetingDocumentText';
const mocks = vi.hoisted(() => ({openDocument: vi.fn(), openSpreadsheet: vi.fn()}));
vi.mock('../preview/documentRuntime', () => ({openDocument: mocks.openDocument}));
vi.mock('../preview/spreadsheetRuntime', () => ({openSpreadsheet: mocks.openSpreadsheet}));
const signal = () => new AbortController().signal;
beforeEach(() => vi.clearAllMocks());
it.each(['pdf', 'docx', 'pptx'] as const)('reads selected %s page and closes its parser', async format => {
  const close = vi.fn(), readText = vi.fn().mockResolvedValue({text:'page two'}), readPlainText = vi.fn().mockResolvedValue('page two');
  mocks.openDocument.mockResolvedValue({pages:3, close, readText, readPlainText});
  expect(await readMeetingDocumentText(new Blob(), format, {page:2}, signal())).toEqual({text:'page two',format,page:2,pageCount:3});
  expect(format === 'pdf' ? readText : readPlainText).toHaveBeenCalledWith(2);
  expect(close).toHaveBeenCalledOnce();
});
it('closes on invalid page and read failure', async () => {
  const close = vi.fn();
  mocks.openDocument.mockResolvedValue({pages:1,close,readPlainText:vi.fn().mockRejectedValue(new Error('bad-document'))});
  await expect(readMeetingDocumentText(new Blob(),'docx',{page:2},signal())).rejects.toThrow('asset-unsupported');
  await expect(readMeetingDocumentText(new Blob(),'docx',{},signal())).rejects.toThrow('bad-document');
  expect(close).toHaveBeenCalledTimes(2);
});
it('reads chosen sheet with coordinates, excluding hidden cells', async () => {
  mocks.openSpreadsheet.mockResolvedValue({sheets:[{name:'A'}, {name:'B',rows:[20,0],columns:[80],cells:[
    {row:0,col:0,text:'saved value',rowSpan:1,colSpan:1}, {row:1,col:0,text:'hidden',rowSpan:1,colSpan:1}]}]});
  const result = await readMeetingDocumentText(new Blob(),'xlsx',{sheet:2},signal());
  expect(result).toMatchObject({sheet:2,sheetCount:2,sheetName:'B'});
  expect(JSON.parse(result.text)).toEqual({row:1,column:1,text:'saved value',rowSpan:1,colSpan:1});
});
it('rejects wrong selectors and aborted requests before parsing', async () => {
  await expect(readMeetingDocumentText(new Blob(),'pdf',{sheet:1},signal())).rejects.toThrow('asset-unsupported');
  const controller = new AbortController(); controller.abort();
  await expect(readMeetingDocumentText(new Blob(),'pdf',{},controller.signal)).rejects.toThrow('asset-cancelled');
  expect(mocks.openDocument).not.toHaveBeenCalled();
});
it('caps page text and closes the parser', async () => {
  const close = vi.fn();
  mocks.openDocument.mockResolvedValue({pages:1,close,readText:async()=>({text:'x'.repeat(100001)})});
  await expect(readMeetingDocumentText(new Blob(),'pdf',{},signal())).rejects.toThrow('asset-limit');
  expect(close).toHaveBeenCalledOnce();
});
