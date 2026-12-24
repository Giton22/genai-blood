import assert from 'node:assert/strict';
import {capture,project} from './agent-parts.mjs';
import {buffered,events,run,project as projectUI} from './replay-agent.mjs';
import {ids} from './provider-http.mjs';

const usage={input_tokens:3,output_tokens:2,total_tokens:5};
const link={type:'url_citation',url:'https://example.test/cited',title:'Cited',start_index:0,end_index:2};
const fileCitation={type:'file_citation',file_id:'file-1',filename:'one.txt',index:2};
const container={type:'container_file_citation',container_id:'c1',file_id:'file-b',
  filename:'b.txt',start_index:0,end_index:2};
const text=(value,annotations=[])=>({kind:'text',text:value,annotations});
const web=(fields={})=>({kind:'web',fields});
const file=(fields={})=>({kind:'file',fields});
const code=(fields={},options={})=>({kind:'code',fields,...options});
const image=(fields={},options={})=>({kind:'image',fields,...options});
const computer=(fields={},options={})=>({kind:'computer',fields,...options});
const call=(id,name='lookup')=>({kind:'call',id,name});
const mcpList=(fields={})=>({kind:'mcpList',fields});
const mcpCall=(fields={})=>({kind:'mcpCall',fields});
const mcpApproval=(fields={})=>({kind:'mcpApproval',fields});
const webFields=(fields={})=>({type:'web_search_call',id:'ws_1',status:'completed',
  action:{type:'search',query:'blood',sources:[
    {type:'url',url:'https://example.test/a'},{type:'api',name:'x'},
    {type:'url',url:'https://example.test/b'}]},
  results:[
    {type:'text_result',url:'https://example.test/a',title:'A',snippet:'snip'},
    {type:'image_result',image_url:'https://example.test/i.png',
      source_website_url:'https://example.test/a',thumbnail_url:'https://example.test/t.png',
      caption:'cap',image_width:10,image_height:20,thumbnail_width:2,thumbnail_height:4}],...fields});
const fileFields=(fields={})=>({type:'file_search_call',id:'fs_1',queries:['q1','q2'],
  results:[
    {attributes:{k:'v'},file_id:'file-1',filename:'one.txt',score:0.9,text:'hello'},
    {attributes:{},file_id:'file-1',filename:'one.txt',score:0.5,text:'again'},
    {attributes:{n:2,b:true},file_id:'file-2',filename:'two.txt',score:0.4,text:'world'}],...fields});
const codeFields=(fields={})=>({type:'code_interpreter_call',id:'ci_1',code:'print(1)',container_id:'cntr',
  outputs:[{type:'logs',logs:'1'}],status:'completed',...fields});
const imageFields=(fields={})=>({type:'image_generation_call',id:'ig_1',result:'FBASE64',...fields});
const computerFields=(fields={})=>({type:'computer_call',id:'cu_1',call_id:'cc_1',status:'completed',
  action:{type:'click',button:'left',x:1,y:2},actions:null,pending_safety_checks:[],...fields});
const mcpListFields=(fields={})=>({type:'mcp_list_tools',id:'list_1',server_label:'srv',
  tools:[{name:'foo',description:'d',input_schema:{type:'object'},annotations:{a:1}}],...fields});
const mcpCallFields=(fields={})=>({type:'mcp_call',id:'mc_1',status:'completed',arguments:'{"a":1}',
  name:'foo',server_label:'srv',output:'OUT',...fields});
const mcpApprovalFields=(fields={})=>({type:'mcp_approval_request',id:'ar_1',server_label:'srv',
  name:'foo',arguments:'{"a":1}',approval_request_id:'req_1',...fields});

function outputItem(block,index) {
  if(block.kind==='text') return {type:'message',role:'assistant',id:'msg_'+index,
    phase:'commentary',content:[{type:'output_text',text:block.text,annotations:block.annotations}]};
  if(block.kind==='call') return {type:'function_call',id:'fc_'+block.id,call_id:block.id,
    name:block.name,arguments:'{"city":"Rome"}',status:'completed'};
  if(block.kind==='web') {
    const fields=block.fields??{};
    return webFields(fields.id===undefined?fields:{...fields});
  }
  if(block.kind==='code') return codeFields(block.fields??{});
  if(block.kind==='image') return imageFields(block.fields??{});
  if(block.kind==='computer') return computerFields(block.fields??{});
  if(block.kind==='mcpList') return mcpListFields(block.fields??{});
  if(block.kind==='mcpCall') return mcpCallFields(block.fields??{});
  if(block.kind==='mcpApproval') return mcpApprovalFields(block.fields??{});
  return fileFields(block.fields??{});
}
function response(blocks,extra={}) {
  const output=blocks.map((block,index)=>outputItem(block,index));
  return {status:200,headers:{'content-type':'application/json'},
    body:JSON.stringify({id:'resp',created_at:1700000000,model:ids.responses,object:'response',
      status:'completed',output,usage,...extra})};
}
function frames(blocks,{lateAnnotations=false,complete=true,error=null,omitDone=null}={}) {
  const output=[];
  for(const [index,block] of blocks.entries()) {
    const item=outputItem(block,index);
    if(block.kind==='text') {
      output.push({type:'response.output_item.added',output_index:index,
        item:{type:'message',id:item.id,phase:item.phase}});
      const annotations=block.annotations.map(annotation=>
        ({type:'response.output_text.annotation.added',annotation}));
      if(!lateAnnotations)output.push(...annotations);
      output.push({type:'response.output_text.delta',output_index:index,item_id:item.id,delta:item.content[0].text});
      if(lateAnnotations)output.push(...annotations);
      if(omitDone!==index)output.push({type:'response.output_item.done',output_index:index,item});
    } else if(block.kind==='call') {
      output.push({type:'response.output_item.added',output_index:index,
        item:{type:'function_call',id:item.id,call_id:block.id,name:block.name,arguments:''}});
      output.push({type:'response.function_call_arguments.delta',output_index:index,item_id:item.id,
        delta:item.arguments});
      if(omitDone!==index)output.push({type:'response.output_item.done',output_index:index,item});
    } else if(block.kind==='web') {
      const added={...item,status:'in_progress'};
      output.push({type:'response.output_item.added',output_index:index,item:added});
      if(omitDone!==index)output.push({type:'response.output_item.done',output_index:index,item});
    } else if(block.kind==='code') {
      const added={...item,code:null,outputs:null,status:'in_progress'};
      output.push({type:'response.output_item.added',output_index:index,item:added});
      const deltas=block.deltas??(item.code==null?[]:[item.code]);
      for(const delta of deltas)output.push({type:'response.code_interpreter_call_code.delta',
        output_index:index,item_id:item.id,delta});
      if(block.codeDone!==false&&item.code!=null)output.push({type:'response.code_interpreter_call_code.done',
        output_index:index,item_id:item.id,code:block.codeDoneValue??item.code});
      if(omitDone!==index)output.push({type:'response.output_item.done',output_index:index,item});
    } else if(block.kind==='image') {
      const partials=(block.partials??['P1']).map(b64=>({type:'response.image_generation_call.partial_image',
        output_index:index,item_id:block.partialItemId??item.id,partial_image_b64:b64}));
      if(block.partialFirst)output.push(...partials);
      output.push({type:'response.output_item.added',output_index:index,
        item:{type:'image_generation_call',id:item.id}});
      if(!block.partialFirst&&!block.partialAfter)output.push(...partials);
      if(omitDone!==index)output.push({type:'response.output_item.done',output_index:index,item});
      if(block.partialAfter)output.push(...partials);
    } else if(block.kind==='computer') {
      const added={type:'computer_call',id:item.id,status:item.status};
      if(item.call_id!==undefined)added.call_id=item.call_id;
      output.push({type:'response.output_item.added',output_index:index,item:added});
      if(omitDone!==index)output.push({type:'response.output_item.done',output_index:index,item});
    } else if(block.kind==='mcpList') {
      output.push({type:'response.output_item.added',output_index:index,item:{type:'mcp_list_tools',id:item.id}});
      if(omitDone!==index)output.push({type:'response.output_item.done',output_index:index,item});
    } else if(block.kind==='mcpCall') {
      const added={type:'mcp_call',id:item.id,status:item.status};
      if(item.approval_request_id!==undefined)added.approval_request_id=item.approval_request_id;
      output.push({type:'response.output_item.added',output_index:index,item:added});
      if(omitDone!==index)output.push({type:'response.output_item.done',output_index:index,item});
    } else if(block.kind==='mcpApproval') {
      output.push({type:'response.output_item.added',output_index:index,item:{type:'mcp_approval_request',id:item.id}});
      if(omitDone!==index)output.push({type:'response.output_item.done',output_index:index,item});
    } else {
      output.push({type:'response.output_item.added',output_index:index,item});
      if(omitDone!==index)output.push({type:'response.output_item.done',output_index:index,item});
    }
  }
  if(error)output.push(error);
  else if(complete)output.push({type:'response.completed',response:{id:'resp',status:'completed',usage}});
  return output;
}
function streamRows(blocks,options={}) {
  return [events(frames(blocks,options))];
}
function row(blocks,{extra={},streams=streamRows(blocks),streamOptions=[]}={}) {
  return {buffered:response(blocks,extra),streams:[...streams,...streamOptions.map(o=>events(frames(blocks,o)))]};
}

function searchRows(){
  const rows=[];
  const add=(blocks,options={})=>rows.push(row(blocks,options));
  add([text('before'),web(),file(),text('after')]);
  add([web({action:null}),file({results:null})]);
  add([web({action:{type:'open_page',url:'https://example.test/page'},results:null}),file({results:[]})]);
  add([web({action:{type:'find_in_page',url:'https://example.test/page',pattern:'needle'}})]);
  add([web({action:{type:'search',query:null,queries:['one','two'],sources:[]}})]);
  add([web({status:'failed',action:{type:'search',sources:[{type:'url',url:'https://example.test/x'}]}})]);
  add([web({results:[{type:'text_result'}]}),file({results:[
    {attributes:{},file_id:'dup',filename:'dup.txt',score:1,text:'one'},
    {attributes:{k:2},file_id:'dup',filename:'dup.txt',score:0.2,text:'two'}]})]);
  add([web({result:undefined}),web({id:'ws_2',action:{type:'open_page'}}),
    web({id:'ws_3',action:{type:'find_in_page',pattern:null}}),file({id:'fs_2',queries:[],results:[]})]);
  const cited=[link,fileCitation,container];
  add([text('cited',cited),web(),file()]);
  add([text('cited',cited),web({action:{type:'open_page',url:'https://example.test/page'}}),file({results:[]})]);
  add([text('cited',cited)]);
  add([text('before'),web(),file(),call('a')],{streamOptions:[{lateAnnotations:true}]});
  add([call('a'),web(),text('after')]);
  add([web({id:'ws_1'}),web({id:'ws_2',action:{type:'open_page',url:'https://example.test/p'}}),file()]);
  add([web({action:undefined,results:undefined}),file({results:undefined})]);
  add([file({id:'fs_1',results:[{attributes:{},file_id:'shared',filename:'s.txt',score:1,text:'a'}]}),
    file({id:'fs_2',results:[{attributes:{k:1},file_id:'shared',filename:'s.txt',score:0.5,text:'b'}]})]);
  add([web({action:{type:'search',query:'',queries:undefined,sources:undefined},
    results:[{type:'image_result',image_url:'https://i',source_website_url:'https://s',thumbnail_url:null,
      caption:'',image_width:0,thumbnail_height:null},{type:'text_result',url:null,title:'',snippet:null}]})]);
  add([text('cited',[link,fileCitation]),web({action:{type:'search',sources:[{type:'api',name:'x'}]}}),
    file({results:[]})]);
  add([text('before'),code(),text('after')]);
  add([code({code:null,outputs:null})]);
  add([code({outputs:[]})]);
  add([code({container_id:'c"2',code:'print("a\\\\b")\n',
    outputs:[{type:'logs',logs:''},{type:'image',url:'https://example.test/i.png'}]},
    {deltas:['print("','a\\\\b")\n']})]);
  add([code({outputs:null},{codeDone:false})]);
  add([code({code:'streamed()'},{codeDoneValue:'final()'})]);
  add([code(),call('a')]);
  add([call('a'),code(),text('after')]);
  add([code({id:'ci_2',container_id:'other'}),code()]);
  add([text('before'),image(),text('after')]);
  add([image({result:'',status:'failed'},{partials:['P1','P2']})]);
  add([image({id:'ig_2',result:'R2'},{partials:[]})]);
  add([image({id:'ig_3',result:'R3'},{partials:['A'],partialFirst:true})]);
  add([image({id:'ig_4',result:'R4'},{partials:['AFTER'],partialAfter:true})]);
  add([image({id:'ig_5',result:'R5'},{partials:['X'],partialItemId:'other'})]);
  add([image(),call('a')]);
  add([call('a'),image(),text('after')]);
  add([image({id:'ig_1'}),image({id:'ig_2',result:'two'})]);
  add([text('before'),computer(),text('after')]);
  add([computer({id:'cu_2',call_id:null,status:'completed',action:null,actions:null,pending_safety_checks:null})]);
  add([computer({id:'cu_3',call_id:undefined,status:'incomplete',action:undefined,actions:undefined,pending_safety_checks:undefined})]);
  add([computer({id:'cu_4',call_id:'cc_4',status:'in_progress',action:{
    type:'click',button:'wheel',x:1.5,y:-2,keys:['A','B']},
    actions:[
      {type:'click',button:'right',x:3,y:4,keys:[]},
      {type:'double_click',x:5,y:6,keys:null},
      {type:'drag',path:[{x:1,y:2},{x:3,y:4}],keys:['CTRL']},
      {type:'keypress',keys:['ENTER']},
      {type:'move',x:7,y:8,keys:null},
      {type:'screenshot'},
      {type:'scroll',x:9,y:10,scroll_x:11,scroll_y:12,keys:['SHIFT']},
      {type:'type',text:'hi'},
      {type:'wait'}],
    pending_safety_checks:[{id:'s1',code:null,message:null},{id:'s2',code:'c2',message:'m2'},{id:'s3'}]})]);
  add([computer({id:'cu_5',call_id:'cc_5',action:null,actions:[]})]);
  add([computer(),call('a')]);
  add([computer({id:'cu_6',call_id:null}),call('a')]);
  add([call('a'),computer({id:'cu_7',call_id:null}),text('after')]);
  add([computer({id:'cu_1'}),computer({id:'cu_2',call_id:'cc_2',action:{type:'wait'},status:'incomplete'})]);
  // Calls to unknown tools are answered with an error, even in a refused step.
  const cutoff={status:'incomplete',incomplete_details:{reason:'max_output_tokens'}};
  const stop=frames=>frames.map(frame=>frame.type==='response.completed'?
    {...frame,type:'response.incomplete',response:{...frame.response,...cutoff}}:frame);
  for(const blocks of [[call('x','missing')],[call('x','missing'),call('a')],[call('a'),call('x','missing')],
    [text('ok'),call('x','missing'),call('y','missing')],[web(),call('x','missing')],[call('a')]]){
    const failure={type:'error',sequence_number:1,code:'server_error',message:'failed',param:null};
    rows.push({buffered:response(blocks,cutoff),streams:[events(frames(blocks)),events(stop(frames(blocks))),
      events(frames(blocks,{complete:false})),events([...frames(blocks,{complete:false}),failure])]});
  }
  add([text('before'),mcpList(),text('after')]);
  add([mcpList({id:'list_2',tools:[],error:''})]);
  add([mcpList({id:'list_3',error:{type:'x',code:1,message:'m',extra:true}})]);
  add([mcpCall()]);
  add([mcpCall({id:'mc_2',output:undefined,error:'failed'})]);
  add([mcpCall({id:'mc_3',status:'failed',arguments:'bad',output:null,
    error:{type:'mcp',code:'E',message:'no',extra:true}})]);
  add([mcpCall({id:'mc_4',status:'incomplete',arguments:'',output:'',error:undefined})]);
  add([mcpCall({id:'mc_5',approval_request_id:'req_none'})]);
  add([mcpApproval()]);
  add([mcpApproval({id:'ar_2',approval_request_id:undefined,arguments:'{"b":2}'})]);
  add([mcpApproval({id:'ar_3',approval_request_id:'req_3',arguments:'bad'})]);
  add([mcpApproval(),mcpCall({id:'mc_6',approval_request_id:'req_1'})]);
  add([mcpCall(),call('a')]);
  add([mcpApproval(),call('a')]);
  add([mcpList(),call('a')]);
  add([call('a'),mcpCall({id:'mc_7'}),text('after')]);
  add([mcpCall({id:'mc_8'}),mcpCall({id:'mc_9',name:'bar',server_label:'srv2'})]);
  add([mcpApproval({id:'ar_4'}),mcpApproval({id:'ar_5',name:'bar',approval_request_id:'req_5'})]);
  // A stream that fails after a provider item must retry cleanly.
  const failed=[...frames([web()],{complete:false}),{type:'error',sequence_number:1,code:'server_error',message:'failed',param:null}];
  const ok=frames([text('ok')]);
  rows.push({buffered:response([text('ok')]),streams:[events(failed)]});
  rows.push({buffered:response([text('ok')]),streams:[events(frames([text('ok')],{complete:false}))]});
  rows.push({buffered:response([text('ok')]),streams:[events(frames([web(),text('ok')],{omitDone:1}))]});
  // Cut or fail a mixed stream after every event.
  for(const blocks of [[text('hi'),web(),file(),call('a')],[mcpList(),mcpApproval(),mcpCall(),call('a')],
    [mcpCall(),code(),text('ok'),image()],[computer(),mcpCall({id:'mc_2',approval_request_id:'req_1'})]]){
    const all=frames(blocks,{complete:false}),failure={type:'error',sequence_number:1,code:'server_error',message:'failed',param:null};
    const streams=[];
    for(let i=1;i<=all.length;i++)streams.push(events(all.slice(0,i)),events([...all.slice(0,i),failure]));
    rows.push({buffered:response(blocks),streams});
  }
  // Items that start but never finish, alone, before text and beside other items.
  const open=[[web()],[file()],[code()],[code({},{codeDone:false})],[web(),text('ok')],[file(),text('ok')],[text('ok'),web()],
    [code(),text('ok')],[text('ok'),code()],[code(),call('a')],[call('a'),code()],
    [image()],[image(),text('ok')],[image(),call('a')],
    [computer({id:'cu_9',call_id:null})],[computer()],[computer(),text('ok')],[text('ok'),computer()],
    [call('a'),computer()],[computer(),call('a')],[web(),code(),image(),computer()],
    [mcpList()],[mcpCall()],[mcpApproval()],[mcpCall(),text('ok')],[mcpApproval(),text('ok')],
    [web(),file(),call('a')],[call('a'),web()],[call('a'),file(),text('ok')],
    [call('a')],[call('a'),call('b')],[text('ok'),call('a')],[call('a'),web(),call('b')]];
  for(const blocks of open)for(const [omitDone,block] of blocks.entries()){
    const streams=[true,false].map(complete=>events(frames(blocks,{omitDone,complete})));
    const error={type:'error',sequence_number:1,code:'server_error',message:'failed',param:null};
    streams.push(events(frames(blocks,{omitDone,complete:false,error})),events(frames(blocks,{complete:false,error})),
      events(frames(blocks,{complete:false})));
    rows.push({buffered:response([text('ok')]),streams});
  }
  const codeAdded={type:'response.output_item.added',output_index:0,
    item:{type:'code_interpreter_call',id:'ci_1',code:null,container_id:'cntr',outputs:null,status:'in_progress'}};
  const codeError={type:'error',sequence_number:1,code:'server_error',message:'failed',param:null};
  rows.push({buffered:response([text('ok')]),streams:[events([codeAdded,codeError]),events([codeAdded])]});
  const computerAdded={type:'response.output_item.added',output_index:0,
    item:{type:'computer_call',id:'cu_x',call_id:'cc_x',status:'in_progress'}};
  rows.push({buffered:response([text('ok')]),streams:[events([computerAdded,codeError]),events([computerAdded])]});
  return rows;
}

function normalize(trace){
  const generatedIds=new Map();
  const rewrite=(value,key)=>{
    if(Array.isArray(value))return value.map(item=>rewrite(item));
    if(value&&typeof value==='object'){
      const out={};
      for(const [k,v] of Object.entries(value))out[k]=rewrite(v,k);
      return out;
    }
    if(key==='toolCallId'&&typeof value==='string'&&/^[A-Za-z0-9]{16}$/.test(value)){
      if(!generatedIds.has(value))generatedIds.set(value,'generated-call-'+generatedIds.size);
      return generatedIds.get(value);
    }
    return value;
  };
  trace=rewrite(trace);
  const ids=new Map(),announced=[];
  for(const [kind,event] of trace.slice(1)){
    if(kind!=='sources')continue;
    for(const source of event){
      assert.ok(source.id && !ids.has(source.id),'duplicate or empty source ID');
      ids.set(source.id,'citation-'+ids.size);
      source.id=ids.get(source.id);
    }
  }
  const retried=trace.findLastIndex(([kind])=>kind==='wait');
  let discarded=0;
  for(const [index,[kind,event]] of trace.entries()){
    if(index===0)continue;
    const key=kind==='part'&&event.type==='source'?'id':
      kind==='ui'&&event.type.startsWith('source-')?'sourceId':null;
    if(!key)continue;
    if(index<retried&&!ids.has(event[key])){
      assert.ok(event[key],'empty source ID');
      event[key]='discarded-'+discarded++;
      continue;
    }
    assert.ok(ids.has(event[key]),'source missing from the completed step');
    event[key]=ids.get(event[key]);
    announced.push(event[key]);
  }
  if(announced.length)assert.deepEqual(announced,[...ids.values()]);
  return trace;
}

async function check(compare,provider,rows,second){
  const full=[],ui=[];
  const base={provider,id:ids[provider],inspectSources:true,inspectContent:true,
    inspectCitations:provider==='responses'};
  const okBuffered=response([text('ok')]);
  for(const {buffered:reply,streams} of rows){
    for(const responseBody of [true,false]){
      full.push({...base,buffered:true,include:{responseBody},first:{attempts:[reply]},
        second:{attempts:[okBuffered]}});
    }
    ui.push({...base,buffered:true,noReplay:true,first:{attempts:[reply]},
      second:{attempts:[okBuffered]}});
    ui.push({...base,buffered:true,noReplay:true,store:false,first:{attempts:[reply]},
      second:{attempts:[okBuffered]}});
    for(const stream of streams)for(const retry of [false,true]){
      const failed=stream.body.includes('"type":"error"');
      // A failure before any output is retried even without stream retries.
      const attempts=failed?[stream,second]:[stream];
      const item={...base,first:{attempts},second:{attempts:[second]}};
      for(const rawChunks of [false,true])full.push({...item,retry,include:{rawChunks}});
      for(const sendSources of [false,true])ui.push({...item,noReplay:!retry,sendSources});
      ui.push({...item,noReplay:!retry,sendSources:false,store:false});
    }
  }
  for(let i=0;i<full.length;i+=40)await compare('agent-parts',full.slice(i,i+40),capture,t=>project(normalize(t)));
  for(let i=0;i<ui.length;i+=40)await compare('replay-agent',ui.slice(i,i+40),run,t=>projectUI(normalize(t)));
}

export async function testSearch(compare){
  await check(compare,'responses',searchRows(),events(frames([text('ok')])));
}
