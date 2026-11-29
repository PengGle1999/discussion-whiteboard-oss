export const TABLE_FILE_PREFIX='whiteboard-table-raster-'
// Older PDF imports used plain UUID file IDs. Track only IDs encountered on
// actual PDF objects when paging, so their undo cache is also omitted on save.
const legacyPdfRasters = new Set<string>()
export function retainPdfRasterForUndo(id: string) { legacyPdfRasters.add(id) }

// Native Undo retains older raster files in memory. A saved snapshot needs only
// rasters referenced by that scene (including deleted images), not that cache.
// Preserve unknown/malformed input for the strict codec to reject normally.
export function tableFilesForSnapshot(elements:readonly unknown[],files:unknown):unknown {
 if(!files||typeof files!=='object'||Array.isArray(files)||Object.getPrototypeOf(files)!==Object.prototype)return files
 const referenced=new Set<string>()
 for(const element of elements){
  if(!element||typeof element!=='object')continue
  const field=Object.getOwnPropertyDescriptor(element,'fileId')
  if(field&&'value'in field&&typeof field.value==='string')referenced.add(field.value)
 }
 const clone=Object.create(Object.getPrototypeOf(files))
 for(const key of Reflect.ownKeys(files)){
  const descriptor=Object.getOwnPropertyDescriptor(files,key)!
  if(typeof key==='string'&&(key.startsWith(TABLE_FILE_PREFIX)||key.startsWith('whiteboard-pdf-raster-')||legacyPdfRasters.has(key))&&!referenced.has(key)&&'value'in descriptor&&descriptor.enumerable)continue
  Object.defineProperty(clone,key,descriptor)
 }
 return clone
}
