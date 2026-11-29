import {parseBoardAddInput, strictRecord, strictArray, boundedString, boundedNumber} from './meetingAddTypes';
export type ModifyPatch=Readonly<{x?:number;y?:number;width?:number;height?:number;text?:string;fontSize?:number;strokeColor?:string;backgroundColor?:string;strokeWidth?:number;opacity?:number;startId?:string|null;endId?:string|null}>;
export type ModifyChange=Readonly<{id:string;type:'scene'|'source-card';patch:ModifyPatch}>;
export type BoardModifyInput=Readonly<{meetingId:string;operationId:string;snapshotId:string;dependencySetIds:readonly string[];changes:readonly ModifyChange[]}>;
const fields=['x','y','width','height','text','fontSize','strokeColor','backgroundColor','strokeWidth','opacity','startId','endId'];
const id=(v:unknown)=>boundedString(v,256,1,'^[^\\u0000-\\u0020\\u007f-\\u009f]+$(?![\\s\\S])');
export function parseBoardModifyInput(value:unknown):BoardModifyInput{
 const r=strictRecord(value,['meetingId','operationId','snapshotId','dependencySetIds','changes']);
 const base=parseBoardAddInput({meetingId:r.meetingId,operationId:r.operationId,snapshotId:r.snapshotId,dependencySetIds:r.dependencySetIds,items:[{type:'text',key:'validation',x:0,y:0,text:'validation'}]});
 let units=0;
 const changes=strictArray(r.changes,1,32).map(raw=>{
  const c=strictRecord(raw,['id','type','patch']);if(c.type!=='scene'&&c.type!=='source-card')throw Error('invalid-modify-type');
  const patch=strictRecord(c.patch,c.type==='source-card'?['x','y']:fields,[]);
  if(!Object.keys(patch).length)throw Error('empty-patch');
  for(const [k,v]of Object.entries(patch)){
   if(k==='text'){patch[k]=boundedString(v,4096,1);units+=(v as string).length;}
   else if(k==='startId'||k==='endId')patch[k]=v===null?null:id(v);
   else if(k==='strokeColor'||k==='backgroundColor'){if(typeof v!=='string'||!(/^(#[0-9a-fA-F]{6}|transparent)$/u.test(v)))throw Error('invalid-color');}
   else patch[k]=boundedNumber(v,k==='opacity'?100:k==='fontSize'?96:k==='strokeWidth'?10:k==='width'||k==='height'?100000:1e6,k==='opacity'?0:k==='fontSize'?12:k==='strokeWidth'?1:k==='width'||k==='height'?0.01:-1e6);
  }
  if(units>16384)throw Error('text-limit');
  return Object.freeze({id:id(c.id),type:c.type,patch:Object.freeze(patch)}) as ModifyChange;
 });
 if(new Set(changes.map(c=>c.id)).size!==changes.length)throw Error('duplicate-target');
 const result=Object.freeze({meetingId:base.meetingId,operationId:base.operationId,snapshotId:base.snapshotId,dependencySetIds:base.dependencySetIds,changes:Object.freeze(changes)});
 if(new TextEncoder().encode(JSON.stringify(result)).length>128*1024)throw Error('modify-byte-limit');
 return result;
}
const number={type:'number'};
export const MEETING_MODIFY_TOOL_DEFINITION={
 name:'board_modify',description:'Modify existing objects only after explicit modification consent. Native IDs must come from the bound snapshot. Up to 32 patches, no deletion or whole-board replacement. Supports only unrotated unlocked text, rectangle, ellipse, diamond, image, and straight two-point arrows. Arrow labels, frames, elbowed/multi-point arrows and rotated relations are rejected. Modify labels by their native text IDs; move bound text via its shape. Arrow layout uses startId/endId bindings, not x/y/size. Waits at most 25 seconds for occupied targets; independent requests may continue. Related changes reject rather than overwrite. Inspect saved/applied-unsaved/unknown/rejected receipt; query board_modify_status after uncertain delivery, never blindly retry with a new ID.',
 annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:true,openWorldHint:false},
 inputSchema:{type:'object',additionalProperties:false,required:['meetingId','operationId','snapshotId','dependencySetIds','changes'],properties:{
  meetingId:{type:'string',maxLength:96},operationId:{type:'string',maxLength:64},snapshotId:{type:'string',maxLength:256},
  dependencySetIds:{type:'array',minItems:1,maxItems:16,items:{type:'string'}},
  changes:{type:'array',minItems:1,maxItems:32,items:{type:'object',additionalProperties:false,required:['id','type','patch'],properties:{
   id:{type:'string',maxLength:256},type:{enum:['scene','source-card']},patch:{type:'object',additionalProperties:false,minProperties:1,properties:{
    x:number,y:number,width:number,height:number,text:{type:'string',minLength:1,maxLength:4096},fontSize:number,strokeColor:{type:'string'},backgroundColor:{type:'string'},strokeWidth:number,opacity:number,startId:{type:['string','null']},endId:{type:['string','null']}
   }}
  }}
 }}
}} as const;
