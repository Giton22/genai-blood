import assert from 'node:assert/strict';
import {capture,project} from './agent-parts.mjs';
import {buffered,run,project as projectUI} from './replay-agent.mjs';
import {ids} from './provider-http.mjs';

const usage={input_tokens:3,output_tokens:2,total_tokens:5};
const textItem=(text,index=0,annotations=[])=>({type:'message',role:'assistant',id:'msg_'+index,
  phase:'commentary',content:[{type:'output_text',text,annotations}]});
const response=(output,extra={})=>({status:200,headers:{'content-type':'application/json'},
  body:JSON.stringify({id:'resp',created_at:1700000000,model:ids.responses,object:'response',
    status:'completed',output,usage,...extra})});
const web=(fields={})=>({type:'web_search_call',id:'ws_1',status:'completed',
  action:{type:'search',query:'blood',sources:[
    {type:'url',url:'https://example.test/a'},{type:'api',name:'x'},
    {type:'url',url:'https://example.test/b'}]},
  results:[
    {type:'text_result',url:'https://example.test/a',title:'A',snippet:'snip'},
    {type:'image_result',image_url:'https://example.test/i.png',
      source_website_url:'https://example.test/a',thumbnail_url:'https://example.test/t.png',
      caption:'cap',image_width:10,image_height:20,thumbnail_width:2,thumbnail_height:4}],...fields});
const file=(fields={})=>({type:'file_search_call',id:'fs_1',queries:['q1','q2'],
  results:[
    {attributes:{k:'v'},file_id:'file-1',filename:'one.txt',score:0.9,text:'hello'},
    {attributes:{},file_id:'file-1',filename:'one.txt',score:0.5,text:'again'},
    {attributes:{n:2,b:true},file_id:'file-2',filename:'two.txt',score:0.4,text:'world'}],...fields});
const call={index:0,id:'a',type:'function',function:{name:'lookup',arguments:'{"city":"Rome"}'}};
const link={type:'url_citation',url:'https://example.test/cited',title:'Cited',start_index:0,end_index:2};
const fileCitation={type:'file_citation',file_id:'file-1',filename:'one.txt',index:2};
const container={type:'container_file_citation',container_id:'c1',file_id:'file-b',
  filename:'b.txt',start_index:0,end_index:2};

function searchRows(){
  const rows=[];
  const add=(reply,options={})=>rows.push({buffered:reply,streams:options.streams??[]});
  // Search items with text before and after, optional actions and results.
  add(response([textItem('before'),web(),file(),textItem('after',1)]));
  add(response([web({action:null}),file({results:null})]));
  add(response([web({action:{type:'open_page',url:'https://example.test/page'},results:null}),
    file({results:[]})]));
  add(response([web({action:{type:'find_in_page',url:'https://example.test/page',pattern:'needle'}})]));
  add(response([web({action:{type:'search',query:null,queries:['one','two'],sources:[]}})]));
  add(response([web({status:'in_progress',action:{type:'search',sources:[{type:'url',url:'https://example.test/x'}]}})]));
  add(response([web({results:[{type:'text_result'}]}),file({results:[
    {attributes:{},file_id:'dup',filename:'dup.txt',score:1,text:'one'},
    {attributes:{k:2},file_id:'dup',filename:'dup.txt',score:0.2,text:'two'}]})]));
  // Retrieval sources supersede citation-derived fallback sources.
  const cited=[link,fileCitation,container];
  add(response([textItem('cited',0,cited),web(),file()]));
  add(response([textItem('cited',0,cited),web({action:{type:'open_page',url:'https://example.test/page'}}),
    file({results:[]})]));
  add(response([textItem('cited',0,cited)]));
  // A local function call in the same response continues to a second step.
  add(response([textItem('before'),web(),file(),{type:'function_call',id:'fc_a',call_id:'a',
    name:'lookup',arguments:'{"city":"Rome"}',status:'completed'}]));
  add(response([{type:'function_call',id:'fc_a',call_id:'a',name:'lookup',
    arguments:'{"city":"Rome"}',status:'completed'},web(),textItem('after')]));
  return rows;
}

function normalize(trace){
  const ids=new Map(),announced=[];
  for(const [kind,event] of trace.slice(1)){
    if(kind!=='sources')continue;
    for(const source of event){
      assert.ok(source.id && !ids.has(source.id),'duplicate or empty source ID');
      ids.set(source.id,'citation-'+ids.size);
      source.id=ids.get(source.id);
    }
  }
  let discarded=0;
  for(const [index,[kind,event]] of trace.entries()){
    if(index===0)continue;
    const key=kind==='part'&&event.type==='source'?'id':
      kind==='ui'&&event.type.startsWith('source-')?'sourceId':null;
    if(!key)continue;
    if(!ids.has(event[key])){
      assert.ok(event[key],'empty source ID');
      event[key]='discarded-'+discarded++;
      continue;
    }
    event[key]=ids.get(event[key]);
    announced.push(event[key]);
  }
  if(announced.length)assert.deepEqual(announced,[...ids.values()]);
  return trace;
}

async function check(compare,provider,rows,second){
  const full=[];
  const base={provider,id:ids[provider],inspectSources:true,inspectContent:true,
    inspectCitations:provider==='responses'};
  for(const {buffered:reply,streams} of rows){
    for(const responseBody of [true,false]){
      full.push({...base,buffered:true,include:{responseBody},first:{attempts:[reply]},
        second:{attempts:[buffered(provider,['ok'])]}});
    }
  }
  for(let i=0;i<full.length;i+=40)await compare('agent-parts',full.slice(i,i+40),capture,t=>project(normalize(t)));
}

export async function testSearch(compare){
  await check(compare,'responses',searchRows(),buffered('responses',['ok']));
}
