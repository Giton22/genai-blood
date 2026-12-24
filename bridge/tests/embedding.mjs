import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {embed,embedMany} from 'ai';
import {createOpenAI} from '@ai-sdk/openai';
import {createGoogleGenerativeAI} from '@ai-sdk/google';
import {createCohere} from '@ai-sdk/cohere';
import {createMistral} from '@ai-sdk/mistral';

const providers = {
  openai:[createOpenAI,'text-embedding-3-small',{dimensions:256,user:'demo'}],
  google:[createGoogleGenerativeAI,'gemini-embedding-001',{outputDimensionality:256,taskType:'CLUSTERING'}],
  cohere:[createCohere,'embed-v4.0',{outputDimension:256,inputType:'search_document',truncate:'START',embeddingType:'int8'}],
  mistral:[createMistral,'mistral-embed',{outputDimension:256,outputDtype:'float',metadata:{test:true}}],
};
function content(provider,values) {
  return values.map((value,i)=>{
    if (i%3===0 && value) return null;
    const label = {text:'caption '+i,unused:'ignored'};
    if (provider==='google') return [label,i%2
      ? {inlineData:{mimeType:'image/png',data:'AA==',unused:1}}
      : {fileData:{mimeType:'image/png',fileUri:'https://example.invalid/'+i}}];
    return [{type:'text',...label},{type:'image_url',image_url:{url:'data:image/png;base64,AA==',unused:1}}];
  });
}
function success(provider,body,offset,missing) {
  const count = body.input?.length ?? body.texts?.length ?? body.inputs?.length ?? body.requests?.length ?? 1;
  const rows = Array.from({length:missing?0:count},(_,i)=>[offset+i,0.25]);
  const usage = {prompt_tokens:2*count};
  if (provider==='google') return body.requests ? {embeddings:rows.map(values=>({values}))} : {embedding:{values:rows[0]}};
  if (provider==='cohere') return {embeddings:{[body.embedding_types[0]]:rows},
    meta:{billed_units:{input_tokens:count,image_tokens:body.inputs?count:0}}};
  return {data:rows.map(embedding=>({embedding})),usage};
}
function failure(provider) {
  if (provider==='cohere') return {message:'busy',ignored:1};
  if (provider==='mistral') return {object:'error',message:'busy',type:'temporary',param:null,code:'retry'};
  if (provider==='google') return {error:{message:'busy',code:429,status:'RESOURCE_EXHAUSTED'}};
  return {error:{message:'busy',type:'rate_limit',code:429}};
}

async function reference(input) {
  const {provider,modelId}=input;
  const trace=['native'];
  input.replies=[];
  let attempt=0,offset=0;
  const [factory]=providers[provider];
  const model=factory({apiKey:'synthetic',fetch:async(url,init)=>{
    const sent=JSON.parse(init.body);
    const headers=Object.fromEntries(new Headers(init.headers));
    trace.push(['post',{url,headers,body:sent}]);
    const status=attempt<(input.failures??0)?429:200;
    const body=JSON.stringify(status===429?failure(provider):success(provider,sent,offset,input.missing));
    const reply = {sent,attempt,body,status,statusText:status===429?'Busy':'OK',
      headers:{'content-type':'application/json','x-trace':String(offset),'retry-after-ms':'1'}};
    input.replies.push(reply);
    if(status===429) {
      if(attempt<input.maxRetries) trace.push(['wait',1]);
      attempt++;
    } else {offset++;attempt=0;}
    return new Response(body,reply);
  }}).embedding(modelId);
  const log = name=>event=>trace.push([name,event]);
  const events = input.observe ? {onStart:log('onStart'),onEnd:log('onEnd'),
    telemetry:{integrations:{onEmbedStart:log('onEmbedStart'),onEmbedEnd:log('onEmbedEnd'),onError:log('onError')}}} : {};
  try {
    trace.push(['result',await ('value' in input?embed:embedMany)({...input,model,...events})]);
  } catch (error) {
    const details = {name:error.name,...error,message:error.message};
    if (error.name==='AI_RetryError') {
      trace.push(['wire',error]);
      details.errors = error.errors.map(e=>({...e,message:e.message}));
      details.lastError = {...error.lastError,message:error.lastError.message};
    }
    trace.push(['error',details]);
  }
  return JSON.parse(JSON.stringify(trace));
}

// Compare the full header set. Only the language runtime token changes.
function normalize(trace) {
  const ids = new Map();
  for (const [type,entry] of trace.slice(1)) {
    if(type.startsWith('on')) for (const field of ['callId','embedCallId']) if (entry[field]) {
      const id=entry[field];
      assert.match(id,/^call-[A-Za-z0-9]{24}$/);
      if(!ids.has(id)) ids.set(id,ids.size);
      entry[field]=ids.get(id);
    }
    if(type!=='post') continue;
    if(Array.isArray(entry.headers)) entry.headers=Object.fromEntries(entry.headers.map(line=>{
      const i=line.indexOf(': ');
      return [line.slice(0,i),line.slice(i+2)];
    }));
    assert.match(entry.headers['user-agent'],/ (node\.js\/\d+|genai-blood\/0\.1\.0)$/);
    entry.headers['user-agent']=entry.headers['user-agent'].split(' ').slice(0,-1).join(' ');
  }
  return trace;
}

export async function compareEmbeddings(cwd,runner) {
  const cases=[];
  for(const [provider,[,modelId,settings]] of Object.entries(providers)) {
    const add=(values,options={},extra={})=>cases.push({provider,modelId,maxParallelCalls:1,maxRetries:1,
      headers:{'X-Mode':' request ','User-Agent':'app'},...values,...options,...extra});
    for(const input of [{value:'hello'},{values:['']},{values:['a','雪','🌎']},{values:[]}]) {
      for(const options of [{},{dimensions:512},{dimensions:512,providerOptions:{[provider]:settings}}]) {
        add(input,options);
        if (!input.values || input.values.length) add(input,options,{failures:1});
      }
    }
    const observe={observe:true,runtimeContext:{label:'request'},dimensions:128};
    add({value:'x'},observe,{failures:1,maxRetries:0});
    add({value:'x'},observe,{failures:2,maxRetries:1});
    add({value:'x'},observe);
    add({values:[]},observe);
    add({values:['x','y']},observe,{failures:1});
    add({values:['x','y']},observe,{providerOptions:{[provider]:settings}});
    add({values:['x','y']},{},{missing:true});
    const n={openai:2049,mistral:33,google:101,cohere:97}[provider];
    const values=Array.from({length:n},(_,i)=>i%5===1?'':'val-'+i);
    add({values});
    if (provider==='openai') add({values:['🌏'.repeat(75000),'z']});
    if (provider==='google'||provider==='cohere') {
      for(const batch of [[''],['text'],['a','','b'],values]) {
        const providerOptions={[provider]:{...settings,content:content(provider,batch)}};
        add({values:batch},{providerOptions});
        if (batch.length===1) add({value:batch[0]},{providerOptions});
      }
      add({values:['a','b']},{providerOptions:{[provider]:{content:[null]}}});
    }
  }
  const expected=[];
  for(const row of cases) expected.push(await reference(row));
  const result=execFileSync(runner,['native','provider-embedding'],{cwd,input:JSON.stringify(cases),
    encoding:'utf8',timeout:45000,maxBuffer:16*1024*1024});
  const actual=result.trim().split(/\r?\n/).map(line=>JSON.parse(line));
  assert.equal(actual.length,cases.length);
  for(let i=0;i<cases.length;i++) assert.deepEqual(normalize(actual[i]),normalize(expected[i]),cases[i].provider+' embedding '+i);
  console.log('Matched',cases.length,'native embedding adapter fixtures');
}
