// Run with node --test tests/rounds.test.mjs (Node 22.7+).
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {describe,organize,pairs,pathFor,roundState} from '../frontend/rounds.js'

function sample(){
  const records=new Map()
  const nodes=new Map()
  const parent=n=>nodes.get(n.parent)
  const events=n=>records.get(n?.id)||[]
  function add(id,fields,rows){
    const n={id,kind:'gemini',started:rows[0][1],...fields}
    nodes.set(id,n)
    records.set(id,describe(n,rows.map(([kind,time,text,rest],i)=>({kind,time,text,id:String(i),...rest}))))
    return n
  }
  add('root',{},[['input',1,'我的话']])
  const g=add('g',{parent:'root',relation:'derived',anchor:'0',status:'running'},[
    ['input',2,'启动词'],['answer',9,'第一轮总结'],['input',10,'第二轮需求'],
    ['answer',12,'先行回复'],['input',14,'第三轮需求'],['progress',15,'执行中']
  ])
  const job=(id,anchor,time)=>add(id,{kind:'codex',parent:'g',relation:'delegate',anchor},[
    ['input',time,'委派'+id],['answer',time+2,'答复'+id]
  ])
  const jobs=[job('A','0',3),job('B','0',6),job('C','2',11),job('D',null,14)]
  const groups=organize(g,jobs,events,parent)
  return {events,parent,g,jobs,groups,add}
}

test('一轮两次委派共享父输入，分别查看各自的原文和后续答复',()=>{
  const {groups,events,jobs}=sample()
  const round=groups.find(r=>r.input?.text==='启动词')
  assert.deepEqual(round.jobs.map(j=>j.id),['A','B'])
  for(const job of jobs.slice(0,2)){
    const stages=pathFor(round,job,events)
    assert.deepEqual(stages.map(e=>e.text),['我的话','启动词','委派'+job.id,'答复'+job.id,'第一轮总结'])
    assert.deepEqual(pairs(stages).map(([label,a,b])=>[label,a.text,b.text]),[
      ['对照需求','我的话','委派'+job.id],['对照答复','答复'+job.id,'第一轮总结'],['对照启动词','我的话','启动词']
    ])
  }
})

test('后续输入切断上一轮，不把先于 Codex 的回复当作整合结果',()=>{
  const {g,groups,jobs,events,parent}=sample()
  const second=groups.at(-2)
  assert.equal(roundState(g,second).status,'replied')
  assert.equal(roundState(g,groups.at(-1)).status,'running')
  const direct=organize(jobs[2],[],events,parent)[0]
  for(const path of [pathFor(second,jobs[2],events),pathFor(direct,null,events)]){
    assert.deepEqual(pairs(path).map(([,a,b])=>[a.text,b.text]),[['第二轮需求','委派C']])
  }
})

test('无输入编号的委派单列，保留原文且不猜测来源',()=>{
  const {groups,events}=sample()
  const unknown=groups.find(r=>r.detached)
  const path=pathFor(unknown,unknown.jobs[0],events)
  assert.deepEqual(path.map(e=>e.text),['委派D','答复D'])
  assert.deepEqual(pairs(path),[])
})

test('专业子代理没有输入记录时仍可追溯父链，优先使用明确派发事件',()=>{
  const {events,parent,add}=sample()
  add('task',{kind:'codex',parent:'g',relation:'delegate',anchor:'0'},[
    ['input',3,'执行计划'],['handoff',4,'',{target:'agent',title:'委派子代理'}],
    ['answer',7,'主任务答复'],['input',8,'别的任务']
  ])
  const n=add('agent',{kind:'codex',parent:'task',relation:'spawn',started:5},[['answer',6,'子代理答复']])
  const path=pathFor(organize(n,[],events,parent)[0],null,events)
  assert.deepEqual(path.map(e=>e.text),['我的话','启动词','执行计划','子代理答复','主任务答复','第一轮总结'])
})
