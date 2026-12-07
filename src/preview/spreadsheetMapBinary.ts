import {parseXml,type XmlNode} from './spreadsheetXml'

/** Office samples use raw DEFLATE, sometimes ending with Z_SYNC_FLUSH.
 * Decode data only; bound the streamed expansion before constructing XML. */
export async function decodeMapBinary(base64:string,maxBytes=8*1024*1024):Promise<XmlNode>{
 const token=base64.replace(/\s/g,'')
 if(!Number.isInteger(maxBytes)||maxBytes<1||maxBytes>8*1024*1024||token.length>5600000)throw Error('spreadsheet-map-limit')
 const padding=token.endsWith('==')?2:token.endsWith('=')?1:0,body=token.slice(0,token.length-padding)
 if(!token.length||token.length%4||/[^A-Za-z0-9+/]/.test(body))throw Error('地圖二進位快取編碼無效')
 const raw=Uint8Array.from(atob(token),c=>c.charCodeAt(0))
 // Observed Office termination: empty stored block flushed at a byte boundary.
 const flushed=raw.length>=4&&raw.at(-4)===0&&raw.at(-3)===0&&raw.at(-2)===255&&raw.at(-1)===255
 const bytes=new Uint8Array(raw.length+(flushed?5:0));bytes.set(raw);if(flushed)bytes.set([1,0,0,255,255],raw.length)
 const source=new ReadableStream<BufferSource>({start(controller){controller.enqueue(bytes);controller.close()}})
 const reader=source.pipeThrough(new DecompressionStream('deflate-raw')).getReader()
 const chunks:Uint8Array[]=[];let size=0
 try{for(;;){const next=await reader.read();if(next.done)break;size+=next.value.length;if(size>maxBytes)throw Error('spreadsheet-map-limit');chunks.push(next.value)}}
 catch(error){await reader.cancel().catch(()=>{});throw error}
 finally{reader.releaseLock()}
 const result=new Uint8Array(size);let offset=0;for(const chunk of chunks){result.set(chunk,offset);offset+=chunk.length}
 const xml=new TextDecoder('utf-8',{fatal:true}).decode(result),tree=parseXml(xml),root=tree.children[0]
 const rootTag=xml.replace(/<!--[\s\S]*?-->|<\?[\s\S]*?\?>/g,'').trim().match(/^<([^\s/>]+)/)?.[1]??'',namespace=rootTag.includes(':')?`xmlns:${rootTag.split(':')[0]}`:'xmlns'
 if(tree.children.length!==1||root.name!=='clear'||root.attrs[namespace]!=='http://schemas.microsoft.com/office/drawing/2014/chartex')throw Error('地圖二進位快取不是預期的地圖 XML')
 return root
}
