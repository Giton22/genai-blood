import * as ai from 'ai';
import assert from 'node:assert/strict';
import {setImmediate as tick} from 'node:timers/promises';
import {transforms} from './model-stream.mjs';

async function run(input) {
  const sources=[];
  let interrupt, startLeft;
  // Ensure the first reads on the other stream cannot race the scheduled failure.
  const gate=new Promise(resolve=>{ startLeft=resolve; });
  if(!input.schedule?.includes('!')) startLeft();
  const wrapped=ai.wrapLanguageModel({
    middleware:input.transforms.map(name=>transforms[name]()),
    model:{
      specificationVersion:input.version,provider:'raw',modelId:'actual',
      async doStream(body) {
        const key=body.providerOptions.test.id;
        const source=input[key];
        let index=0,stopped=false;
        const stream=new ReadableStream({
          start(c) {
            if(key==='a') interrupt=()=>{ startLeft(); stopped=true; c.error(source.failure); };
          },
          async pull(c) {
            if(key==='a') await gate;
            await tick();
            if(stopped) return;
            if(index<source.chunks.length) c.enqueue(source.chunks[index++]);
            else if('failure' in source) c.error(source.failure);
            else c.close();
          },
          cancel(reason) {
            stopped=true;
            if(reason!==undefined) assert.ok(reason==='stop-'+key || reason==='file rejected');
            if(source.rejectCancel) throw 'cannot cancel '+key;
          },
        },{highWaterMark:0});
        sources.push(stream);
        return {request:{body},response:{id:key},stream};
      },
    },
  });
  async function open(key) {
    const {stream,...info}=await wrapped.doStream(input[key].params);
    const reader=stream.getReader();
    return {info,reader,stream,async act(cancel) {
      try {
        if(key==='a') startLeft();
        if(cancel) { await reader.cancel('stop-'+key); return 'cancel'; }
        const {value,done}=await reader.read();
        return done?'done':value;
      } catch(error) { return {error}; }
    }};
  }
  const [a,b]=await Promise.all([open('a'),open('b')]);
  const readers={a,b};
  let out;
  if(input.schedule) {
    out=[a.info,b.info];
    for(const action of input.schedule) {
      if(action==='!') {
        interrupt();
        await tick();
        continue;
      }
      const key=action.toLowerCase();
      out.push(await readers[key].act(action!==key));
    }
  } else {
    out=await Promise.all(['a','b'].map(async key=>{
      const row=[readers[key].info];
      for(let i=0;i<24;i++) row.push(await readers[key].act(i===input[key].cancelAt));
      return row;
    }));
  }
  for(const {reader,stream} of [a,b]) {
    try { await reader.cancel(); } catch {}
    reader.releaseLock();
    assert.equal(stream.locked,false);
  }
  for(let n=0;n<20 && sources.some(source=>source.locked);n++) await tick();
  assert.ok(sources.every(source=>!source.locked));
  return out;
}

function source(id,version) {
  const finish=version==='v2'?{finishReason:'unknown',usage:{inputTokens:9,totalTokens:11}}:
    {finishReason:{unified:'stop'},usage:{inputTokens:{total:9},outputTokens:{total:2}}};
  const text=id==='a'?['<th','ink>first</think>','α']:['```json\n','{"id":"b"}','```'];
  return {
    params:{prompt:[{role:'user',content:[{type:'text',text:id}]}],providerOptions:{test:{id}}},
    chunks:[{type:'text-start',id:'same'},...text.map(delta=>({type:'text-delta',id:'same',delta})),
      {type:'text-end',id:'same'},{type:'file',data:version==='v4'?{type:'data',data:id}:id,mediaType:'image/png'},
      {type:'finish',...finish}],
  };
}

export async function testReaders(compare) {
  const cases=[];
  for(const version of ['v2','v3','v4']) for(const transforms of [
    [],['json'],['reason'],['collect'],['custom','reason'],['collect','json'],['reject'],['collect','collect'],['collect','reason'],['reason','collect'],['json','collect'],['json','reason'],
  ]) {
    const a=source('a',version), b=source('b',version);
    const base={version,transforms,a,b};
    for(const schedule of ['ab'.repeat(20),'abAbaAb'+'b'.repeat(16),'BB'+ 'a'.repeat(17)+'b',
        'baabbabbAAaabbb','aabbb','']) {
      cases.push({...base,schedule:[...schedule]});
    }
    const failure={...a,chunks:a.chunks.slice(0,3),failure:{message:'stopped',id:'a'}};
    // Separate errors reported by pull from a failure while a reader is paused.
    cases.push({...base,a:failure,schedule:[...('a'.repeat(16)+'b'.repeat(16)+'ABab')]});
    for(const prefix of ['ba!','a!A','!']) {
      cases.push({...base,a:failure,schedule:[...(prefix+'ba'.repeat(16)+'ABab')]});
    }
    cases.push(base,{...base,a:failure},{...base,b:{...b,cancelAt:2}});
    if(!transforms.length && version==='v4') {
      cases.push({...base,a:{...a,rejectCancel:true},schedule:[...'abAAaba']});
    }
  }
  const previous=globalThis.AI_SDK_LOG_WARNINGS;
  try {
    globalThis.AI_SDK_LOG_WARNINGS=false;
    await compare('model-readers',cases,run);
  } finally {
    if(previous===undefined) delete globalThis.AI_SDK_LOG_WARNINGS;
    else globalThis.AI_SDK_LOG_WARNINGS=previous;
  }
}
