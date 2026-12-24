import assert from 'node:assert/strict';
import {capture,project} from './agent-parts.mjs';
import {events,buffered,google,responses,run,project as projectUI} from './replay-agent.mjs';
import {ids} from './provider-http.mjs';

// A URL can be cited multiple times. Only alias generated IDs after checking
// that the event and the completed step agree on identity and order.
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
  // Parts sent before a retry stay visible but never reach the completed step.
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

const args='{"city":"Rome"}';
const call={index:0,id:'a',type:'function',function:{name:'lookup',arguments:args}};
const url='https://example.test/a?x=1&y=2';
const citation=(title,link=url)=>({type:'url_citation',url_citation:{url:link,title,start_index:0,end_index:2}});
const one=citation('Guide'),two=citation('Second','https://example.test/b');
const many=[one,two,one,citation('')];
function chatRows(){
  const rows=[];
  for(const annotations of [[],[one],many]){
    for(const tools of [false,true]){
      const tool_calls=tools?[call]:undefined,finish_reason=tools?'tool_calls':'stop';
      const last={content:'ok',annotations,tool_calls};
      const response=buffered('chat',['ok']);
      const body=JSON.parse(response.body);
      body.choices=[{index:0,message:last,finish_reason}];
      response.body=JSON.stringify(body);
      const sse=parts=>events(parts.map((delta,i)=>({choices:[{index:0,delta,
        finish_reason:i===parts.length-1?finish_reason:null}]})));
      rows.push({buffered:response,streams:[
        sse([last]),sse([{annotations},{content:'ok',tool_calls}]),
        sse([{content:'ok',tool_calls},{annotations}]),
        sse([{content:'a',annotations},{annotations},{content:'b',tool_calls}]),
      ]});
    }
  }
  return rows;
}
function googleRows(){
  const web={web:{uri:url,title:'Guide'}},doc={retrievedContext:{uri:'gs://bucket/guide.pdf',title:'PDF'}};
  const image={image:{imageUri:'https://example.test/private.png',sourceUri:url,title:'Page'}};
  const rows=[];
  for(const groundingChunks of [[web],[doc],[web,doc,image,web]]){
    for(const tools of [false,true]){
      const blocks=[{text:'ok'}];
      if(tools)blocks.push({functionCall:{id:'a',name:'lookup',args:JSON.parse(args)}});
      const grounded=frames=>{
        for(const frame of frames)frame.candidates[0].groundingMetadata={groundingChunks};
        return frames;
      };
      const body=grounded(google(blocks))[0];
      rows.push({buffered:{...buffered('gemini',['ok']),body:JSON.stringify(body)},streams:[
        events([body]),events(grounded(google([{text:'start'},...blocks],'STOP',undefined,true))),
      ]});
    }
  }
  return rows;
}
function responseRows(){
  const link={type:'url_citation',url,title:'Guide',start_index:0,end_index:2,extra:true};
  const file={type:'file_citation',file_id:'file-a',filename:'a.txt',index:2};
  const container={type:'container_file_citation',container_id:'c1',file_id:'file-b',
    filename:'b.txt',start_index:0,end_index:2};
  const path={type:'file_path',file_id:'file-c',index:1};
  const tool={id:'a',args:[args]};
  const rows=[];
  for(const annotations of [[link],[file],[container],[path],[link,container,path,file,link]]){
    for(const blocks of [['ok'],['ok',tool],[tool,'ok','two'],[''],['',tool]]){
      const selected=i=>i===2?[path]:annotations;
      const reply=buffered('responses',blocks);
      const body=JSON.parse(reply.body);
      for(const [i,item] of body.output.entries()){
        if(item.type==='message')item.content[0].annotations=selected(i);
      }
      reply.body=JSON.stringify(body);
      const streams=[false,true].map(early=>events(responses(blocks,{phase:'commentary'}).flatMap(frame=>{
        if(frame.type!=='response.output_text.delta')return [frame];
        const added=selected(frame.output_index).map(annotation=>({type:'response.output_text.annotation.added',annotation}));
        return early?[...added,frame]:[frame,...added];
      })));
      rows.push({buffered:reply,streams});
    }
  }
  return rows;
}
// A stream can fail or end while URL and file citations are still held.
function interruptedRows(){
  const link={type:'url_citation',url,title:'Guide',start_index:0,end_index:2};
  const file={type:'file_citation',file_id:'file-a',filename:'a.txt',index:2};
  const path={type:'file_path',file_id:'file-c',index:1};
  const frames=responses(['ok']);
  const added=[link,path,file].map(annotation=>({type:'response.output_text.annotation.added',annotation}));
  const text=frames.findIndex(frame=>frame.type==='response.output_text.delta');
  const done=frames.findIndex(frame=>frame.type==='response.output_item.done');
  const issue={type:'error',sequence_number:1,code:'server_error',message:'failed',param:null};
  const open=[...frames.slice(0,text+1),...added];
  const closed=[...open,...frames.slice(text+1,done+1)];
  const end=frames.slice(done+1);
  return [{buffered:buffered('responses',['ok']),streams:[
    open,closed,[...open,issue],[...closed,issue],[...closed,issue,...end],
    [...closed,issue,...responses(['','two']).slice(3)],
  ].map(events)}];
}
async function check(compare,provider,rows,second){
  const full=[],ui=[];
  const base={provider,id:ids[provider],inspectSources:true,inspectCitations:provider==='responses'};
  for(const {buffered:reply,streams} of rows){
    for(const responseBody of [true,false]){
      full.push({...base,buffered:true,include:{responseBody},first:{attempts:[reply]},
        second:{attempts:[buffered(provider,['ok'])]}});
    }
    for(const stream of streams)for(const retry of [false,true]){
      // A replayable stream discards an in-band failure and starts again.
      const failed=stream.body.includes('"type":"error"');
      const attempts=retry&&failed?[stream,second]:[stream];
      const item={...base,first:{attempts},second:{attempts:[second]}};
      for(const rawChunks of [false,true])full.push({...item,retry,include:{rawChunks}});
      for(const sendSources of [false,true])ui.push({...item,noReplay:!retry,sendSources});
    }
  }
  for(let i=0;i<full.length;i+=40)await compare('agent-parts',full.slice(i,i+40),capture,t=>project(normalize(t)));
  for(let i=0;i<ui.length;i+=40)await compare('replay-agent',ui.slice(i,i+40),run,t=>projectUI(normalize(t)));
}

export async function testSources(compare){
  await check(compare,'responses',responseRows(),events(responses(['ok'])));
  await check(compare,'responses',interruptedRows(),events(responses(['ok'])));
  await check(compare,'chat',chatRows(),events([{choices:[{index:0,delta:{content:'ok',annotations:[one]},finish_reason:'stop'}]}]));
  await check(compare,'gemini',googleRows(),events(google([{text:'ok'}])));
}
