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
const item=(fields,{added=fields,between=[]}={})=>({kind:'item',fields,added,between});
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
  if(block.kind==='item') return block.fields;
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
    } else if(block.kind==='item') {
      if(block.added)output.push({type:'response.output_item.added',output_index:index,item:block.added});
      for(const [type,fields] of block.between)output.push({type:'response.'+type,output_index:index,item_id:item.id,...fields});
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

async function check(compare,provider,rows,second,extra={}){
  const full=[],ui=[];
  const base={provider,id:ids[provider],inspectSources:true,inspectContent:true,
    inspectCitations:provider==='responses',...extra};
  const okBuffered=response([text('ok')]);
  for(const {buffered:reply,streams} of rows){
    for(const responseBody of [true,false]){
      full.push({...base,buffered:true,include:{responseBody},first:{attempts:[reply]},
        second:{attempts:[okBuffered]}});
    }
    full.push({...base,buffered:true,store:false,first:{attempts:[reply]},second:{attempts:[okBuffered]}});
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
      if(!retry)full.push({...item,retry,store:false});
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

const failure={type:'error',sequence_number:1,code:'server_error',message:'failed',param:null};
const custom=(fields={},deltas=['raw ','"text"\n'])=>{
  const all={type:'custom_tool_call',id:'ct_1',call_id:'c1',name:'grammar',input:deltas.join(''),status:'completed',...fields};
  return item(all,{added:{...all,input:''},between:deltas.map(delta=>['custom_tool_call_input.delta',{delta}])});
};
const patch=(operation,{fields={},deltas=[],done}={})=>{
  const all={type:'apply_patch_call',id:'ap_1',call_id:'p1',status:'completed',operation,...fields};
  return item(all,{added:{...all,status:'in_progress',operation:operation.diff==null?operation:{...operation,diff:''}},
    between:[...deltas.map(delta=>['apply_patch_call_operation_diff.delta',{delta}]),
      ...done==null?[]:[['apply_patch_call_operation_diff.done',{diff:done}]]]});
};
const create={type:'create_file',path:'a"b.txt',diff:'+line "one"\n+é\n'};
const localShell=(action={})=>item({type:'local_shell_call',id:'ls_1',call_id:'l1',action:{type:'exec',command:['ls','-a'],...action}});
const shell=(action={},fields={})=>item({type:'shell_call',id:'sh_1',call_id:'s1',status:'completed',action:{commands:['ls'],...action},...fields});
const shellOutput=(fields={})=>item({type:'shell_call_output',id:'so_1',call_id:'s1',status:'completed',
  output:[{stdout:'a',stderr:'',outcome:{type:'exit',exit_code:0}},{stdout:'',stderr:'slow',outcome:{type:'timeout'}}],...fields});
const search=(fields={})=>item({type:'tool_search_call',id:'ts_1',execution:'server',call_id:null,status:'completed',
  arguments:{paths:['a']},...fields});
const searchOutput=(fields={})=>item({type:'tool_search_output',id:'to_1',execution:'server',call_id:null,status:'completed',
  tools:[{type:'function',name:'found',parameters:{type:'object'}}],...fields});
const program=(fields={})=>item({type:'program',id:'pg_1',call_id:'g1',code:'print("x")',fingerprint:'fp',...fields});
const programOutput=(fields={})=>item({type:'program_output',id:'po_1',call_id:'g1',result:'x',status:'completed',...fields});
const compaction=(fields={})=>item({type:'compaction',id:'cmp_1',encrypted_content:'secret',...fields});
const videoMeta=(fields={})=>item({type:'video_metadata_call',id:'vm_1',call_id:'v1',execution:'server',file_id:'file_1',...fields});
const videoMetaOutput=(fields={})=>item({type:'video_metadata_call_output',id:'vmo_1',call_id:'v1',execution:'server',
  output:{duration_seconds:1.5,has_audio:true,height:2,width:3,source_fps:24},...fields});
const videoRead=(fields={})=>item({type:'video_read_call',id:'vr_1',call_id:'r1',status:'completed',execution:'server',
  file_id:'file_1',start_seconds:0,end_seconds:2,modalities:['frames','audio'],
  frames:{fps:1,crop:{x:0,y:0,width:1,height:1},size:{width:4,height:5}},compression:0.5,...fields});
const videoReadOutput=(fields={})=>item({type:'video_read_call_output',id:'vro_1',call_id:'r1',execution:'server',status:'completed',
  output:{frames:[{timestamp_seconds:0,image_url:'data:x'},{timestamp_seconds:1}],audio:{start_seconds:0,audio_url:'data:y'}},...fields});

function itemRows(){
  const rows=[],add=(...blocks)=>rows.push(row(blocks));
  add(custom());
  add(custom({async:true}),call('a'));
  add(text('before'),custom({name:'lookup'},[]),text('after'));
  add(custom({async:false},['{"city":"Rome"}']));
  add(patch(create,{deltas:['+line "one"\n','+é\n'],done:create.diff}));
  add(patch(create,{done:create.diff}),text('after'));
  add(patch(create),call('a'));
  add(patch(create,{deltas:['+line']}));
  add(patch({type:'delete_file',path:'gone'}));
  add(patch({...create,type:'update_file'},{fields:{status:'in_progress'},done:create.diff}));
  add(localShell());
  add(localShell({timeout_ms:5,user:'me',working_directory:'/tmp',env:{A:'1'}}),call('a'));
  add(shell());
  add(shell({timeout_ms:null,max_output_length:9}),shellOutput({max_output_length:9}),text('after'));
  add(shellOutput());
  add(shell({timeout_ms:7}),call('a'));
  add(search());
  add(search(),searchOutput(),text('after'));
  add(search(),search({id:'ts_2'}),searchOutput(),searchOutput({id:'to_2',tools:[]}));
  add(search({call_id:'k1'}),searchOutput({call_id:'k1'}));
  add(search({execution:'client',call_id:'k2',arguments:{query:'q'}}));
  add(search({execution:'client',call_id:null,arguments:null}),call('a'));
  add(searchOutput());
  add(program(),programOutput(),text('after'));
  add(program(),call('a'));
  add(programOutput({status:'incomplete'}));
  add(compaction());
  add(text('before'),compaction(),text('after'));
  add(compaction(),call('a'));
  add(call('a'),compaction({id:'cmp_2'}),web());
  add(videoMeta(),videoMetaOutput(),text('after'));
  add(videoMeta({execution:'client',file_id:null,video_id:'vid'}));
  add(videoMeta(),videoMetaOutput({output:null}));
  add(videoMeta(),videoMetaOutput({output:'gone'}));
  add(videoRead(),videoReadOutput(),text('after'));
  add(videoRead({execution:null,file_id:undefined,video_id:'vid',frames:null,compression:null}));
  add(videoRead({execution:undefined,frames:{fps:2}}),videoReadOutput({output:{frames:null,audio:{start_seconds:1}}}));
  add(videoRead({modalities:[]}),videoReadOutput({output:undefined}),call('a'));
  // Cut or fail a mixed stream after every event.
  for(const blocks of [[custom(),patch(create,{deltas:['+line'],done:create.diff})],[shell(),shellOutput(),text('ok'),compaction()],
    [search(),searchOutput(),search({id:'ts_2',execution:'client',call_id:'k2'})],[program(),programOutput(),call('a')],
    [localShell(),videoMeta(),videoMetaOutput(),videoRead({execution:'client'})]]){
    const all=frames(blocks,{complete:false}),streams=[];
    for(let i=1;i<=all.length;i++)streams.push(events(all.slice(0,i)),events([...all.slice(0,i),failure]));
    rows.push({buffered:response(blocks),streams});
  }
  return rows;
}

/** The same items with declared provider tools, under OpenAI's names and under others. */
export async function testHostedItems(compare){
  const tool=(kind,args={})=>({id:'openai.'+kind,args});
  const sets=[{web_search:tool('web_search'),file_search:tool('file_search',{vectorStoreIds:['v']}),code_interpreter:tool('code_interpreter'),image_generation:tool('image_generation')},
    {finder:tool('web_search'),files:tool('file_search',{vectorStoreIds:['v']}),runner:tool('code_interpreter'),painter:tool('image_generation'),remote:tool('mcp',{serverLabel:'s',serverUrl:'https://a.com'})}];
  const second=events(frames([text('ok')]));
  for(const hosted of sets)for(const rows of [searchRows(),itemRows()])
    await check(compare,'responses',rows,second,{hosted,limit:4});
}

/** Tools that OpenAI defines and the host runs, with their results in the next request. */
export async function testClientTools(compare){
  const tool=(kind,args={})=>({id:'openai.'+kind,args}),read=(fields)=>videoRead({execution:'client',file_id:undefined,video_id:'vid',...fields});
  const meta=videoMeta({execution:'client',file_id:null,video_id:'vid'}),size={durationSeconds:2,width:3,height:4,sourceFps:5,hasAudio:true};
  const screen={type:'computer_screenshot',imageUrl:'https://a.com/x.png'},check=[{id:'c',code:'k',message:'m'}];
  // [tool, blocks, outputs]
  const kinds=[[tool('local_shell'),[localShell(),localShell({timeout_ms:5,user:'u',working_directory:'/w',env:{A:'b'}})],[{output:'x'},{output:1}]],
    [tool('shell'),[shell(),shell({timeout_ms:5,max_output_length:9})],[{output:[]},{output:[{stdout:'a',stderr:'b',outcome:{type:'exit',exitCode:1}},{stdout:'',stderr:'',outcome:{type:'timeout'}}],maxOutputLength:5},'x']],
    [tool('apply_patch'),[patch(create,{done:create.diff}),patch({type:'delete_file',path:'gone'})],[{status:'completed'},{status:'failed',output:'no'}]],
    [tool('computer'),[{kind:'computer'},{kind:'computer',fields:{pending_safety_checks:check}}],[{output:screen},{output:screen,acknowledgedSafetyChecks:check},{output:{type:'other'}}]],
    [tool('custom',{format:{type:'text'}}),[custom(),custom({async:true}),custom({},[''])],['done',{a:[1]},null]],
    [tool('tool_search',{execution:'client'}),[search({execution:'client',call_id:'k2',arguments:{query:'q'}})],[{tools:[{type:'function',name:'found',parameters:{type:'object'}}]},{tools:[]},{tools:1}]],
    [tool('video_read'),[read(),meta],[{type:'read',output:'x'},{type:'read',status:'completed',output:{frames:[{timestampSeconds:1,imageUrl:'u'}],audio:{startSeconds:0}}},{type:'metadata',output:size}],'gpt-6.3-astra']];
  const full=[],ui=[],ok=[text('ok')];
  const rejects=(id,block,output)=>output?.output===1||output?.tools===1||output?.output?.type==='other'||(id==='openai.shell'&&output==='x')||
    (id==='openai.video_read'&&(block.fields.type==='video_metadata_call')!==(output.type==='metadata'));
  for(const [declared,blocks,outputs,id=ids.responses] of kinds)for(const name of [declared.id.slice(7),'mine','grammar'])for(const store of [undefined,false]){
    const add=(first,second,answers,rejected)=>{
      const base={provider:'responses',id,inspectSources:true,inspectContent:true,inspectCitations:true,hosted:{[name]:declared},outputs:answers,limit:4,store};
      const turns=[first,...second],buffered={first:{attempts:[response(first)]},second:{attempts:second.map(b=>response(b))}};
      const streamed={first:{attempts:[events(frames(turns[0]))]},second:{attempts:second.map(b=>events(frames(b)))}};
      full.push({...base,buffered:true,include:{responseBody:false},...buffered});
      ui.push({...base,buffered:true,noReplay:true,...buffered});
      // Blood returns this error from a stream, where the SDK sends it as a part.
      if(rejected)return;
      full.push({...base,include:{rawChunks:false},...streamed});
      ui.push({...base,noReplay:true,sendSources:true,...streamed});
    };
    for(const block of blocks){
      for(const output of outputs)add([block],[ok],{[name]:output},rejects(declared.id,block,output));
      const fitting=outputs.find(output=>!rejects(declared.id,block,output));
      add([text('before'),block,call('a')],[ok],{[name]:fitting});
      add([call('a'),block],[[call('b')],ok],{[name]:fitting});
      // Without execution the run ends with the call unanswered.
      add([block],[ok],{});
      add([block,call('a')],[ok],undefined);
    }
  }
  for(let i=0;i<full.length;i+=30)await compare('agent-parts',full.slice(i,i+30),capture,t=>project(normalize(t)));
  for(let i=0;i<ui.length;i+=30)await compare('replay-agent',ui.slice(i,i+30),run,t=>projectUI(normalize(t)));
}

/** Program results can arrive in a later response than their call. */
export async function testLatePrograms(compare){
  const tool=(kind,args={})=>({id:'openai.'+kind,args});
  const sets=[{programmatic_tool_calling:tool('programmatic_tool_calling')},{coder:tool('programmatic_tool_calling'),finder:tool('web_search')},{finder:tool('web_search')}];
  const other=program({id:'pg_2',call_id:'g2'}),answer=programOutput({id:'po_2',call_id:'g2'}),ok=text('ok');
  const rows=[[[program()],[programOutput(),ok]],[[program()],[programOutput({status:'incomplete'})],[ok]],[[program(),call('a')],[programOutput(),ok]],
    [[program(),call('a')],[call('b')],[programOutput(),ok]],[[program(),other],[answer],[programOutput(),ok]],[[program(),programOutput(),other],[answer,ok]],
    [[program()],[ok],[ok],[ok],[ok]],[[program()],[web(),programOutput(),ok]],[[program()],[other],[programOutput(),answer,ok]],
    [[programOutput(),ok],[ok]],[[web()],[programOutput(),ok]],[[shell()],[shellOutput(),ok]],[[search()],[searchOutput(),ok]]];
  const full=[],ui=[];
  for(const hosted of sets)for(const [first,...later] of rows)for(const store of [undefined,false]){
    const base={provider:'responses',id:ids.responses,inspectSources:true,inspectContent:true,inspectCitations:true,hosted,limit:4,store};
    const replies={first:{attempts:[response(first)]},second:{attempts:later.map(blocks=>response(blocks))}};
    const stream={first:{attempts:[events(frames(first))]},second:{attempts:later.map(blocks=>events(frames(blocks)))}};
    full.push({...base,buffered:true,include:{responseBody:false},...replies},{...base,include:{rawChunks:false},...stream});
    ui.push({...base,buffered:true,noReplay:true,...replies},{...base,noReplay:true,sendSources:true,...stream});
  }
  for(let i=0;i<full.length;i+=30)await compare('agent-parts',full.slice(i,i+30),capture,t=>project(normalize(t)));
  for(let i=0;i<ui.length;i+=30)await compare('replay-agent',ui.slice(i,i+30),run,t=>projectUI(normalize(t)));
}

export async function testItems(compare){
  await check(compare,'responses',itemRows(),events(frames([text('ok')])));
}

/** Items between a hosted call and its output keep their place in the next request. */
export async function testItemOrder(compare){
  const lists=[[shell(),text('a'),shellOutput(),text('b'),call('a')],[search(),text('a'),searchOutput(),call('a'),text('b')],[program(),text('a'),web(),text('b'),programOutput(),text('c'),call('a')],
    [text('a'),shell(),search(),text('b'),searchOutput(),text('c'),shellOutput(),call('a')],[shell(),text('a'),call('a'),text('b'),shellOutput(),text('c')],[call('a'),program(),text('a'),programOutput(),call('b')]];
  await check(compare,'responses',lists.map(list=>({buffered:response(list),streams:[events(frames(list))]})),events(frames([text('ok')])));
}
