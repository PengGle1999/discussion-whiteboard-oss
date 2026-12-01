export const RELEASE_API = 'https://api.github.com/repos/PengGle1999/discussion-whiteboard-oss/releases/latest'
export const RELEASE_PAGE = 'https://github.com/PengGle1999/discussion-whiteboard-oss/releases'
export type ReleaseResult = {kind:'none'|'current'} | {kind:'available';version:string;url:string}
export function createReleaseSession(check:()=>Promise<ReleaseResult>) {
  let startupAttempted=false
  let pending:Promise<ReleaseResult>|undefined
  let latest:Promise<ReleaseResult>|undefined
  return (automatic:boolean):Promise<ReleaseResult>=>{
    if(automatic&&startupAttempted&&latest)return latest
    if(automatic)startupAttempted=true
    if(pending)return pending
    const request=check().finally(()=>{if(pending===request)pending=undefined})
    pending=request;latest=request
    return request
  }
}
const versionPattern = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/
export function compareVersions(a:string,b:string):number {
  if(!versionPattern.test(a)||!versionPattern.test(b))throw new Error('invalid-version')
  const x=a.split('.').map(Number),y=b.split('.').map(Number)
  for(let i=0;i<3;i++)if(x[i]!==y[i])return Math.sign(x[i]-y[i])
  return 0
}
export async function checkRelease(current:string,fetcher:typeof fetch=fetch):Promise<ReleaseResult> {
  const controller=new AbortController()
  const timer=setTimeout(()=>controller.abort(),8000)
  try {
    const response=await fetcher(RELEASE_API,{credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',signal:controller.signal,headers:{Accept:'application/vnd.github+json'}})
    if(response.status===404)return {kind:'none'}
    if(response.status===403||response.status===429)throw new Error('rate-limit')
    if(!response.ok)throw new Error('unavailable')
    const body=await response.text()
    if(body.length>262144)throw new Error('invalid-release')
    const data:unknown=JSON.parse(body)
    if(!data||typeof data!=='object')throw new Error('invalid-release')
    const release=data as Record<string,unknown>
    if(release.draft!==false||release.prerelease!==false||typeof release.tag_name!=='string'||!release.tag_name.startsWith('v'))throw new Error('invalid-release')
    const version=release.tag_name.slice(1)
    if(compareVersions(version,current)<=0)return {kind:'current'}
    // Never navigate to a URL or render release HTML supplied by the response.
    return {kind:'available',version,url:`${RELEASE_PAGE}/tag/v${version}`}
  } finally {clearTimeout(timer)}
}
