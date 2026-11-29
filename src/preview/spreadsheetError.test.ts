import {expect,it} from 'vitest'
import {spreadsheetImportError} from './spreadsheetError'
import {pdfError} from './pdfLimits'
it('keeps Excel diagnostics through the shared file drop handler',()=>{
 for(const [code,expected] of [['office-size','超出'],['office-external-content','外部'],['office-unsupported-content','嵌入'],['spreadsheet-worker','載入失敗'],['spreadsheet-timeout','逾時']]){
  const message=pdfError(spreadsheetImportError(new Error(code)))
  expect(message).toContain('Excel');expect(message).toContain(expected);expect(message).not.toContain('PDF')
 }
})
