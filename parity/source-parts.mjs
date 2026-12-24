import assert from 'node:assert/strict';
import {capture,project} from './agent-parts.mjs';
import {events,buffered,google,run,project as projectUI} from './replay-agent.mjs';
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
  for(const [kind,event] of trace.slice(1)){
    const key=kind==='part'&&event.type==='source'?'id':
      kind==='ui'&&event.type.startsWith('source-')?'sourceId':null;
    if(!key)continue;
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
async function check(compare,provider,rows,second){
  const full=[],ui=[];
  const base={provider,id:ids[provider],inspectSources:true};
  for(const {buffered:reply,streams} of rows){
    for(const responseBody of [true,false]){
      full.push({...base,buffered:true,include:{responseBody},first:{attempts:[reply]},
        second:{attempts:[buffered(provider,['ok'])]}});
    }
    for(const stream of streams)for(const retry of [false,true]){
      const item={...base,first:{attempts:[stream]},second:{attempts:[second]}};
      for(const rawChunks of [false,true])full.push({...item,retry,include:{rawChunks}});
      for(const sendSources of [false,true])ui.push({...item,noReplay:!retry,sendSources});
    }
  }
  for(let i=0;i<full.length;i+=40)await compare('agent-parts',full.slice(i,i+40),capture,t=>project(normalize(t)));
  for(let i=0;i<ui.length;i+=40)await compare('replay-agent',ui.slice(i,i+40),run,t=>projectUI(normalize(t)));
}

export async function testSources(compare){
  await check(compare,'chat',chatRows(),events([{choices:[{index:0,delta:{content:'ok',annotations:[one]},finish_reason:'stop'}]}]));
  await check(compare,'gemini',googleRows(),events(google([{text:'ok'}])));
}
