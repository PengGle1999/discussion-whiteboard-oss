import {describe,it,expect} from 'vitest';
import {convertToExcalidrawElements} from '@excalidraw/excalidraw';
import {planSceneModification} from './meetingModifyElements';
import {parseBoardModifyInput} from './meetingModifyTypes';
const request=(changes:unknown[])=>parseBoardModifyInput({meetingId:'m',operationId:'o',snapshotId:'s',dependencySetIds:['d'],changes});
describe('native modification planning',()=>{
 it('rejects arrow-bound labels rather than applying shape label geometry',()=>{
  const scene=convertToExcalidrawElements([{type:'rectangle',id:'a',x:0,y:0,width:100,height:80},{type:'arrow',id:'arrow',x:100,y:40,points:[[0,0],[200,0]],start:{id:'a'},label:{id:'label',text:'Arrow label'} as never}],{regenerateIds:false});
  expect(()=>planSceneModification(scene,request([{id:'a',type:'scene',patch:{x:40}}]))).toThrow('unsupported-arrow-label');
 });
 it('a style-only change preserves the existing bound arrow geometry',()=>{
  const scene=convertToExcalidrawElements([{type:'rectangle',id:'a',x:0,y:0,width:100,height:80},{type:'rectangle',id:'b',x:300,y:0,width:100,height:80},{type:'arrow',id:'arrow',x:100,y:30,points:[[0,0],[200,10]],start:{id:'a'},end:{id:'b'}}],{regenerateIds:false});
  const plan=planSceneModification(scene,request([{id:'a',type:'scene',patch:{strokeColor:'#ff0000'}}]));
  expect(plan.elements.find(e=>e.id==='arrow')).toBe(scene.find(e=>e.id==='arrow'));
 });
 it('moves a shape with its label and bound arrow while preserving unrelated identity',()=>{
  const scene=convertToExcalidrawElements([{type:'rectangle',id:'a',x:0,y:0,width:100,height:80,label:{id:'label',text:'A'} as never},{type:'rectangle',id:'b',x:300,y:0,width:100,height:80},{type:'arrow',id:'arrow',x:100,y:40,points:[[0,0],[200,0]],start:{id:'a'},end:{id:'b'}},{type:'text',id:'other',x:700,y:10,text:'human'}],{regenerateIds:false});
  const before=JSON.stringify(scene);
  const plan=planSceneModification(scene,request([{id:'a',type:'scene',patch:{x:40}}]));
  expect(plan.elements.find(e=>e.id==='other')).toBe(scene.find(e=>e.id==='other'));
  expect(plan.elements.find(e=>e.id==='label')!.x).toBe(scene.find(e=>e.id==='label')!.x+40);
  expect(plan.elements.find(e=>e.id==='arrow')!.x).toBeGreaterThan(scene.find(e=>e.id==='arrow')!.x);
  expect(JSON.stringify(scene)).toBe(before);
  expect(plan.elements.find(e=>e.id==='a')!.version).toBeGreaterThan(scene.find(e=>e.id==='a')!.version);
 });
 it('preserves text style while recomputing dimensions and does not edit a missing target',()=>{
  const scene=convertToExcalidrawElements([{type:'text',id:'t',x:0,y:0,text:'a',strokeColor:'#ff0000'}],{regenerateIds:false});
  const result=planSceneModification(scene,request([{id:'t',type:'scene',patch:{text:'a much longer label'}}])).elements[0];
  expect(result.width).toBeGreaterThan(scene[0].width);expect(result.strokeColor).toBe('#ff0000');
  expect(()=>planSceneModification(scene,request([{id:'absent',type:'scene',patch:{x:1}}]))).toThrow();
 });
});
