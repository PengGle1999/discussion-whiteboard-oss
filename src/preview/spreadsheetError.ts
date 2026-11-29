export function spreadsheetImportError(cause:unknown):Error{
 const code=cause instanceof Error?cause.message:''
 return new Error(code.startsWith('spreadsheet-')?code:code.startsWith('office-')?`spreadsheet-${code}`:'spreadsheet-invalid')
}
export function spreadsheetError(code:string):string{
 if(/limit|office-size|office-pages/.test(code))return 'Excel 超出預覽限制（5 MiB、每表 10,000 列／256 欄或資料量上限）；原檔仍保留。'
 if(code==='spreadsheet-office-external-content')return 'Excel 含外部資料或資源連結，目前無法預覽；原檔仍保留。'
 if(code==='spreadsheet-office-unsupported-content')return 'Excel 含目前不支援的嵌入內容（例如巨集或物件）；原檔仍保留。'
 if(code==='spreadsheet-empty')return 'Excel 沒有可顯示的工作表；原檔仍保留。'
 if(code==='spreadsheet-timeout')return 'Excel 解析逾時，已停止；原檔仍保留。'
 if(code==='spreadsheet-worker')return 'Excel 解析程式載入失敗，請重新整理網頁後再試；原檔仍保留。'
 if(code==='spreadsheet-aborted')return 'Excel 預覽已取消；原檔仍保留。'
 return 'Excel 無法解析，請確認檔案是未加密的 .xlsx；原檔仍保留。'
}
