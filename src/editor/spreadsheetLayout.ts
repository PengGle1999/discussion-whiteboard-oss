import type {SheetView} from '../preview/spreadsheet'
export function spreadsheetContentSize(sheet:SheetView){
 let width=sheet.columns.reduce((a,b)=>a+b,0),height=sheet.rows.reduce((a,b)=>a+b,0)
 for(const media of sheet.media??[]){width=Math.max(width,media.x+media.width);height=Math.max(height,media.y+media.height)}
 return {width,height}
}
export function spreadsheetPreviewScale(sheet:SheetView){
 const {width,height}=spreadsheetContentSize(sheet)
 return Math.min(1,700/Math.max(1,width),382/Math.max(1,height))
}
export function spreadsheetPreviewLayout(sheet:SheetView){
 const scale=spreadsheetPreviewScale(sheet)
 // Keep the complete-sheet fit bounded, but do not reserve unused vertical space.
 const bodyHeight=Math.max(1,spreadsheetContentSize(sheet).height*scale)+4
 return {width:700,height:38+bodyHeight,bodyHeight,scale}
}
