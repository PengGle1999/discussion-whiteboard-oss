import {afterEach,expect,it,vi} from 'vitest'
import {act,cleanup,fireEvent,render,screen} from '@testing-library/react'
import {installSharedPreferences} from '../shared/preferenceStorage'
import {LANGUAGE_KEY,useUiLanguage} from './language'
afterEach(()=>{cleanup();vi.restoreAllMocks();localStorage.clear()})
function View(){const{language,setLanguage}=useUiLanguage();return <button onClick={()=>setLanguage(language==='en'?'zh-TW':'en')}>{language}</button>}
it('synchronizes mounted controls, persists changes and adopts a selected profile',()=>{
 render(<><View/><View/></>)
 fireEvent.click(screen.getAllByText('zh-TW')[0])
 expect(screen.getAllByText('en')).toHaveLength(2)
 expect(localStorage.getItem(LANGUAGE_KEY)).toBe('en')
 const save=vi.fn();let release:()=>void
 act(()=>{release=installSharedPreferences({[LANGUAGE_KEY]:'zh-TW'},save)})
 expect(screen.getAllByText('zh-TW')).toHaveLength(2)
 fireEvent.click(screen.getAllByText('zh-TW')[0])
 expect(save).toHaveBeenCalledWith({[LANGUAGE_KEY]:'en'})
 act(()=>release!())
 cleanup();render(<View/>);expect(screen.getByText('en')).toBeVisible()
})

it('keeps a session language when browser writes are blocked',()=>{
 render(<View/>);vi.spyOn(Storage.prototype,'setItem').mockImplementation(()=>{throw new Error('quota')})
 fireEvent.click(screen.getByRole('button',{name:'zh-TW'}))
 expect(screen.getByRole('button',{name:'en'})).toBeVisible()
 act(()=>window.dispatchEvent(new Event('discussion-whiteboard.preferences-changed')))
 expect(screen.getByRole('button',{name:'zh-TW'})).toBeVisible()
})
