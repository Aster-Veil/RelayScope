// A round starts with an input in the selected session. Parent references
// are resolved by event ID, never by matching prompt text or nearby times.
import {agent,compact} from './ui.js'

export const names={input:'会话输入',answer:'正式答复',progress:'进展',error:'异常',file:'文件',tool:'工具',handoff:'代理通信'}
export const taskNo=n=>n.evidence?.match(/^task-(\d+)\.log/)?.[1]
export const taskLabel=n=>taskNo(n)?'委派 #'+taskNo(n):'委派 '+n.id.slice(0,8)

export function describe(node,events){
  let first=true
  return events.map(event=>{
    const e={...event,node,key:node.id+'/'+event.id,who:node.kind}
    e.label=e.title||names[e.kind]
    if(e.kind==='input'){
      if(first)e.origin=node.relation
      if(e.origin==='derived')e.label='派生启动词'
      else if(e.origin==='delegate'){e.label='Codex 委派词';e.who='gemini'}
      else if(['agent','spawn'].includes(e.origin))e.label='子代理任务'
      else if(e.sender)e.label='收到的消息'
      else if(node.exec)e.label='CLI 输入'
      else {e.label='用户输入';e.who='user'}
      first=false
    }
    if(e.kind==='answer')e.label=node.relation==='delegate'?'Codex 原始答复':agent(node)+' 答复'
    if(e.kind==='progress')e.label=e.title||agent(node)+' 进展'
    if(e.kind==='error'&&e.title)e.label=agent(node)+' · '+e.title
    if(e.kind==='handoff'&&e.sender)e.label='收到消息 · '+e.sender.slice(0,8)
    return e
  })
}

function split(events){
  const rounds=[]
  for(const event of events){
    if(event.kind==='input'||!rounds.length)rounds.push({key:event.key,events:[],jobs:[]})
    const round=rounds.at(-1)
    if(event.kind==='input')round.input=event
    round.events.push(event)
  }
  return rounds
}
function parentRound(node,events,parent){
  const thread=events(parent(node))
  const start=thread.findIndex(e=>e.kind==='input'&&e.id===node.anchor)
  if(start<0)return []
  const end=thread.findIndex((e,i)=>i>start&&e.kind==='input')
  return thread.slice(start,end<0?undefined:end)
}

function context(n,events,parent){
  const before=[],after=[]
  let source=n
  if(n.relation==='spawn'&&parent(n)){
    source=parent(n)
    const rounds=split(events(source))
    const origin=rounds.find(r=>r.events.some(e=>e.target===n.id&&e.title==='委派子代理'))
      ||rounds.findLast(r=>r.input&&r.input.time<=n.started)
    if(origin?.input){
      const input=origin.input
      before.push({...input,label:input.origin==='delegate'?input.label:'父任务输入',via:n})
      const reply=origin.events.find(e=>e.kind==='answer'&&e.time>=n.started)
      if(reply)after.push({...reply,label:'Codex 主任务答复'})
      if(origin!==rounds[0])return {before,after}
    }else return {before,after}
  }
  const seen=new Set()
  while(['delegate','derived','agent'].includes(source.relation)&&!seen.has(source.id)){
    seen.add(source.id)
    const thread=parentRound(source,events,parent)
    const input=thread[0]
    if(!input)break
    if(source.relation==='delegate'){
      const result=events(source).findLast(e=>e.kind==='answer'||e.kind==='error')
      const reply=thread.find(e=>e.kind==='answer'&&e.time>=(result?.time||source.started))
      if(reply)after.push({...reply,label:'Gemini 后续答复'})
    }
    before.unshift({...input,label:input.who==='user'?'原始指令':input.label,via:source})
    if(input.origin!=='derived')break
    source=input.node
  }
  return {before,after}
}

export function organize(n,jobs,events,parent){
  const own=split(events(n))
  const anchors=new Map(own.filter(r=>r.input).map(r=>[r.input.id,r]))
  const detached=[]
  for(const job of jobs){
    const round=anchors.get(job.anchor)
    if(round)round.jobs.push(job)
    else detached.push({key:job.id,events:[],jobs:[job],detached:true})
  }
  if(!own.length)own.push({key:n.id,events:[],jobs:[]})
  const {before,after}=context(n,events,parent)
  const first=own.find(r=>r.input)||own[0]
  let sequence=0
  for(const r of own){
    r.latest=r===own.at(-1)
    r.name=r.input?'第 '+(++sequence)+' 轮':own.length===1?'会话记录':'输入前记录'
    r.preview=compact(r.input?.text.slice(0,180))||r.input?.label||'未记录输入'
    r.prefix=r===first?before:[]
    r.suffix=r===first?after:[]
  }
  for(const r of detached){
    r.name='轮次未知'
    r.preview=taskLabel(r.jobs[0])+' · 缺少上级输入依据'
    r.prefix=[];r.suffix=[]
  }
  return [...detached,...own]
}

const important=e=>['input','answer','error'].includes(e.kind)
export function pathFor(round,job,events){
  const items=round.events.filter(important)
  const turns=job?events(job).filter(important):[]
  // Keep the dispatch input before the child even when client clocks coincide.
  const ordered=job?[...items,...turns].sort((a,b)=>a.time-b.time):items
  if(round.input&&ordered[0]!==round.input){
    ordered.splice(ordered.indexOf(round.input),1)
    ordered.unshift(round.input)
  }
  return [...round.prefix,...ordered,...round.suffix]
}

export function pairs(stages){
  const original=stages.find(e=>e.kind==='input'&&e.who==='user')
  const derived=stages.find(e=>e.origin==='derived')
  const prompt=stages.find(e=>e.origin==='delegate')
  const reply=prompt&&stages.find(e=>e.kind==='answer'&&e.node.id===prompt.node.id&&e.time>=prompt.time)
  const next=reply&&stages.find(e=>e.kind==='answer'&&e.node.id===reply.node.parent&&e.time>=reply.time)
  const presets=[]
  if(original&&prompt)presets.push(['对照需求',original,prompt])
  if(reply&&next)presets.push(['对照答复',reply,next])
  if(original&&derived)presets.push(['对照启动词',original,derived])
  return presets
}

export function roundState(n,round){
  if(round.detached)return null
  if(round.latest)return n
  const final=round.events.findLast(e=>e.kind==='answer'||e.kind==='error')
  if(!final)return {status:'unknown'}
  if(final.kind==='error')return {status:final.status||'failed'}
  return {status:final.turnStatus||(n.kind==='gemini'?'replied':'unknown'),duration:final.turnDuration}
}
