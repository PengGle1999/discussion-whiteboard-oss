export type DocumentFormat='pdf'|'docx'|'pptx'
export const OFFICE_MIME={docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',pptx:'application/vnd.openxmlformats-officedocument.presentationml.presentation'} as const
export function documentFormat(file:{name?:string;fileName?:string;type?:string;mimeType?:string}):DocumentFormat|null {
 const extension=(file.name??file.fileName??'').split('.').pop()?.toLowerCase(),mime=(file.type??file.mimeType??'').split(';')[0].trim().toLowerCase()
 if(extension==='pdf'||mime==='application/pdf')return 'pdf'
 for(const format of ['docx','pptx'] as const)if(extension===format||mime===OFFICE_MIME[format])return format
 return null
}
