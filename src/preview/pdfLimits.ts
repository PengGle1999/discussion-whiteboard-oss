import {spreadsheetError} from './spreadsheetError'
export const PDF_MAX_PAGES=100
export const PDF_MAX_PIXELS=2_000_000
export const PDF_TIMEOUT_MS=15_000
export type PdfPageImage={blob:Blob;width:number;height:number;page:number}
export function pdfPageSize(width:number,height:number){
 if(!Number.isFinite(width)||!Number.isFinite(height)||width<=0||height<=0||width>100_000||height>100_000)throw new Error('pdf-page-size')
 const scale=Math.min(2,1600/Math.max(width,height),Math.sqrt(PDF_MAX_PIXELS/(width*height)))
 return {width:Math.max(1,Math.floor(width*scale)),height:Math.max(1,Math.floor(height*scale)),scale}
}
export function pdfError(error:unknown):string{
 const code=error instanceof Error?error.message:''
 if(code.startsWith('spreadsheet-'))return spreadsheetError(code)
 if(code==='office-size')return '文件超出預覽大小或解壓限制；原檔仍保留。'
 if(code==='office-external-content')return '文件含外部資源或嵌入 HTML，第一版無法預覽；原檔仍保留。'
 if(code==='office-unsupported-content')return '文件含目前不支援的嵌入內容；原檔仍保留。'
 if(code==='office-pages')return '文件頁數超出 100 頁限制。'
 if(code==='office-timeout')return '文件處理逾時，請重新選取後再試。'
 if(code.startsWith('office-'))return '文件預覽未完成，請確認格式；原檔仍保留。'
 if(code==='pdf-password')return '此 PDF 需要密碼，第一版暫不支援；原檔仍保留。'
 if(code==='pdf-pages')return '此 PDF 超過 100 頁，請改用較小的文件；原檔仍保留。'
 if(code==='pdf-timeout')return 'PDF 處理逾時，已停止；可重新展開再試。'
 if(code==='pdf-page-size')return '此頁面尺寸超出預覽限制。'
 return 'PDF 無法預覽，可能已損壞或使用不支援的內容；原檔仍保留。'
}
