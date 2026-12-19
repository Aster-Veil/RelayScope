import {$,esc,icon,button,avatar,agent,model,clock,date,count,elapsed,api,toast,copy} from './ui.js'

const md = window.markdownit({html:false,linkify:false,breaks:true,highlight(code,lang){
  const grammar=Object.hasOwn(Prism.languages,lang) && Prism.languages[lang]
  return grammar && typeof grammar==='object' && code.length<80000 ? Prism.highlight(code,grammar,lang) : ''
}})
const safeLink=md.validateLink
md.validateLink=src=>/^file:\/\/\//i.test(src)||safeLink(src)
const math=(src,displayMode)=>katex.renderToString(src,{displayMode,throwOnError:false,trust:false,strict:false,output:'htmlAndMathml'})
md.inline.ruler.before('escape','math',(state,silent)=>{
  const tail=state.src.slice(state.pos)
  const delim=[['\\[','\\]'],['\\(','\\)'],['$$','$$'],['$','$']].find(pair=>tail.startsWith(pair[0]))
  if(!delim) return false
  const [left,right]=delim
  let end=tail.indexOf(right,left.length)
  while(end>=0 && tail[end-1]==='\\') end=tail.indexOf(right,end+1)
  if(end<=left.length || (left==='$' && (/\s/.test(tail[1]+tail[end-1])||tail.slice(1,end).includes('\n')))) return false
  if(!silent){
    const token=state.push('formula','math',0)
    token.content=tail.slice(left.length,end)
    token.block=left==='$$'||left==='\\['
  }
  state.pos+=end+right.length
  return true
})
md.renderer.rules.formula=(tokens,i)=>math(tokens[i].content,tokens[i].block)
const external=s=>/^https?:\/\//i.test(s)
function pathOf(src){
  if(src.startsWith('file:///')) return src
  try {return decodeURIComponent(src.replace(/#L\d+.*$/,''))} catch {return src}
}
const imageURL=(id,path)=>'/api/image?'+new URLSearchParams({id,path})
md.renderer.rules.image=(tokens,i,opts,env)=>{
  const src=tokens[i].attrGet('src'),alt=esc(tokens[i].content||'查看图片')
  if(external(src)) return '<a target="_blank" rel="noreferrer" href="'+esc(src)+'">'+alt+' ↗</a>'
  const url=/^data:image\/(png|jpeg|webp|gif);base64,/i.test(src)?src:imageURL(env.id,pathOf(src))
  return '<img loading="lazy" alt="'+alt+'" src="'+esc(url)+'">'
}
md.renderer.rules.link_open=(tokens,i)=>{
  const src=tokens[i].attrGet('href')||''
  if(external(src)) return '<a href="'+esc(src)+'" target="_blank" rel="noreferrer">'
  if(/^conversation:\/\/[\w-]+$/i.test(src)) return '<a href="#'+esc(src.slice(15))+'">'
  return '<a href="#" title="在访达中显示 · '+esc(pathOf(src))+'" data-file="'+esc(pathOf(src))+'">'
}

function renderBody(body,event,raw){
  const text=event.text||''
  body.className='article'+(raw?' raw':'')
  if(raw) body.textContent=text
  else {
    try {body.innerHTML=md.render(text,{id:event.node.id})}
    catch {body.textContent=text; body.classList.add('raw')}
    for(const table of body.querySelectorAll('table')){
      const box=document.createElement('div')
      box.className='table-wrap'
      table.replaceWith(box)
      box.append(table)
    }
    for(const pre of body.querySelectorAll('pre')){
      const bar=document.createElement('div')
      bar.className='codebar'
      bar.textContent=$('code',pre)?.className.replace('language-','')||'代码'
      bar.insertAdjacentHTML('beforeend',button('code-copy','copy','复制代码'))
      pre.before(bar)
    }
    for(const path of event.images||[]){
      const img=document.createElement('img')
      img.loading='lazy'
      img.alt='本地图片 · '+path.split('/').pop()
      img.src=imageURL(event.node.id,path)
      body.append(img)
    }
  }
}

function searchIn(body,query){
  body.querySelectorAll('mark.hit').forEach(mark=>mark.replaceWith(...mark.childNodes))
  body.normalize()
  if(!query) return []
  const walk=document.createTreeWalker(body,NodeFilter.SHOW_TEXT)
  const hits=[],nodes=[]
  while(walk.nextNode()){
    if(!walk.currentNode.parentElement.closest('.katex,.codebar')) nodes.push(walk.currentNode)
  }
  const pattern=new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'gi')
  for(const node of nodes){
    let cursor=0
    const fragment=document.createDocumentFragment()
    for(const match of node.data.matchAll(pattern)){
      const mark=document.createElement('mark')
      mark.className='hit'
      mark.textContent=match[0]
      fragment.append(node.data.slice(cursor,match.index),mark)
      hits.push(mark)
      cursor=match.index+match[0].length
    }
    if(cursor){fragment.append(node.data.slice(cursor));node.replaceWith(fragment)}
  }
  return hits
}

export function reader(event,{stages,side,choose,showInfo,focus,raw=false}){
  const pane=document.createElement('section')
  pane.className='pane'
  pane.dataset.side=side
  const n=event.node
  const isTool=['file','tool','error'].includes(event.kind)
  const select=stages?'<select aria-label="选择对照原文">'+stages.map((s,i)=>'<option value="'+i+'" '+(s.key===event.key?'selected':'')+'>'+esc(s.group)+' · '+esc(s.label)+' · '+clock(s.time)+' · '+count(s.text)+' 字符</option>').join('')+'</select>':''
  pane.innerHTML='<header class="readbar">'+(select||'<div class="reading">'+avatar(event.who)+'<b>'+esc(event.label)+'</b></div>')+
    '<div class="tools">'+button('find','search','文内搜索 ⌘ F')+button('outline','list','文章目录')+button('raw','source','查看 Markdown 原文')+button('copy','copy','复制完整原文')+(select?'':button('focus',focus?'restore':'focus',focus?'退出专注阅读':'专注阅读'))+'</div></header>'+
    '<div class="finder" hidden><i>'+icon('search')+'</i><input aria-label="文内查找" placeholder="查找当前原文"><small></small>'+button('prev','up','上一处')+button('next','down','下一处')+button('dismiss','close','关闭查找')+'</div>'+
    '<div class="paper scroll"><div class="page"><div class="meta"><button data-action="info" title="查看来源和会话 ID">'+icon('link',14)+esc(event.who==='user'?(event.via?'父会话输入':'用户输入'):event.origin==='delegate'?'Gemini → Codex':model({...n,model:event.model||n.model}))+'</button><span>'+date(event.time)+' '+clock(event.time)+'</span><span class="length"></span></div><div class="article"></div><button class="footnote" data-action="info"></button></div></div>'+
    '<nav class="outline scroll" hidden></nav><div class="read-progress"></div>'
  const paper=$('.paper',pane), body=$('.article',pane), finder=$('.finder',pane), input=$('input',finder), outline=$('.outline',pane)
  const control=a=>$('[data-action="'+a+'"]',pane)
  if(select) $('select',pane).onchange=e=>choose(Number(e.target.value))
  const origin='查看原文出处'+(event.turnDuration!=null?'  ·  本轮 '+elapsed({duration:event.turnDuration}):'')
  $('.footnote',pane).textContent=origin
  let hits=[],index=0,heads=[]
  function move(step){
    hits[index]?.classList.remove('current')
    index=hits.length?(index+step+hits.length)%hits.length:0
    $('small',finder).textContent=hits.length?(index+1)+' / '+hits.length:input.value?'0 处':''
    if(hits.length){
      hits[index].classList.add('current')
      hits[index].scrollIntoView({block:'center'})
    }
  }
  function search(){hits=searchIn(body,finder.hidden?'':input.value);index=0;move(0)}
  function render(){
    renderBody(body,event,raw)
    $('.length',pane).textContent=count(event.text)+' 字符'
    control('raw').classList.toggle('on',raw)
    control('raw').title=raw?'返回排版阅读':'查看 Markdown 原文'
    heads=[...body.querySelectorAll('h1,h2,h3,h4')]
    control('outline').disabled=!heads.length
    outline.innerHTML=heads.map((h,i)=>'<button data-head="'+i+'" class="'+h.localName+'">'+esc(h.textContent)+'</button>').join('')
    if(!finder.hidden) search()
  }
  if(isTool && event.kind!=='error'){
    control('copy').disabled=true
    raw=true
    body.textContent='正在读取执行详情…'
    api('tool',{id:n.id,event:event.id}).then(result=>{
      event={...event,text:result.text||event.text}
      control('copy').disabled=false
      render()
      if(event.images?.length){
        for(const path of event.images) body.insertAdjacentHTML('beforeend','<img loading="lazy" alt="本地图片" src="'+esc(imageURL(n.id,path))+'">')
      }
    }).catch(e=>{body.textContent=e.message})
  } else render()
  if(isTool) control('raw').hidden=true
  paper.onscroll=()=>$('.read-progress',pane).style.width=(100*paper.scrollTop/Math.max(1,paper.scrollHeight-paper.clientHeight))+'%'
  let timer
  input.oninput=()=>{clearTimeout(timer);timer=setTimeout(search,120)}
  input.onkeydown=e=>{
    if(e.key==='Enter'){e.preventDefault();move(e.shiftKey?-1:1)}
    if(e.key==='Escape'){e.stopPropagation();control('dismiss').click()}
  }
  pane.onclick=async e=>{
    const file=e.target.closest('[data-file]')
    const btn=e.target.closest('button')
    const action=btn?.dataset.action
    if(file){
      e.preventDefault()
      try {await api('reveal',{id:n.id,path:file.dataset.file},'POST')} catch(err){toast(err.message)}
    }
    if(e.target.tagName==='IMG'){
      const modal=$('#modal')
      modal.className='lightbox'
      modal.innerHTML=button('close','close','关闭')+'<img alt="本地图片" src="'+esc(e.target.src)+'">'
      modal.showModal()
    }
    if(btn?.hasAttribute('data-head')) heads[Number(btn.dataset.head)].scrollIntoView({block:'start'})
    outline.hidden=action==='outline'? !outline.hidden:true
    switch(action){
      case 'find':finder.hidden=false;input.focus();input.select();break
      case 'next':move(1);break
      case 'prev':move(-1);break
      case 'dismiss':finder.hidden=true;search();break
      case 'info':showInfo(event);break
      case 'copy':copy(event.text);break
      case 'code-copy':copy(btn.parentElement.nextElementSibling.textContent);break
      case 'raw':{
        const ratio=paper.scrollTop/Math.max(1,paper.scrollHeight-paper.clientHeight)
        raw=!raw;render()
        paper.scrollTop=ratio*(paper.scrollHeight-paper.clientHeight)
        break
      }
    }
  }
  return pane
}
