import * as ai from 'ai';
import assert from 'node:assert/strict';
import {setImmediate as tick} from 'node:timers/promises';

function eventHook(reject) {
  return {
    specificationVersion:'v4',
    async wrapStream({model,params,doStream}) {
      const {stream,...info}=await doStream();
      let text='';
      return {...info,stream:stream.pipeThrough(new TransformStream({
        start(c) {
          if(!reject) c.enqueue({type:'raw',rawValue:'begin:'+model.modelId+':'+Object.keys(params).length});
        },
        transform(part,c) {
          if(reject && part.type==='file') throw 'file rejected';
          if(!reject && part.type==='text-delta') { text+=part.delta; return; }
          c.enqueue(part);
          if(!reject && part.type==='file') c.enqueue(part);
        },
        flush(c) { if(!reject) c.enqueue({type:'raw',rawValue:'end:'+text}); },
      }))};
    },
  };
}

export const transforms = {
  collect:()=>eventHook(false),
  reject:()=>eventHook(true),
  simulate:()=>ai.simulateStreamingMiddleware(),
  reason:()=>ai.extractReasoningMiddleware({tagName:'think'}),
  json:()=>ai.extractJsonMiddleware(),
  custom:()=>ai.extractJsonMiddleware({transform:value=>'['+value+']'}),
};
const params={prompt:[{role:'user',content:[{type:'file',data:{type:'data',data:'AAE='},mediaType:'image/png'}]}]};
const metadata={response:{id:'r',headers:{x:'test'}}};

async function run(input) {
  const events=['live'];
  let source, cancelled=false, i=0;
  const {version,op,result,chunks}=input;
  const wrapped=ai.wrapLanguageModel({
    middleware:input.transforms.map(name=>transforms[name]()),
    model:{
      specificationVersion:version,provider:'raw',modelId:'actual',
      doGenerate:async body=>({...result,request:{body}}),
      doStream:async body=>{
        const parts=chunks??result.stream;
        source=new ReadableStream({
          async pull(c) {
            await tick();
            if(cancelled) return;
            if(i<parts.length) c.enqueue(parts[i++]);
            else if('failure' in input) c.error(input.failure);
            else c.close();
          },
          cancel(reason) { cancelled=true; events.push(['cancel',reason??null]); },
        },{highWaterMark:0});
        return {...result,request:{body},stream:source};
      },
    },
  });
  if(op==='text') return wrapped.doGenerate(input.params);
  const {stream,...info}=await wrapped.doStream(input.params);
  if(op==='stream') {
    const parts=[];
    for await(const part of stream) parts.push(part);
    return {...info,stream:parts};
  }
  events.push(['start',info]);
  const reader=stream.getReader();
  let end=['closed',null], count=0;
  try {
    if(input.pre) {
      await reader.cancel();
      end=['cancelled',null];
    } else for(;;) {
      const {value,done}=await reader.read();
      if(done) break;
      events.push(['part',value]);
      if(input.throwAt===count) {
        await reader.cancel('consumer failed');
        throw 'consumer failed';
      }
      if(input.breakAfter===++count) {
        await reader.cancel();
        end=['cancelled',null];
        break;
      }
    }
  } catch(error) { end=['throw',error]; }
  finally { reader.releaseLock(); }
  for(let n=0;source?.locked && n<chunks.length+10;n++) await tick();
  if(source) assert.equal(source.locked,false);
  assert.equal(stream.locked,false);
  return [...events,end];
}

export async function testModelStreaming(compare) {
  const live=[],buffered=[];
  for(const version of ['v2','v3','v4']) {
    const file={type:'file',mediaType:'image/png',data:version==='v4'?{type:'data',data:'AAE='}:'AAE='};
    const finish=version==='v2'?{finishReason:'unknown',usage:{inputTokens:9,cachedInputTokens:1,totalTokens:11}}:
      {finishReason:{unified:'stop',raw:'complete'},usage:{inputTokens:{total:9},outputTokens:{total:2}}};
    for(const pieces of [[],['<thi','nk>why','</think>','```json\n','{"ok":','true}', '\n```'],
      ['Hello ','world',' 🌍'],['```','json\n{"x":"<think>secret</think>ok"}','```']]) {
      const chunks=[{type:'stream-start',warnings:[]},{type:'text-start',id:'a'},
        ...pieces.map(delta=>({type:'text-delta',id:'a',delta})),file,
        {type:'text-end',id:'a'},{type:'finish',...finish}];
      for(const layers of [[],['json'],['reason'],['custom'],['json','reason'],['reason','json'],['custom','reason','json'],
        ['collect'],['collect','reason'],['collect','collect'],['reason','collect','json'],['reject'],['json','reject']]) {
        const base={version,transforms:layers,params};
        for(const ending of [{},{failure:{code:409}},{breakAfter:1},{breakAfter:3},{throwAt:0},{pre:true}]) {
          live.push({...base,pipe:true,chunks,result:metadata,...ending});
        }
        if(layers.includes('reject')) {
          const result={...metadata,content:[file],...finish,warnings:[]};
          live.push({...base,transforms:[...layers,'simulate'],pipe:true,result});
          continue;
        }
        const text=pieces.join('');
        buffered.push({...base,op:'text',result:{...metadata,content:[{type:'text',text},file],
          structuredOutputText:text,...finish,warnings:[]}});
        buffered.push({...base,op:'stream',result:{...metadata,stream:chunks}});
        if(layers.length===1 && layers[0]!=='reject') {
          const result={...metadata,content:[{type:'text',text},file],...finish,warnings:[]};
          for(const transforms of [['simulate',...layers],[...layers,'simulate']]) {
            buffered.push({...base,transforms,op:'stream',result});
            for(const ending of [{},{pre:true},{breakAfter:1},{throwAt:0}]) {
              live.push({...base,transforms,pipe:true,result,...ending});
            }
          }
        }
      }
    }
  }
  const previous=globalThis.AI_SDK_LOG_WARNINGS;
  try {
    globalThis.AI_SDK_LOG_WARNINGS=false;
    await compare('model-output',buffered,run);
    await compare('model-live',live,run);
  } finally {
    if(previous===undefined) delete globalThis.AI_SDK_LOG_WARNINGS;
    else globalThis.AI_SDK_LOG_WARNINGS=previous;
  }
}
