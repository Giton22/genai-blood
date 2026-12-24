import assert from 'node:assert/strict';
import {capture,project} from './agent-parts.mjs';
import {buffered,events,run,claude,project as projectUI} from './replay-agent.mjs';
import {ids} from './provider-http.mjs';

// Generated source IDs are compared by identity and order, not literal bytes.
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
  const hasSources=trace.some(([kind])=>kind==='sources');
  if(!hasSources){
    for(const [kind,event] of trace){
      if(kind==='part'&&event?.type==='source'&&event.id&&!ids.has(event.id))ids.set(event.id,'citation-'+ids.size);
      if(kind==='ui'&&event?.type?.startsWith('source-')&&event.sourceId&&!ids.has(event.sourceId))ids.set(event.sourceId,'citation-'+ids.size);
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

const doc=(filename,mediaType,data,{citations=true,title}={})=>{
  const part={type:'file',mediaType,data,...(filename==null?{}:{filename})};
  if(citations||title)part.providerOptions={anthropic:{
    ...(title?{title}:{}),
    ...(citations===false?{citations:{enabled:false}}:{citations:{enabled:true}}),
  }};
  return part;
};
const textDoc=(filename,text,opts)=>doc(filename,'text/plain',{type:'text',text},opts);
const pdfDoc=(filename,opts)=>doc(filename,'application/pdf',{type:'data',data:'AAE='},opts);
const promptWith=parts=>[{role:'user',content:[...parts,{type:'text',text:'Ask'}]}];

const web={type:'web_search_result_location',cited_text:'w',url:'https://example.test/w',title:null,encrypted_index:'enc',extra:'drop'};
const webTitle={type:'web_search_result_location',cited_text:'wt',url:'https://example.test/w?x=1&y=2',title:'Web Title',encrypted_index:'enc2',extra:1};
const search={type:'search_result_location',cited_text:'s',search_result_index:1,source:'https://example.test/s',title:'Search',start_block_index:2,end_block_index:3,extra:true};
const searchNull={type:'search_result_location',cited_text:'sn',search_result_index:2,source:'https://example.test/s2',title:null,start_block_index:0,end_block_index:1};
const page={type:'page_location',cited_text:'p',document_index:1,document_title:null,start_page_number:1,end_page_number:2,file_id:'f1',extra:2};
const pageTitle={type:'page_location',cited_text:'pt',document_index:0,document_title:'Page Title',start_page_number:3,end_page_number:4,file_id:null};
const pageNoFile={type:'page_location',cited_text:'pn',document_index:0,document_title:'PN',start_page_number:1,end_page_number:1};
const pageOut={type:'page_location',cited_text:'po',document_index:5,document_title:null,start_page_number:1,end_page_number:2,file_id:'missing'};
const pageNeg={type:'page_location',cited_text:'pn2',document_index:-1,document_title:null,start_page_number:1,end_page_number:2};
const char={type:'char_location',cited_text:'c',document_index:0,document_title:null,start_char_index:1,end_char_index:2,file_id:null};
const charNamed={type:'char_location',cited_text:'cn',document_index:1,document_title:'Char Title',start_char_index:3,end_char_index:4,file_id:'f2'};
const charNoFile={type:'char_location',cited_text:'cm',document_index:0,document_title:null,start_char_index:0,end_char_index:1};
const charOut={type:'char_location',cited_text:'co',document_index:9,document_title:null,start_char_index:0,end_char_index:2,file_id:'missing'};
const content={type:'content_block_location',cited_text:'b',document_index:0,document_title:'Block',start_block_index:1,end_block_index:2,file_id:'fb'};
const contentNull={type:'content_block_location',cited_text:'bn',document_index:1,document_title:null,start_block_index:0,end_block_index:1,file_id:null};
const contentOut={type:'content_block_location',cited_text:'bo',document_index:7,document_title:null,start_block_index:0,end_block_index:1,file_id:'fz'};

function reply(blocks,cites=[],options={}){
  const response=buffered('anthropic',blocks,options.reason);
  const body=JSON.parse(response.body);
  let index=0;
  for(const part of body.content){
    if(part.type!=='text')continue;
    const list=cites[index++] ?? [];
    if(list===null)part.citations=null;
    else if(list.length)part.citations=list;
  }
  if(options.prepend)body.content=[...options.prepend,...body.content];
  return {...response,body:JSON.stringify(body)};
}

function streamFrames(body,order='before',usage={}){
  const frames=[{type:'message_start',message:{id:body.id,type:'message',role:'assistant',content:[],
    model:body.model,stop_reason:null,stop_sequence:null,
    usage:{input_tokens:body.usage?.input_tokens??3,output_tokens:1,...usage}}}];
  for(const [index,part] of body.content.entries()){
    if(part.type==='text'){
      frames.push({type:'content_block_start',index,content_block:{type:'text',text:''}});
      const citations=(part.citations??[]).map(citation=>({type:'content_block_delta',index,
        delta:{type:'citations_delta',citation}}));
      const text=part.text?[{type:'content_block_delta',index,delta:{type:'text_delta',text:part.text}}]:[];
      frames.push(...(order==='before'?[...citations,...text]:[...text,...citations]));
      frames.push({type:'content_block_stop',index});
    } else if(part.type==='thinking'){
      frames.push({type:'content_block_start',index,content_block:{type:'thinking',thinking:''}});
      if(part.thinking)frames.push({type:'content_block_delta',index,delta:{type:'thinking_delta',thinking:part.thinking}});
      if(part.signature)frames.push({type:'content_block_delta',index,delta:{type:'signature_delta',signature:part.signature}});
      frames.push({type:'content_block_stop',index});
    } else if(part.type==='tool_use'){
      frames.push({type:'content_block_start',index,content_block:{type:'tool_use',id:part.id,name:part.name,input:{}}});
      frames.push({type:'content_block_delta',index,delta:{type:'input_json_delta',partial_json:JSON.stringify(part.input)}});
      frames.push({type:'content_block_stop',index});
    }
  }
  frames.push({type:'message_delta',delta:{stop_reason:body.stop_reason,stop_sequence:null},
    usage:{output_tokens:body.usage?.output_tokens??1}},{type:'message_stop'});
  return frames;
}

function streamsFor(response){
  const body=JSON.parse(response.body);
  const hasCitations=body.content.some(part=>Array.isArray(part.citations)&&part.citations.length>0);
  const orders=hasCitations?['before','after']:['before'];
  const streams=orders.map(order=>events(streamFrames(body,order)));
  return streams.filter((stream,index)=>streams.findIndex(other=>other.body===stream.body)===index);
}

function bufferedRows(){
  const documents=[textDoc('a.txt','Alpha'),pdfDoc('b.pdf')];
  const prompt=promptWith(documents);
  const rows=[];
  const add=(replyBody,extra={},secondReply)=>{
    const resolvedSecond=secondReply??buffered('anthropic',['ok']);
    rows.push({buffered:replyBody,streams:streamsFor(replyBody),secondBuffered:resolvedSecond,
      secondStream:events(streamFrames(JSON.parse(resolvedSecond.body),'before')),...extra});
  };
  add(reply(['ok'],[[web]]),{prompt});
  add(reply(['ok'],[[webTitle]]),{prompt});
  add(reply(['ok'],[[search]]),{prompt});
  add(reply(['ok'],[[searchNull]]),{prompt});
  add(reply(['ok'],[[page]]),{prompt});
  add(reply(['ok'],[[pageTitle]]),{prompt});
  add(reply(['ok'],[[pageNoFile]]),{prompt});
  add(reply(['ok'],[[pageOut]]),{prompt});
  add(reply(['ok'],[[pageNeg]]),{prompt});
  add(reply(['ok'],[[char]]),{prompt});
  add(reply(['ok'],[[charNamed]]),{prompt});
  add(reply(['ok'],[[charNoFile]]),{prompt});
  add(reply(['ok'],[[charOut]]),{prompt});
  add(reply(['ok'],[[content]]),{prompt});
  add(reply(['ok'],[[contentNull]]),{prompt});
  add(reply(['ok'],[[contentOut]]),{prompt});
  add(reply(['ok'],[[web,searchNull,page,char,content,pageOut,charOut,contentOut]]),{prompt});
  add(reply(['one','two'],[[page,web],[char,content,search]]),{prompt});
  add(reply([''],[[char]]),{prompt});
  add(reply(['','two'],[[char],[]]),{prompt});
  add(reply([''],[]),{prompt});
  add(reply(['ok'],[null]),{prompt});
  add(reply(['ok'],[[page]],{prepend:[{type:'thinking',thinking:'hmm',signature:'sig'}]}),{prompt});
  // The cited text and tool call return to the next request; documents stay available.
  add(reply(['cited',{id:'a'}],[[page,web]]),{prompt},reply(['after'],[[pageTitle,charNamed,pageOut]]));
  // Disabled documents are excluded from citationDocuments; indices shift.
  const mixed=promptWith([textDoc('off.txt','Off',{citations:false}),textDoc('on.txt','On')]);
  add(reply(['ok'],[[pageTitle,charNamed,pageOut]]),{prompt:mixed});
  const trailing=promptWith([textDoc('on.txt','On'),pdfDoc('off.pdf',{citations:false})]);
  add(reply(['ok'],[[pageTitle,page]]),{prompt:trailing});
  const disabledOnly=promptWith([textDoc('off.txt','Off',{citations:false}),pdfDoc('off.pdf',{citations:false})]);
  add(reply(['ok'],[[pageTitle,char]]),{prompt:disabledOnly});
  // Missing filename uses Untitled Document; explicit title does not replace filename.
  const untitled=promptWith([textDoc(undefined,'Untitled'),textDoc('named.txt','Named',{title:'Custom Title'})]);
  add(reply(['ok'],[[pageTitle,charNamed,pageNoFile]]),{prompt:untitled});
  // No file parts at all.
  add(reply(['ok'],[[pageTitle,char,charOut]]),{});
  return rows;
}

function interruptedRows(){
  const documents=[textDoc('a.txt','Alpha'),pdfDoc('b.pdf')];
  const prompt=promptWith(documents);
  const citations=[web,page,char,content,search,pageOut,contentOut];
  const response=reply(['ok'],[[...citations]]);
  const body=JSON.parse(response.body);
  const frames=streamFrames(body,'before');
  const start=frames.findIndex(frame=>frame.type==='content_block_start');
  const stop=frames.findIndex(frame=>frame.type==='content_block_stop');
  const citationsEnd=stop-2; // last citation_delta before text_delta
  const error={type:'error',error:{type:'overloaded_error',message:'Busy'}};
  const streams=[
    frames.slice(0,citationsEnd+1),
    frames.slice(0,stop),
    frames.slice(0,stop+1),
    frames.slice(0,citationsEnd+1).concat([error]),
    frames.slice(0,stop).concat([error]),
    frames.slice(0,stop+1).concat([error]),
  ].map(frames=>events(frames));
  return [{buffered:response,streams,prompt}];
}

async function check(compare,provider,rows,defaultSecond){
  const full=[],ui=[];
  const base={provider,id:ids[provider],inspectSources:true,inspectCitations:true};
  for(const {buffered:replyBody,streams,prompt,secondBuffered,secondStream} of rows){
    const extra=prompt?{prompt}:{};
    const secondBody=secondBuffered??buffered(provider,['ok']);
    const second=secondStream??defaultSecond;
    for(const responseBody of [true,false]){
      full.push({...base,...extra,buffered:true,include:{responseBody},first:{attempts:[replyBody]},
        second:{attempts:[secondBody]}});
    }
    for(const stream of streams)for(const retry of [false,true]){
      // A replayable stream discards an in-band failure and starts again.
      const failed=stream.body.includes('"type":"error"');
      const attempts=retry&&failed?[stream,second]:[stream];
      const item={...base,...extra,first:{attempts},second:{attempts:[second]}};
      for(const rawChunks of [false,true])full.push({...item,retry,include:{rawChunks}});
      for(const sendSources of [false,true])ui.push({...item,noReplay:!retry,sendSources});
    }
  }
  for(let i=0;i<full.length;i+=40)await compare('agent-parts',full.slice(i,i+40),capture,t=>project(normalize(t)));
  for(let i=0;i<ui.length;i+=40)await compare('replay-agent',ui.slice(i,i+40),run,t=>projectUI(normalize(t)));
}

export async function testAnthropicSources(compare){
  const ok={id:'msg',model:ids.anthropic,usage:{input_tokens:3,output_tokens:1},stop_reason:'end_turn',
    content:[{type:'text',text:'ok'}]};
  await check(compare,'anthropic',bufferedRows(),events(streamFrames(ok)));
  await check(compare,'anthropic',interruptedRows(),events(streamFrames(ok)));
}
