import type {DocumentFormat} from './documentFormat'
import type {PdfSession} from './pdfRuntime'
export type DocumentSession=PdfSession & {readPlainText?:(page:number)=>Promise<string>}
export async function openDocument(blob:Blob,format:DocumentFormat,signal:AbortSignal):Promise<DocumentSession>{
 return format==='pdf'?(await import('./pdfRuntime')).openPdf(blob,signal):(await import('./officeRuntime')).openOffice(blob,format,signal)
}
