import { describe, expect, it } from 'vitest';
import { createStoredAddLedger, digestAddition } from './meetingAddLedger';
describe('durable addition receipts', () => {
  it('retains an uncertain operation across recreation with scope separation', async () => {
    const data = new Map<string,string>();
    const storage = {getItem:(key:string)=>data.get(key)??null,setItem:(key:string,value:string)=>{data.set(key,value)}};
    const record = {operationId:'op',status:'prepared' as const,digest:await digestAddition({key:'a'}),eventTime:1,writtenTime:1};
    createStoredAddLedger(storage,'board:generation').write([record]);
    expect(createStoredAddLedger(storage,'board:generation').read()).toEqual([record]);
    expect(createStoredAddLedger(storage,'other:generation').read()).toEqual([]);
  });
  it('fails closed on corrupt or oversized receipts and propagates quota failures', () => {
    expect(()=>createStoredAddLedger({getItem:()=>'{bad',setItem:()=>{}},'b').read()).toThrow();
    expect(()=>createStoredAddLedger({getItem:()=> ' '.repeat(256*1024+1),setItem:()=>{}},'b').read()).toThrow();
    expect(()=>createStoredAddLedger({getItem:()=>null,setItem:()=>{throw new Error('quota')}},'b').write([])).toThrow('quota');
  });
});
