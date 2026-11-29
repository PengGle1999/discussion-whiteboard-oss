import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {MeetingUndoPanel} from './MeetingUndoPanel';
afterEach(cleanup);
function setup(fail=false){
 const runtime={list:()=>({records:[{id:'modify:sample',kind:'modify',operationId:'sample',eventTime:0,status:'ready'}]}),preview:vi.fn(async()=>{if(fail)throw Error('batch-conflict');return {token:'t',batchId:'modify:sample',sceneCount:1,cardCount:0,kind:'modify',eventTime:0}}),confirm:vi.fn(async()=>({status:'saved'})),cancel:vi.fn()};
 const view=render(<MeetingUndoPanel runtime={runtime as any}/>);return Object.assign(runtime,{view});
}
it('brings the preview into focus without applying undo until explicit confirmation',async()=>{
 const runtime=setup();fireEvent.click(screen.getByRole('button',{name:'檢查撤銷 sample'}));
 const dialog=await screen.findByRole('dialog');await waitFor(()=>expect(document.activeElement).toBe(dialog));
 expect(runtime.confirm).not.toHaveBeenCalled();fireEvent.click(screen.getByRole('button',{name:'確認撤銷這一批'}));
 await waitFor(()=>expect(runtime.confirm).toHaveBeenCalledWith('t'));expect(await screen.findByRole('status')).toHaveTextContent('已撤銷並保存');
});
it('brings a rejected check into focus and offers no confirmation',async()=>{
 const runtime=setup(true);fireEvent.click(screen.getByRole('button',{name:'檢查撤銷 sample'}));
 const status=await screen.findByRole('status');await waitFor(()=>expect(document.activeElement).toBe(status));
 expect(status).toHaveTextContent('目標或關聯已變更');expect(screen.queryByRole('dialog')).toBeNull();expect(runtime.confirm).not.toHaveBeenCalled();
});
it('keeps the conflict label after dismissing its explanation',async()=>{
 setup(true);fireEvent.click(screen.getByRole('button',{name:'檢查撤銷 sample'}));await screen.findByRole('status');
 fireEvent.click(screen.getByRole('button',{name:'關閉提示'}));
 expect(screen.queryByRole('status')).toBeNull();expect(screen.getByText('內容已變更，無法撤銷')).toBeInTheDocument();
});
it('retains the list and explains lost permission while cancelling the preview',async()=>{
 const runtime=setup();fireEvent.click(screen.getByRole('button',{name:'檢查撤銷 sample'}));await screen.findByRole('dialog');
 runtime.view.rerender(<MeetingUndoPanel runtime={runtime as any} enabled={false}/>);
 expect(screen.getByText(/會議目前未授權或已暫停/)).toBeInTheDocument();expect(screen.getByRole('button',{name:'檢查撤銷 sample'})).toBeDisabled();expect(runtime.confirm).not.toHaveBeenCalled();
});
