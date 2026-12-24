import * as ai from 'ai';
import {createOpenAI} from '@ai-sdk/openai';
import {normalize} from '../bridge/tests/adapter-trace.mjs';
import {diagnostic,withRetryClock} from './retry.mjs';

const file=({base64,mediaType,providerMetadata})=>({base64,mediaType,providerMetadata});

function response(input,count) {
  const data=Array.from({length:count},(_,i)=>({b64_json:i%2?'AAE=':'/9g=',
    revised_prompt:i===0?'updated':i===1?'':null,unused:'extra'}));
  if(!input.rich) return {data};
  return {data,created:123,quality:'high',background:'opaque',size:'1024x1024',
    output_format:input.format,
    usage:{input_tokens:17,output_tokens:8,total_tokens:25,input_tokens_details:{image_tokens:10,text_tokens:7}},
    svg_usage:input.format==='svg'?{model:'author',input_tokens:3,output_tokens:6,
      reasoning_tokens:2,total_tokens:9}:null};
}

async function reference(input) {
  return withRetryClock(0,async timers=>{
    const trace=['native-image'];
    input.replies=[];
    const waits=()=>{ for(const delay of timers.splice(0)) trace.push(['wait',delay]); };
    const model=createOpenAI({apiKey:'synthetic',fetch:async(url,init)=>{
      waits();
      const form=init.body instanceof FormData;
      const request=form?new Request(url,init):null;
      const sent=form?{n:Number(init.body.get('n'))}:JSON.parse(init.body);
      const submitted=form?Buffer.from(await request.arrayBuffer()).toString('base64'):sent;
      const attempt=input.failures||input.empty?input.replies.length:0;
      trace.push(['post',{url,headers:Object.fromEntries(form?request.headers:new Headers(init.headers)),body:submitted}]);
      const status=attempt<input.failures?input.status??429:200;
      const body=JSON.stringify(status!==200?{error:{message:'busy',type:'try_again',code:status}}:
        response(input,attempt<input.empty?0:sent.n));
      const reply={sent,attempt,body,status,statusText:status===200?'OK':'Busy',
        headers:{'content-type':'application/json','retry-after-ms':'12','x-request-id':'sample'}};
      input.replies.push(reply);
      return new Response(body,reply);
    }}).image(input.modelId);
    try {
      const result=await ai.generateImage({...input,model});
      waits();
      trace.push(['result',{...result,images:result.images.map(file),
        calls:result.calls.map(call=>({...call,images:call.images.map(file)}))}]);
    } catch(error) {
      waits();
      trace.push(['error',{name:error.name,...diagnostic(error)}]);
    }
    return JSON.parse(JSON.stringify(trace));
  });
}

function project(trace) {
  normalize(trace);
  for(const [type,post] of trace.slice(1)) {
    if(type!=='post'||!post.url.endsWith('/images/edits')) continue;
    const match=/^multipart\/form-data; boundary=([A-Za-z0-9_-]+)$/.exec(post.headers['content-type']);
    if(!match) throw Error('Missing multipart boundary');
    const wire=Buffer.from(post.body,'base64').toString('latin1');
    post.body=wire.replaceAll('--'+match[1],'--BOUNDARY');
    post.headers['content-type']='multipart/form-data';
  }
  const [kind,data]=trace.at(-1);
  if(kind==='error' && data.name==='AI_InvalidArgumentError') delete data.cause;
  // Parallel HTTP calls can start in either order. The returned images and
  // responses still have to appear in group order.
  if(!trace.some(([type])=>type==='wait')) {
    const posts=trace.slice(1,-1).sort((a,b)=>a[1].body.n-b[1].body.n);
    return [trace[0],...posts,trace.at(-1)];
  }
  return trace;
}

export async function testNativeImages(compare) {
  const cases=[];
  for(const modelId of ['dall-e-2','dall-e-3','gpt-image-1','gpt-image-2.6-flare',
    'chatgpt-image-latest','chatgpt-image-future','gpt-image-future','other']) {
    const base={modelId,prompt:'fixture ✨',maxRetries:1};
    const rich={...base,rich:true,headers:{'X-Mode':' value ','user-agent':'client'},aspectRatio:'1:1',
      size:'1024x1024',seed:42};
    for(const n of [1,3,11]) cases.push({...base,n},{...rich,n,format:'png'});
    for(const format of ['jpeg','webp','gif','svg','unknown',null]) {
      const openai={outputCompression:42,quality:'high',style:'natural',background:'opaque',moderation:'low',
        complexity:'high',user:'demo',safetyIdentifier:'abc',extra:1};
      if(format==='svg') openai.svg={model:'author',reasoning:{effort:'max',extra:1},ignored:true};
      if(format==='gif') Object.assign(openai,{frameCount:4,frameDurationMs:40});
      if(format && format!=='unknown') openai.outputFormat=format;
      cases.push({...rich,format,providerOptions:{openai}});
    }
    for(const options of [{failures:1},{failures:2},{failures:1,status:401},{empty:1},{empty:2},
      {n:2,maxImagesPerCall:2,providerOptions:{openai:{outputFormat:'svg'}}}]) {
      cases.push({...rich,...options});
    }
  }
  const unset={size:null,seed:null,aspectRatio:null,maxRetries:1};
  for(const modelId of ['dall-e-2','dall-e-3','gpt-image-1']) {
    cases.push({modelId,prompt:'nulls',...unset},{modelId,prompt:'nulls',rich:true,...unset,size:'1024x1024'});
  }
  for(const modelId of ['dall-e-2','gpt-image-1']) {
    cases.push({modelId,prompt:{text:'nulls',images:['data:image/png;base64,AP8NCgE=']},...unset});
  }
  for(const openai of [{style:'bad'},{quality:'test'},{outputCompression:-1},{frameCount:65},{frameDurationMs:19},
    {user:1},{background:'bad'},{svg:{model:''}},{svg:{reasoning:{effort:'invalid'}}},{safetyIdentifier:'🌎'.repeat(65)}]) {
    cases.push({modelId:'gpt-image-1',prompt:'options',providerOptions:{openai}});
  }
  const png='data:image/png;base64,AP8NCgE=', jpg='data:image/jpeg;base64,/9g=';
  for(const modelId of ['dall-e-2','gpt-image-1','gpt-image-2.6-flare']) {
    for(const images of [[png],[png,jpg]]) {
      const prompt={text:'add a leaf 🌿\nnear the tree',images};
      const base={modelId,prompt,maxRetries:1,rich:true,size:'1024x1024',seed:42,aspectRatio:'1:1',
        headers:{'X-Mode':' value ','user-agent':'client'}};
      const settings={outputCompression:0,quality:'high',background:'auto',moderation:'low',complexity:'low',
        inputFidelity:'high',user:'fixture',safetyIdentifier:'abc',style:'ignored',frameCount:0};
      cases.push({...base},{...base,prompt:{images}},{...base,n:2,format:'png',prompt:{...prompt,mask:png}},
        {...base,prompt:{...prompt,mask:png},providerOptions:{openai:{markup:png}}},
        {...base,failures:1},{...base,failures:2},{...base,failures:1,status:401},{...base,empty:1});
      for(const openai of [settings,{...settings,markup:png,outputFormat:'jpeg'},
        {markup:'data:;base64,AA=='},{markup:'data:image/png,abc'},{markup:false},
        {outputFormat:'svg',svg:{model:'author',reasoning:{effort:'max'}}},
        {inputFidelity:'invalid'},{outputFormat:'gif'},{outputCompression:101}]) {
        cases.push({...base,providerOptions:{openai}});
      }
    }
  }
  const old=globalThis.AI_SDK_LOG_WARNINGS, RealDate=Date;
  try {
    globalThis.AI_SDK_LOG_WARNINGS=false;
    globalThis.Date=class extends RealDate { constructor(...args){ super(...(args.length?args:[0])); } };
    const expected=new Map();
    for(const input of cases) expected.set(input,await reference(input));
    await compare('native-image',cases,input=>expected.get(input),project);
  } finally {
    globalThis.Date=RealDate;
    if(old===undefined) delete globalThis.AI_SDK_LOG_WARNINGS;
    else globalThis.AI_SDK_LOG_WARNINGS=old;
  }
}
