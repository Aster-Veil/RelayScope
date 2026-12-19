import {$,esc,icon,button,avatar,labels,status,compact,count,agent,model,clock,date,elapsed,toast,copy,api} from './ui.js'
import {names,describe,organize,pathFor,pairs,roundState,taskLabel} from './rounds.js'
import {reader} from './reader.js'
import {rel,title,short,sessionTree,reveal,toggleBranch} from './session-tree.js'

const list=$('#sessions'), steps=$('#steps'), panes=$('#panes'), modal=$('#modal')
const body=document.body
for(const el of document.querySelectorAll('[data-icon]')){
  el.innerHTML=icon(el.dataset.icon,17)
  if(el.title) el.setAttribute('aria-label',el.title)
}
let nodes=new Map(), children=new Map(), warnings=[], tag='', filter='all', scope='', generation=0
let stages=[],log=[],notes=[],current=null,compare=null,logFilter='all',follow=false
let signature='',busy=false,logLimit=150
const byId=id=>nodes.get(id)
const kids=n=>children.get(n?.id)||[]
const parent=n=>byId(n?.parent)
let groups=[],round,job,perNode=new Map(),choices=[],liveNode=null
const events=n=>perNode.get(n?.id)||[]
const delegates=n=>kids(n).filter(c=>c.relation==='delegate')
const trace=$('#trace'),route=$('#route'),dock=$('#dock')
const newest=n=>Math.max(n.updated,...kids(n).filter(c=>c.relation==='delegate').map(c=>c.updated))
const sorted=()=>[...nodes.values()].sort((a,b)=>newest(b)-newest(a))
function library(){
  const q=$('#query').value
  const all=sorted()
  const live=all.filter(n=>n.status==='running')
  const filters=[['all','全部'],['team','协作'],['live','运行中 '+live.length]]
  $('#filters').innerHTML=filters.map(([key,text])=>`<button data-filter="${key}" class="${filter===key?'selected':''}">${text}</button>`).join('')+button('filters','filter','筛选会话',!filters.some(f=>f[0]===filter))
  list.innerHTML=sessionTree(nodes,kids,scope,filter,q)
}
function dependencies(n){
  const parts=new Set([n,...delegates(n)])
  let p=n
  while(parent(p)&&!parts.has(parent(p))&&['spawn','delegate','derived','agent'].includes(p.relation)){
    p=parent(p);parts.add(p)
  }
  return [...parts]
}
const revision=n=>dependencies(n).map(i=>[i.id,i.revision,i.status,i.anchor,i.parent,i.evidence,i.title].join(':')).join('|')
async function load(id,refresh=false){
  const n=byId(id)
  if(!n){toast('本地未找到这个会话');return}
  const stamp=++generation
  const version=revision(n)
  if(!refresh){
    reveal(n,nodes)
    scope=id;reset()
    body.classList.remove('drawer')
    panes.innerHTML='<div class="empty">正在读取本地记录…</div>'
    library()
  }
  try {
    const parts=dependencies(n)
    const data=await Promise.all(parts.map(x=>api('session',{id:x.id})))
    if(stamp!==generation)return
    perNode=new Map(parts.map((node,i)=>[node.id,describe(node,data[i].events)]))
    notes=[...new Set(data.map((d,i)=>d.note||parts[i].note).filter(Boolean))]
    groups=organize(n,delegates(n),events,parent)
    signature=version
    const selected=refresh&&groups.find(r=>r.key===round?.key&&(!follow||r.jobs.some(j=>j.id===job?.id&&j.status==='running')))
    const live=groups.findLast(r=>r.jobs.some(j=>j.status==='running'))
    selectRound(selected||live||groups.at(-1),selected?job?.id:null,refresh&&!!round)
    if(!refresh) $('.session-row.active')?.scrollIntoView({block:'nearest'})
  }catch(error){
    if(stamp!==generation)return
    signature=''
    if(!refresh||!round)panes.innerHTML=`<div class="empty">读取会话失败 · ${esc(error.message)} <button data-action="refresh">重试</button></div>`
    else toast('会话更新失败，保留上次内容')
    console.error(error)
  }
}
function reset(){
  signature='';groups=[];round=job=liveNode=current=compare=null
  perNode.clear();stages=[];choices=[];log=[];notes=[];follow=false
  body.classList.remove('compare','focus')
  trace.hidden=true
  for(const el of [$('#bar'),route,dock,$('#tabs'),steps,panes])el.replaceChildren()
}
function jump(id){
  if(!byId(id)){toast('本地未找到关联会话');return}
  if(modal.open)modal.close()
  if(location.hash.slice(1)!==id)history.pushState(null,'','#'+id)
  load(id)
}
function allChoices(){
  const all=new Map()
  for(const r of groups){
    for(const j of r.jobs.length?r.jobs:[null]){
      for(const e of pathFor(r,j,events)){
        if(all.has(e.key))continue
        const group=r.name+(j&&e.node===j?' · '+taskLabel(j):'')
        all.set(e.key,{...e,group})
      }
    }
  }
  return [...all.values()]
}
function selectRound(r,jobId,refresh=false){
  const n=byId(scope), old=current, wasLive=follow, oldCompare=compare
  round=r
  job=r.jobs.find(j=>j.id===jobId)||r.jobs.findLast(j=>j.status==='running')||r.jobs.at(-1)
  stages=pathFor(r,job,events)
  log=[...r.events,...events(job)].sort((a,b)=>a.time-b.time).reverse()
  liveNode=job?.status==='running'?job:r.latest&&n.status==='running'?n:null
  if(!refresh){
    follow=!!liveNode
    choices=[];compare=null;trace.hidden=true;logLimit=150;logFilter='all'
    body.classList.remove('focus')
  }
  const previousChoices=choices
  if(compare){
    choices=allChoices()
    compare=compare.map(e=>choices.find(c=>c.key===e.key))
    if(compare.some(e=>!e))compare=null
  }
  const keep=refresh&&!follow&&(stages.find(e=>e.key===old?.key)||log.find(e=>e.key===old?.key))
  const own=stages.filter(e=>e.node.id===scope)
  const terminal=own.findLast(e=>['answer','error'].includes(e.kind))
  const last=stages.findLast(e=>['answer','error'].includes(e.kind))
  if(!liveNode)follow=false
  if(follow){
    current=log.find(e=>e.node===liveNode&&['progress','error'].includes(e.kind))||
      log.find(e=>e.node===liveNode&&e.kind==='input')
  }else{
    current=keep||(['spawn','agent','delegate'].includes(n.relation)&&terminal)||last||stages.at(-1)||log[0]
  }
  const changed=!refresh||wasLive!==follow||!!oldCompare!==!!compare||old?.key!==current?.key||
    old?.text!==current?.text||old?.status!==current?.status||old?.kind!==current?.kind||
    (compare&&(compare.some((e,i)=>e.text!==oldCompare[i].text)||choices.length!==previousChoices.length||
      choices.some((e,i)=>e.key!==previousChoices[i].key)))
  updateControls(changed)
  if(changed)render()
  else if(follow)activity()
}

function bar(){
  const n=byId(scope)
  if(!n||!round)return
  const state=liveNode||roundState(n,round)||job
  const owner=liveNode||(round.detached?job:n)
  const when=liveNode?.turnStarted||round.input?.time||round.events[0]?.time||job?.started
  const presets=pairs(stages)
  const label=n.relation==='delegate'?taskLabel(n)+' · '+short(n):short(n)
  const picker=groups.length>1?`<button class="bar-button picker" data-action="rounds" title="切换轮次">${icon('list')}${round.name}${icon('down',14)}</button>`:''
  const branch=round.jobs.length>1?`<button class="bar-button picker" data-action="jobs">${taskLabel(job)}${icon('down',14)}</button>`:''
  const selected=job&&round.jobs.length===1?'<span>'+taskLabel(job)+'</span>':''
  const actions=presets.map(([name],i)=>`<button data-pair="${i}" class="bar-button ${i===0?'primary':''}">${i===0?icon('split'):''}${name}</button>`).join('')
  $('#bar').innerHTML=`<span class="reopen">${button('sidebar','side','显示会话列表')}</span>
    <div class="bar-title"><b title="${esc(title(n))}">${esc(label)}</b>
      <div>${status(state.status)}<span>${esc(agent(owner))}</span>
      ${when?`<span>${date(when)} ${clock(when)}</span>`:''}
      ${selected}
      ${elapsed(state)?`<span>${icon('time',13)}${elapsed(state)}</span>`:''}</div></div>
    ${compare?`<button class="bar-button primary" data-action="compare">${icon('close')}退出对照</button>`:
      `${picker}${branch}${actions}<button class="bar-button ${presets.length?'custom':'primary'}" data-action="compare" aria-label="自由对照" title="自由选择任意两份原文" ${!stages.length||stages.length<2&&groups.length===1?'disabled':''}>${icon('split')}<span>${presets.length?'自由对照':'并排对照'}</span></button>`}`
}
function showRounds(){
  dialog('切换轮次',groups.map(r=>{
    const time=r.input?.time||r.events[0]?.time||r.jobs[0]?.started
    return `<button class="choice ${r===round?'on':''}" data-round="${esc(r.key)}">
      <span><b>${r.name}</b>${r.jobs.length?`<small>${r.jobs.length} 次委派</small>`:''}
      ${r.jobs.some(j=>j.status==='running')?status('running'):''}<time>${time?date(time)+' '+clock(time):''}</time></span>
      <span class="preview">${esc(r.preview)}</span></button>`
  }).reverse().join(''))
  $('.choice.on',modal)?.scrollIntoView({block:'nearest'})
}
function showJobs(){
  dialog('选择本轮委派',round.jobs.map(j=>`<button class="choice ${j===job?'on':''}" data-job="${j.id}">
    <span><b>${taskLabel(j)}</b>${status(j.status)}<time>${clock(j.started)}</time></span>
    <span class="preview">${esc(short(j))}</span></button>`).join(''))
}
function path(initial){
  const previous=route.scrollLeft
  const items=stages.map((e,i)=>{
    const active=!follow&&current?.key===e.key
    return `<button class="stage ${active?'active':''}" aria-pressed="${active}" data-stage="${i}" title="${esc(compact(e.text.slice(0,100)))}">
      ${avatar(e.who)}<span><b>${esc(e.label)}</b><small>${count(e.text)} 字符</small></span></button>`
  })
  if(liveNode)items.push(`<button class="stage pulse ${follow?'active':''}" data-action="follow" aria-pressed="${follow}">${icon('pulse',20)}<span><b>实时进展</b><small>${esc(agent(liveNode))}</small></span></button>`)
  route.innerHTML=items.join(icon('arrow',14))
  route.scrollLeft=previous
  if(initial)revealStage()
}
function revealStage(){
  $('.active',route)?.scrollIntoView({block:'nearest',inline:'nearest'})
}
window.addEventListener('resize',revealStage)
function isError(e){return e.kind==='error'||['failed','interrupted'].includes(e.status)}
function footer(){
  const tabs=[['all','pulse','执行记录'],['file','file','文件操作'],['handoff','branch','代理通信'],['error','alert','异常']]
  dock.innerHTML=tabs.map(([key,ico,name])=>{
    const size=log.filter(e=>key==='all'||(key==='error'?isError(e):e.kind===key)).length
    return key!=='all'&&!size?'':`<button class="${!trace.hidden&&key===logFilter?'on':''} ${key==='error'?'warning':''}" data-log="${key}" title="${name}" aria-label="${name} ${size}" aria-expanded="${!trace.hidden&&key===logFilter}">${icon(ico)}<span>${name}</span><small>${size}</small></button>`
  }).join('')+'<span class="spacer"></span>'+
    (notes.length?`<button class="warning" data-action="notes" title="数据说明" aria-label="数据说明">${icon('info')}<span>数据说明</span></button>`:'')+
    `<button data-action="graph">${icon('graph')}会话关系</button>`
}
function updateControls(initial=false){
  bar();path(initial);footer()
  if(!trace.hidden)timeline(initial)
}
function timeline(initial=false){
  $('#tabs').innerHTML=`<select id="logFilter" aria-label="筛选执行记录">${[['all','全部事件'],['progress','公开进展'],['tool','工具调用'],['file','文件操作'],['handoff','代理通信'],['error','失败或中断']].map(([k,v])=>`<option value="${k}" ${logFilter===k?'selected':''}>${v}</option>`).join('')}</select>
    ${job?`<small>${taskLabel(job)}</small>`:''}${button('close-log','close','收起执行记录')}`
  const previous=steps.scrollTop
  let html='',shown=0
  for(const [idx,e] of log.entries()){
    if(logFilter!=='all'&&!(logFilter==='error'?isError(e):e.kind===logFilter))continue
    if(shown++>=logLimit){
      html+='<button class="more" data-action="more">继续查看较早记录</button>'
      break
    }
    const target=byId(e.target||e.sender)
    const hint=target?agent(target)+' · '+short(target):compact(e.text.slice(0,180))
    const meta=agent(e.node)+' · '+(labels[e.status]||names[e.kind])
    html+=`<div class="step ${current?.key===e.key?'active':''}">
      <button data-event="${idx}" title="${esc(e.source)}"><i class="kind ${e.kind}">${icon(({tool:'terminal',file:'file',progress:'pulse',handoff:'branch',error:'alert'})[e.kind]||'book',15)}</i>
      <span class="step-body"><span class="step-head"><b>${esc(e.label)}</b><time>${clock(e.time)}</time></span>
      <span class="preview">${esc(hint||e.title||'附件')}</span><span class="meta-line ${isError(e)?'failed':''}">${esc(meta)}</span></span></button>
      ${target?`<button class="goto" data-node="${target.id}">进入关联会话 ${icon('arrow',12)}</button>`:''}</div>`
  }
  steps.innerHTML=html||'<p class="empty">暂无匹配的公开记录</p>'
  steps.scrollTop=initial?0:previous
}
function showLog(key){
  trace.hidden=!trace.hidden&&key===logFilter
  if(!trace.hidden){logFilter=key;logLimit=150;timeline(true)}
  footer()
}
function activity(){
  const page=$('.page')
  if(!page||!liveNode)return
  let box=$('.activity',page)
  if(!box){box=document.createElement('section');box.className='activity';page.prepend(box)}
  const recent=log.find(e=>e.node===liveNode)
  const prompt=log.find(e=>e.node===liveNode&&e.kind==='input')
  const agents=kids(liveNode).filter(c=>['agent','spawn'].includes(c.relation)&&
    ((c.anchor&&c.anchor===round.input?.id)||log.some(e=>e.target===c.id)))
  const failed=log.find(isError)
  box.innerHTML=`<div><i class="live-dot"></i><b>${esc(agent(liveNode))} 正在执行</b><time>最近记录 ${clock(recent?.time||liveNode.updated)}</time></div>
    ${prompt&&current!==prompt?`<button class="brief" data-event="${log.indexOf(prompt)}">${esc(compact(prompt.text.slice(0,240))||'查看任务输入')}</button>`:''}
    <div class="activity-links">
    ${recent&&recent!==current?`<button data-log="all">${icon('pulse')}最近操作 · ${esc(recent.label)}</button>`:''}
    ${agents.length?`<button data-action="graph">${icon('branch')}子代理 ${agents.length} · ${agents.filter(a=>a.status==='running').length} 个运行中</button>`:''}
    ${failed?`<button data-log="error" class="warning">${icon('alert')}查看本轮异常</button>`:''}
    </div>`
}
function render(replaceSide){
  body.classList.toggle('compare',!!compare)
  if(!current&&!compare){
    panes.innerHTML=follow?'<div class="paper scroll"><div class="page"><p class="empty">等待公开进展，可从执行记录查看最近操作。</p></div></div>':
      '<div class="empty">当前会话暂无可读原文，请查看执行记录或关联会话。</div>'
    if(follow)activity()
    return
  }
  const items=compare||[current]
  const make=(event,side)=>reader(event,{stages:compare?choices:null,side,showInfo,focus:body.classList.contains('focus'),choose:i=>{
    compare[side]=choices[i];render(side)
  }})
  if(replaceSide!==undefined)panes.children[replaceSide].replaceWith(make(items[replaceSide],replaceSide))
  else panes.replaceChildren(...items.map(make))
  if(follow)activity()
}
function dialog(name,html){
  modal.className=''
  modal.innerHTML=`<header><b>${name}</b>${button('close','close','关闭')}</header><div class="details scroll">${html}</div>`
  modal.showModal()
}
function showInfo(e){
  const n=e.node
  const via=e.via||n
  const facts=[['会话',title(n)],['客户端',n.kind==='codex'?'Codex':'Antigravity'],['模型',e.model||n.model],['会话 ID',n.id],['出处',e.source],['关联依据',via.evidence],['发件会话',e.sender],['目标会话',e.target],['上级会话',via.parent],['记录时间',new Date(e.time*1000).toLocaleString()],['会话末轮用时',elapsed(n)],['当前状态',labels[n.status]],['目录',n.cwd],['说明',n.note]]
  dialog('原文出处',`<dl>${facts.filter(x=>x[1]).map(([k,v])=>`<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
     <p>字符数忽略文末换行。复制保留记录中的完整文本。</p>
     <button class="bar-button" data-copy="${n.id}">${icon('copy')}复制会话 ID</button>`)
}
function graph(){
  let root=byId(scope)
  const visited=new Set()
  while(parent(root)&&!visited.has(root.id)){visited.add(root.id);root=parent(root)}
  const path=new Set([...visited,root.id])
  visited.clear()
  function draw(n){
    if(visited.has(n.id))return ''
    visited.add(n.id)
    return `<li><button class="node ${scope===n.id?'active':''}" data-node="${n.id}">
      ${avatar(n.kind)}<span><b>${esc(short(n))}</b><small>${esc([rel[n.relation]||'主会话',model(n),elapsed(n),n.id.slice(0,8)].filter(Boolean).join(' · '))}</small>
      ${n.evidence?`<small>${esc(n.evidence)}</small>`:''}
      ${n.activity&&n.status==='running'?`<small>${esc(n.activity)}</small>`:''}</span>${status(n.status)}</button>
      ${kids(n).length?`<details ${path.has(n.id)||n.parent===scope?'open':''}><summary>${kids(n).length} 个下级会话</summary><ul>${kids(n).map(draw).join('')}</ul></details>`:''}</li>`
  }
  dialog('会话关系',`<ul class="tree">${draw(root)}</ul>`)
  $('.node.active',modal)?.scrollIntoView({block:'center'})
}

function toggleCompare(preset){
  if(compare){compare=null;choices=[]}
  else{
    choices=allChoices()
    if(choices.length<2){toast('没有第二份可对照的原文');return}
    follow=false
    const right=stages.find(e=>e.key===current?.key)||stages.at(-1)||choices.at(-1)
    const left=stages.find(e=>e.key!==right.key)||choices.find(e=>e.key!==right.key)
    compare=preset===undefined?[left,right]:pairs(stages)[preset].slice(1)
    body.classList.remove('focus')
    trace.hidden=true
  }
  render();updateControls(true)
}
function sidebar(){
  if(body.classList.contains('drawer'))body.classList.remove('drawer')
  else if(getComputedStyle(body).getPropertyValue('--drawer').trim()==='1'||compare||body.classList.contains('focus')){
    body.classList.add('drawer')
    $('.session-row.active')?.scrollIntoView({block:'center'})
  }
  else body.classList.toggle('collapsed')
}
document.addEventListener('click',e=>{
  const b=e.target.closest('button,[data-action]')
  if(e.target===modal)modal.close()
  if(!b)return
  const d=b.dataset
  if(d.branch){
    toggleBranch(d.branch);library()
    list.querySelector('[data-branch="'+d.branch+'"]')?.focus({preventScroll:true})
    return
  }
  if(d.node)return jump(d.node)
  if(d.copy)return copy(d.copy)
  if(d.filter){filter=d.filter;modal.close();library();list.scrollTop=0;return}
  if(d.round!==undefined){modal.close();const r=groups.find(g=>g.key===d.round);if(r)selectRound(r);return}
  if(d.job){modal.close();selectRound(round,d.job);return}
  if(d.pair!==undefined)return toggleCompare(d.pair)
  if(d.log)return showLog(d.log)
  if(d.event!==undefined||d.stage!==undefined){
    current=d.event!==undefined?log[d.event]:stages[d.stage]
    follow=false
    if(getComputedStyle(body).getPropertyValue('--overlay').trim()==='1')trace.hidden=true
    updateControls();render()
    return
  }
  switch(d.action){
    case 'sidebar':sidebar();break
    case 'rounds':showRounds();break
    case 'jobs':showJobs();break
    case 'close-log':trace.hidden=true;footer();break
    case 'refresh':sync(true);break
    case 'more':logLimit+=150;timeline();break
    case 'filters':
      dialog('筛选会话',`<div class="options">${Object.entries({all:'全部会话',gemini:'Antigravity',codex:'Codex',...labels}).map(([k,v])=>`<button data-filter="${k}">${v} ${filter===k?icon('check'):''}</button>`).join('')}</div>`)
      break
    case 'notes':dialog('数据说明',notes.map(x=>'<p>'+esc(x)+'</p>').join(''));break
    case 'graph':graph();break
    case 'close':modal.close();break
    case 'compare':toggleCompare();break
    case 'focus':{
      const focus=body.classList.toggle('focus')
      b.innerHTML=icon(focus?'restore':'focus',17);b.title=focus?'退出专注阅读':'专注阅读'
      b.setAttribute('aria-label',b.title)
      break
    }
    case 'follow':
      follow=true;selectRound(round,job?.id,true);break
  }
})
$('#query').oninput=()=>{library();list.scrollTop=0}
$('#tabs').onchange=e=>{if(e.target.id==='logFilter'){logFilter=e.target.value;logLimit=150;timeline(true);footer()}}
document.addEventListener('keydown',e=>{
  if(modal.open)return
  if(e.key==='Escape'){
    if(body.classList.contains('drawer'))body.classList.remove('drawer')
    else if(!trace.hidden&&!body.classList.contains('focus')){trace.hidden=true;footer()}
    else if(compare)toggleCompare()
    else if(body.classList.contains('focus'))$('[data-action="focus"]')?.click()
  }
  if(!(e.metaKey||e.ctrlKey))return
  if(e.key==='k'){
    e.preventDefault()
    if(!$('#library').getClientRects().length || getComputedStyle($('#library')).visibility==='hidden')sidebar()
    $('#query').focus();$('#query').select()
  }
  if(e.key==='f'){
    const pane=e.target.closest('.pane')||$('.pane:hover')||$('.pane')
    if(pane){e.preventDefault();$('[data-action="find"]',pane).click()}
  }
})
window.onpopstate=()=>{if(nodes.size)jump(location.hash.slice(1)||sorted()[0].id)}
function syncLabel(ok){
  $('#sync').innerHTML=`<i class="${ok?'live-dot':'offline'}"></i>${ok?(warnings.length?'部分数据缺失':'自动刷新'):'连接中断'} ${icon('sync',13)}`
  $('#sync').title=warnings.join('\n')||'每 3 秒检查本地更新，点击立即刷新'
}
async function sync(force=false){
  if(busy)return
  busy=true
  try {
    const res=await fetch('/api/catalog',{headers:{'X-RelayScope':'1',...(!force&&tag?{'If-None-Match':tag}:{})}})
    if(res.status!==304){
      if(!res.ok)throw Error(res.status)
      const data=await res.json()
      warnings=data.warnings
      tag=res.headers.get('etag')
      const previous=nodes
      nodes=new Map(data.nodes.map(n=>[n.id,n]))
      if([...previous.keys()].some(id=>!nodes.has(id))){
        modal.close()
        if(!nodes.has(scope)||[...perNode.keys()].some(id=>!nodes.has(id))){
          generation++
          if(!nodes.has(scope))scope=''
          reset()
        }
      }
      children=new Map()
      for(const n of nodes.values()){
        if(nodes.has(n.parent)){
          if(!children.has(n.parent))children.set(n.parent,[])
          children.get(n.parent).push(n)
        }
      }
      for(const group of children.values())group.sort((a,b)=>a.started-b.started)
      library()
    }
    syncLabel(true)
    if(!nodes.size){
      panes.innerHTML=`<div class="empty">未发现会话。${esc(warnings.join(' '))}</div>`
    }else if(!scope){
      const first=sorted().find(n=>n.status==='running')||sorted().find(n=>!n.parent&&!n.exec)||sorted()[0]
      const requested=location.hash.slice(1)
      if(requested&&!byId(requested))toast('会话已归档或不可用，已切换到可见会话')
      const n=byId(requested)||first
      history.replaceState(null,'','#'+n.id)
      await load(n.id)
    }else if(force||signature!==revision(byId(scope)))await load(scope,true)
    else if(liveNode){bar();if(follow)activity()}
    if(force)toast(warnings.join(' ')||(signature?'已刷新本地记录':'会话详情暂不可用'))
  }catch(err){
    syncLabel(false)
    if(!scope)panes.innerHTML='<div class="empty">无法连接本地服务，正在重试…</div>'
    console.error(err)
  }finally{busy=false}
}
sync()
setInterval(()=>{if(!document.hidden)sync()},3000)
document.addEventListener('visibilitychange',()=>{if(!document.hidden)sync()})
