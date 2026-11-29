export type WaitResult='ready'|'cancelled'|'timed-out'|'capacity';
/** Waiting owns no mutation lock. Activity is delivered locally, not model polling. */
export function createModificationWaiter(options:{maxPending:number;timeoutMs:number;changed?:()=>void}){
 const pending=new Map<string,()=>void>();let disposed=false;
 const signal=()=>{for(const check of [...pending.values()])check()};
 return {
  pending:()=>[...pending.keys()],signal,
  dispose(){disposed=true;signal()},
  wait(id:string,authorized:()=>boolean,busy:()=>boolean):Promise<WaitResult>{
   if(disposed||!authorized())return Promise.resolve('cancelled');
   if(!busy())return Promise.resolve('ready');
   if(pending.has(id)||pending.size>=options.maxPending)return Promise.resolve('capacity');
   return new Promise(resolve=>{
    let done=false;
    const finish=(result:WaitResult)=>{if(done)return;done=true;clearTimeout(timer);pending.delete(id);options.changed?.();resolve(result)};
    const check=()=>{try{if(disposed||!authorized())finish('cancelled');else if(!busy())finish('ready')}catch{finish('cancelled')}};
    const timer=setTimeout(()=>finish('timed-out'),options.timeoutMs);
    pending.set(id,check);options.changed?.();check();
   });
  }
 };
}
