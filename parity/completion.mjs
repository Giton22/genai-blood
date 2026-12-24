import * as ai from 'ai';
import * as ui from 'ai/ui';
import assert from 'node:assert/strict';

function issue(sdk,error) {
  if(!error) return null;
  if(error.name==='AI_TypeValidationError') return [error.name,error.value];
  if(error.name==='AI_UIMessageStreamError') assert(sdk.UIMessageStreamError.isInstance(error));
  return {...error,name:error.name,message:error.message};
}

async function expected(sdk,{text,headers,body,credentials,status=200,present=true,errorBody='',chunks=[],mode,failure}) {
  const events=[];
  let controller;
  const replace=()=>{controller=new AbortController();};
  const fetch=async (url,options)=>{
    assert.equal(options.signal,controller.signal);
    assert.equal(options.method,'POST');
    events.push(['fetch',{url,headers:[...new Headers(options.headers)].map(([k,v])=>k+': '+v),
      body:JSON.parse(options.body),credentials:options.credentials}]);
    if(mode==='replaced') replace();
    if(failure==='abort') throw new DOMException('stopped','AbortError');
    if(failure==='network') throw new TypeError('fetch failed');
    const stream=ReadableStream.from((async function*(){
      for(const chunk of chunks) yield Uint8Array.from(chunk);
      if(failure==='stream-abort') throw new DOMException('stopped','AbortError');
      if(failure==='stream-error') throw new Error('stream failed');
    })());
    return new Response(!present||[204,205,304].includes(status)?null:status>=300?errorBody:stream,{status});
  };
  try {
    const result=await sdk.callCompletionApi({
      api:'/completion',prompt:'Hello',credentials,headers,body,fetch,streamProtocol:text?'text':'data',
      setLoading:value=>events.push(['loading',value]),
      setError:error=>events.push(['setError',issue(sdk,error)]),
      setAbortController:value=>{controller=value;events.push(['controller',!!value]);},
      getAbortController:()=>controller,
      setCompletion:value=>{events.push(['text',value]);if(mode==='replace-mid'&&value)replace();},
      onFinish:(prompt,result)=>{
        events.push(['finish',[prompt,result]]);
        if(mode==='replace-finish')replace();
        if(mode==='throw-finish')throw new Error('finish failed');
      },
      onError:error=>{
        events.push(['error',issue(sdk,error)]);
        if(mode==='replace-error')replace();
        if(mode==='throw-error')throw new Error('handler failed');
      },
    });
    events.push(result===undefined?['failed',null]:['result',result]);
  } catch(error) {
    if(error.message!=='handler failed') throw error;
    events.push(['thrown',issue(sdk,error)]);
  }
  return ['completion',...events];
}

const bytes=s=>Array.from(Buffer.from(s));
const event=part=>'data: '+JSON.stringify(part)+'\n\n';
const delta=delta=>event({type:'text-delta',id:'t',delta});
export async function testCompletion(compareAsync) {
  const inputs=[];
  const data=event({type:'start'})+delta('Hi')+event({type:'reasoning-delta',id:'r',delta:'hidden'})+
    delta(' 🌺')+'data: [DONE]\n\n'+delta('!')+event({type:'finish'});
  const api={credentials:'include',headers:{'X-a':' yes ','USER-AGENT':' example '},body:{prompt:'changed',extra:2}};
  for(const text of [false,true]) {
    const source=bytes(text?'\ufeffHi 🌺!':data);
    for(let i=0;i<source.length;i++) inputs.push({text,chunks:[source.slice(0,i),source.slice(i)]});
    for(const mode of ['current','replaced','replace-mid','replace-finish','replace-error','throw-finish','throw-error']) {
      const base={...api,text,mode};
      for(const chunks of [[],[source],source.map(byte=>[byte]),[[240,159]]]) inputs.push({...base,chunks});
      for(const failure of ['network','abort','stream-error','stream-abort']) {
        inputs.push({...base,failure,chunks:[bytes(text?'partial':delta('partial'))]});
      }
      for(const status of [204,205,304,400,408,429,500]) for(const errorBody of ['','unavailable']) {
        inputs.push({...base,status,errorBody});
      }
      inputs.push({...base,present:false});
      if(!text) for(const bad of ['data: {\n\n',event({}),event({type:'error',errorText:'oops'})]) {
        inputs.push({...base,chunks:[bytes(delta('a')+bad+delta('unexpected'))]});
      }
    }
  }
  const cases=inputs.map(input=>({...input,runtime:globalThis.navigator.userAgent}));
  for(const sdk of [ai,ui]) await compareAsync('completion',cases,input=>expected(sdk,input));
}
