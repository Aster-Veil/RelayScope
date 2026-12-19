const paths = {
  side:'M3 5q0-2 2-2h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2ZM9 3v18',
  search:'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0ZM16 16l5 5',
  lock:'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3',
  sync:'M20 10a8 8 0 0 0-14-4L3 9m0-5v5h5m-4 5a8 8 0 0 0 14 4l3-3m0 5v-5h-5',
  arrow:'m9 6 6 6-6 6', back:'m15 6-6 6 6 6', up:'m6 15 6-6 6 6', down:'m6 9 6 6 6-6',
  split:'M3 4h7v16H3zM14 4h7v16h-7z',
  graph:'M9 3h6v5H9zM3 16h6v5H3zM15 16h6v5h-6zM12 8v4M6 16v-4h12v4',
  route:'M8 5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0ZM16 19a2.5 2.5 0 1 1 5 0 2.5 2.5 0 1 1-5 0ZM8 5h8a3.5 3.5 0 0 1 0 7H8a3.5 3.5 0 0 0 0 7h8',
  pulse:'M2 12h5l3-8 4 16 3-8h5', close:'m6 6 12 12M18 6 6 18',
  focus:'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
  restore:'M9 3v6H3m12-6v6h6m0 6h-6v6M9 21v-6H3',
  copy:'M9 8h10q2 0 2 2v9q0 2-2 2h-8q-2 0-2-2zM15 5V3H3v12h3',
  source:'m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16',
  list:'M8 6h13M8 12h13M8 18h13M3 6h.8M3 12h.8M3 18h.8',
  time:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 7v5l3 2',
  user:'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4.5 20a7.5 6 0 0 1 15 0',
  terminal:'m4 6 6 6-6 6m9 0h7', check:'m4 12 5 5L20 6',
  file:'M5 3h9l5 5v13H5ZM14 3v6h5M9 13h6m-6 4h4',
  link:'M10 13a4.5 4.5 0 0 0 6.5.2L20 9.7a4.5 4.5 0 0 0-6.4-6.4L11 6m2.9 5a4.5 4.5 0 0 0-6.5-.2L4 14.3a4.5 4.5 0 0 0 6.4 6.4L13 18',
  filter:'M3 7h5m4 0h9M3 17h9m4 0h5M12 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm4 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
  swap:'M3 8h17l-4-4M21 16H4l4 4', text:'M4 7V4h16v3M12 4v16m-4 0h8',
  alert:'M12 3 2 21h20ZM12 10v4m0 3v.2', info:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 11v5m0-9v.2',
  book:'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',
  branch:'M6 3v12m0 0q0-4 6-4t6-4M9 18a3 3 0 1 1-6 0 3 3 0 1 1 6 0ZM21 5a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
}
export const $ = (sel, el=document) => el.querySelector(sel)
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
export const icon = (name,size=16) => `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]}"/></svg>`
export const button = (action,ico,title,active=false) => `<button data-action="${action}" class="icon ${active?'on':''}" title="${title}" aria-label="${title}">${icon(ico,17)}</button>`
export function avatar(kind){
  const gemini = '<svg width="19" height="19" viewBox="0 0 24 24" fill="currentColor"><path d="M12 0Q13.5 10.5 24 12 13.5 13.5 12 24 10.5 13.5 0 12 10.5 10.5 12 0Z"/></svg>'
  const codex = '<svg width="19" height="19" viewBox="0 0 24 24" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" fill="none"><path d="M12 2 21 7v10l-9 5-9-5V7ZM8 10l3 3-3 2m5 0h3"/></svg>'
  return `<span class="avatar ${kind}">${kind==='gemini'?gemini:kind==='codex'?codex:icon('user',18)}</span>`
}
export const labels = {running:'运行中',completed:'执行结束',replied:'已答复',failed:'失败',interrupted:'已中断',unknown:'待确认'}
export const status = value => `<span class="status ${value}"><i></i>${labels[value]||'待确认'}</span>`
export const compact = s => String(s||'').replace(/[*`#]/g,'').replace(/\s+/g,' ').trim()
export const count = s => [...(s||'').replace(/[\r\n]+$/,'')].length.toLocaleString('en-US')
export const agent = n => n.name || (n.kind==='gemini'?'Gemini':'Codex')
export const model = n => (n.model||agent(n)).replace(/^gpt-([\d.]+)-astra/i,'GPT-$1 Astra').replace(/^gemini-/, 'Gemini ').replace(/-/g, (v,i)=>i===3 && n.kind==='codex'?'-':' ')
export const pad = x => String(x).padStart(2,'0')
export const clock = t => t?new Date(t*1000).toTimeString().slice(0,5):'—'
export function date(t,year=false){
  const d = new Date(t*1000)
  return (year?d.getFullYear()+' 年 ':'')+(d.getMonth()+1)+' 月 '+d.getDate()+' 日'
}
export function elapsed(n){
  let s = Math.floor(n.status==='running' && n.turnStarted ? Date.now()/1000-n.turnStarted : n.duration)
  if (n.duration==null || s<0) return ''
  return s<60?s+' 秒':s<3600?Math.floor(s/60)+' 分 '+s%60+' 秒':Math.floor(s/3600)+' 小时 '+Math.floor(s/60)%60+' 分'
}
let timeout
export function toast(message){
  $('#toast').textContent=message
  $('#toast').classList.add('show')
  clearTimeout(timeout)
  timeout=setTimeout(()=>$('#toast').classList.remove('show'),2600)
}
export async function copy(text){
  try { await navigator.clipboard.writeText(text); toast('已复制原文') }
  catch { toast('剪贴板不可用，请选择文本后复制') }
}
export async function api(route,params={},method='GET'){
  const res=await fetch('/api/'+route+'?'+new URLSearchParams(params),{method,headers:{'X-RelayScope':'1'}})
  const data=await res.json()
  if(!res.ok) throw Error(data.error||'读取失败')
  return data
}
