import {expect,it} from 'vitest'
import {TABLE_FILE_PREFIX,tableFilesForSnapshot,retainPdfRasterForUndo} from './tableFiles'
it('projects only unused generated rasters while retaining native Undo cache and other files',()=>{
 const old=TABLE_FILE_PREFIX+'old',next=TABLE_FILE_PREFIX+'new',files={[old]:{id:old},[next]:{id:next},other:{id:'other'}}
 expect(tableFilesForSnapshot([{fileId:next}],files)).toEqual({[next]:files[next],other:files.other})
 expect(files[old]).toEqual({id:old})
 expect(tableFilesForSnapshot([{fileId:old}],files)).toEqual({[old]:files[old],other:files.other})
})
it('retains malformed descriptors for rejection without executing getters',()=>{
 let called=false;const files={};Object.defineProperty(files,TABLE_FILE_PREFIX+'bad',{enumerable:true,get(){called=true;return 'bad'}})
 expect(Object.getOwnPropertyDescriptor(tableFilesForSnapshot([],files),TABLE_FILE_PREFIX+'bad')?.get).toBeDefined()
 expect(called).toBe(false)
})

it('filters new and legacy PDF caches only after they are no longer referenced',()=>{
 const files={'legacy-pdf':{id:'legacy-pdf'},'whiteboard-pdf-raster-next':{id:'whiteboard-pdf-raster-next'},other:{id:'other'}}
 retainPdfRasterForUndo('legacy-pdf')
 expect(tableFilesForSnapshot([{fileId:'whiteboard-pdf-raster-next'}],files)).toEqual({'whiteboard-pdf-raster-next':files['whiteboard-pdf-raster-next'],other:files.other})
 expect(tableFilesForSnapshot([{fileId:'legacy-pdf'}],files)).toEqual({'legacy-pdf':files['legacy-pdf'],other:files.other})
 expect(Object.keys(files)).toHaveLength(3)
})
