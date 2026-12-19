import {taskNo} from './rounds.js'
import {avatar,clock,compact,date,elapsed,esc,icon,status} from './ui.js'

export const rel={agent:'Gemini 子代理',derived:'派生会话',delegate:'Codex 委派',spawn:'Codex 子代理',attached:'附属对话'}
const roles={research_analyst:'研究分析',software_engineer:'软件开发',data_experiment_analyst:'数据分析',independent_verifier:'独立核验',document_engineer:'文档制作',code_explorer:'代码探索'}
export const title=n=>n.name? n.name+' · '+(roles[n.role]||n.role||n.title):n.title
export function short(n){
  const text=compact(title(n))
  return text.replace(/^(?:20\d\d\.\d+\.week\d+|\d{4})｜/,'')
    .replace(/^【用户原话】\s*(?:（本轮[^）]*）)?\s*/,'')||text
}
const unlinked=n=>n.exec&&!n.parent
const opened=new Set()
const cliGroup='cli'

export function reveal(n,nodes){
  const path=new Set()
  opened.clear()
  while(n && !path.has(n.id)){
    path.add(n.id)
    if(path.size>1)opened.add(n.id)
    if(unlinked(n))opened.add(cliGroup)
    n=nodes.get(n.parent)
  }
}

export function toggleBranch(id){
  if(opened.has(id))opened.delete(id)
  else opened.add(id)
}

function dayTitle(time){
  const today=new Date()
  if(date(time,true)===date(today/1000,true))return '今天'
  today.setDate(today.getDate()-1)
  return date(time,true)===date(today/1000,true)?'昨天':date(time)
}

// Keep the parent path when a search or status filter matches only a leaf.
export function sessionTree(nodes,kids,scope,filter,query){
  const q=query.trim().toLowerCase()
  const searching=q||!['all','team'].includes(filter)
  function branch(n){
    const children=kids(n).map(branch).filter(Boolean)
    const match=(!q||[n.id,title(n),n.title,n.model,n.cwd,n.role,n.agentPath].join(' ').toLowerCase().includes(q))
      && (filter==='all'||filter==='team'||filter===n.kind||filter===n.status||filter==='live'&&n.status==='running')
    if(!match&&!children.length)return null
    const time=Math.max(n.updated,...children.map(c=>c.time))
    const live=n.status==='running'||children.some(c=>c.live)
    return {n,children,match,time,live}
  }
  const roots=[...nodes.values()].filter(n=>!nodes.has(n.parent))
    .filter(n=>filter!=='team'||kids(n).length).map(branch).filter(Boolean).sort((a,b)=>b.time-a.time)
  function row({n,children,match,time,live}){
    const open=searching||opened.has(n.id)
    const expanded=children.length&&open
    const label=rel[n.relation]||(n.kind==='gemini'?'Gemini':n.exec?'Codex CLI':'Codex')
    const name=short(n)
    const task=n.relation==='delegate' && taskNo(n)
    const toggle=children.length&&!searching?`<button class="branch-toggle" data-branch="${n.id}" aria-label="${open?'收起':'展开'} ${esc(name)}" aria-expanded="${!!open}">${icon(open?'down':'arrow',15)}</button>`:''
    const meta=filter==='live'&&match?elapsed(n):clock(time)
    return `<li>
      <div class="session-row ${scope===n.id?'active':''} ${match?'':'context'}">
        ${toggle}
        <button class="session" data-node="${n.id}" title="${esc(title(n))}" ${scope===n.id?'aria-current="true"':''}>
          <span class="session-title">${task?`<span class="task-id">#${task}</span>`:""}${esc(name)}</span>
          ${filter==='live'&&match?'<span class="preview">'+esc(n.activity||n.agentPath||n.cwd)+'</span>':''}
          <span class="session-line">${avatar(n.kind)}${label}
            ${children.length?`<span class="childcount" title="直接下级会话数">${icon('branch',12)}${children.length}${children.every(c=>['spawn','agent'].includes(c.n.relation))?'<span>个子代理</span>':''}</span>`:''}
            <span class="spacer"></span>${live?'<i class="live-dot" title="有任务运行中"></i>':['failed','interrupted'].includes(n.status)?status(n.status):''}${esc(meta)}
          </span>
        </button>
      </div>
      ${expanded?`<ul>${children.map(c=>row(c)).join('')}</ul>`:''}</li>`
  }
  let html='',day=''
  const cli=[]
  for(const item of roots){
    if(unlinked(item.n)&&!item.live&&!searching){cli.push(item);continue}
    const next=dayTitle(item.time)
    if(day!==next){day=next;html+=`<h4>${day}</h4>`}
    html+=`<ul class="session-tree">${row(item)}</ul>`
  }
  if(cli.length){
    const open=opened.has(cliGroup)
    html+=`<button class="cli-group" data-branch="cli" aria-expanded="${open}">${icon(open?'down':'arrow',14)}未关联的命令行任务 · ${cli.length}</button>`
    if(open)html+=`<ul class="session-tree">${cli.map(c=>row(c)).join('')}</ul>`
  }
  return html||'<p class="empty">没有匹配的会话</p>'
}
