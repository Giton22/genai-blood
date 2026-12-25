import assert from 'node:assert/strict';
import * as ai from 'ai';
import {diagnostic,withRetryClock} from './retry.mjs';

const file=({base64,mediaType,providerMetadata})=>({base64,mediaType,providerMetadata});
const data=value=>Array.isArray(value)?Uint8Array.from(value):value;
const inline=value=>value?.type==='file'?{...value,data:Buffer.from(value.data).toString('base64')}:value;

async function reference(input) {
  return withRetryClock(0,async timers=>{
    const trace=['image'];
    let calls=0;
    const model={
      modelId:input.modelId??'image-1',provider:'mock',specificationVersion:input.version??'v4',
      maxImagesPerCall:input.limits?function({modelId}) {
        assert.equal(this,model);
        trace.push(['limit',modelId]);
        if(input.limits[modelId]==='fail') throw new ai.APICallError({message:'busy',url:'mock',requestBodyValues:{},statusCode:400});
        return input.limits[modelId];
      }:input.dynamic?async function({modelId}) {
        trace.push(['limit',modelId]); return input.limit;
      }:input.limit,
      async doGenerate(call) {
        const request={...call,files:call.files?.map(inline),mask:inline(call.mask)};
        const group=input.trace?0:calls;
        const attempt=input.trace?calls:0;
        calls++;
        if(input.trace) {
          for(const ms of timers.splice(0)) trace.push(['wait',ms]);
          trace.push(['call',request]);
        }
        const result=input.groups[group][attempt];
        if(result.error) throw new ai.APICallError({message:'busy',...result.error});
        return {...result,images:result.images.map(data),response:{request,group,attempt}};
      },
    };
    const prompt=typeof input.prompt==='string'?input.prompt:
      {...input.prompt,images:input.prompt.images.map(data),mask:data(input.prompt.mask)};
    try {
      // A wrapped model calls the limit of the model it wraps with its own ID.
      const used=input.visible===undefined?model:ai.wrapImageModel({model,middleware:{overrideModelId:()=>input.visible}});
      const result=await ai.generateImage({...input,prompt,model:used});
      trace.push(['first',result.image.base64]);
      trace.push(['result',{...result,images:result.images.map(file),
        calls:result.calls.map(call=>({...call,images:call.images.map(file)}))}]);
    } catch(error) {
      trace.push(['error',{name:error.name,...diagnostic(error)}]);
    }
    return trace;
  });
}

export async function testImages(compare) {
  const cases=[];
  const signatures=[[255,216],[137,80,78,71],[71,73,70,56,55,97],[71,73,70,56,57,97],
    [82,73,70,70,1,2,3,4,87,69,66,80],[66,77,1,2,3,4,0,0,0,0],[73,73,42,0],[77,77,0,42],
    [0,0,0,28,102,116,121,112,97,118,105,102],[0,0,0,24,102,116,121,112,104,101,105,99],
    [73,68,51,3,0,0,0,0,0,1,0,255,216],[0,1,2],[]];
  const base64=bytes=>Buffer.from(bytes).toString('base64');
  const simple={images:['AAE='],warnings:[]};
  const empty={images:[],warnings:[{type:'other',message:'empty'}],usage:{inputTokens:3}};
  const busy={error:{url:'mock',statusCode:429,requestBodyValues:{},responseHeaders:{'retry-after-ms':'17'}}};
  const denied={error:{url:'mock',statusCode:401,requestBodyValues:{}}};
  const settings={headers:{'X-Test':'  test  ','User-Agent':'app'},providerOptions:{test:{quality:'high'}},
    size:'30x40',aspectRatio:'3:4',seed:0};
  for(const image of signatures) for(const bytes of [image,base64(image)]) {
    for(const mime of [undefined,'','application/octet-stream','image/custom']) {
      cases.push({prompt:{text:'sample',images:[bytes],mask:bytes},trace:true,...settings,
        groups:[[{...simple,images:[bytes],mediaTypes:[mime]}]]});
    }
  }
  for(const prompt of ['plain','',{images:[]},{images:['https://example.test/a','data:image/jpg;base64,AAE=','data:;base64,/9g='],mask:'https://example.test/m'},
    {images:['data:application/octet-stream;base64,/9g='],mask:'data:image/png;base64,AAE='}]) {
    for(const attempts of [[simple],[empty,empty,simple],[empty,empty,empty],[{...empty,isRetryable:false}],
      [busy,simple],[busy,empty,simple],[empty,denied],[empty,busy,busy],[busy,denied]]) {
      for(const maxRetries of [0,1,2]) cases.push({prompt,trace:true,maxRetries,groups:[attempts]});
    }
  }
  for(const n of [0,1,2,3,5,7]) for(const limit of [undefined,1,2,4]) for(const maxImagesPerCall of [undefined,2,5]) {
    const size=maxImagesPerCall??limit??1;
    const groups=Array.from({length:Math.ceil(n/size)},(_,group)=>{
      const images=Array.from({length:Math.min(size,n-group*size)},(_,i)=>base64([group,i]));
      return [{images,warnings:[{type:'other',message:String(group)}],
        usage:group%2?{outputTokens:4,totalTokens:7}:{inputTokens:1,outputTokens:0},
        providerMetadata:{test:{other:'ignored',images:images.map((_,i)=>({group,i}))},
          ['__proto__']:{images:images.map((_,i)=>i?null:{id:group})},
          gateway:{images:[],cost:group%2?'0.0000200':'1000000000000000000000000.10000',
            gatewayCost:'0001.20',inferenceCost:'3',inputInferenceCost:'0.00',outputInferenceCost:'0.5',
            marketCost:'invalid',surchargeCost:'0.50',id:group}}}];
    });
    cases.push({prompt:'sample',n,limit,maxImagesPerCall,groups,dynamic:true,...settings});
    cases.push({prompt:'sample',n,limit,maxImagesPerCall,maxRetries:0,
      groups:groups.map((group,i)=>i%2?group:[empty])});
  }
  for(const extra of [{n:-1},{n:1.5},{n:3,maxImagesPerCall:1.5},{n:2,maxImagesPerCall:0},
    {n:0,maxImagesPerCall:0},{n:3,maxImagesPerCall:-1},
    {prompt:{images:['no!']}},{prompt:{images:['data:;base64,no!']}},{prompt:{images:[1]}}]) {
    cases.push({prompt:'test',groups:[[simple],[simple]],...extra});
  }
  // Only two plain decimal texts are added.
  const costs=['1','0.5','','1e3','-1','+1','1.','.5',' 1','0x1','abc',1,null,'10.00','000','0.0'];
  for(const first of costs) for(const second of costs) {
    cases.push({prompt:'sample',n:2,groups:[first,second].map(cost=>[{...simple,providerMetadata:{gateway:{images:[],cost}}}])});
  }
  // The model chooses its limit by model ID, directly and behind a wrapper.
  const limits={a:2,b:3,d:0,e:'fail'};
  for(const modelId of ['a','b','c','d','e']) for(const visible of [undefined,'a','b','c']) for(const maxImagesPerCall of [undefined,1]) {
    const size=maxImagesPerCall??limits[visible??modelId]??1;
    const groups=size>0?Array.from({length:Math.ceil(3/size)},()=>[simple]):[];
    cases.push({prompt:'sample',n:3,modelId,visible,limits,maxImagesPerCall,groups});
  }
  for(const version of ['v1','v2','v3','v4','v5','']) for(const attempts of [[simple],[empty,busy,simple]]) cases.push({prompt:'sample',version,trace:true,groups:[attempts]});
  for(const attempts of [[busy,busy,busy,simple],[empty,empty,empty,simple],[busy,busy,simple]]) cases.push({prompt:'sample',trace:true,groups:[attempts]});
  for(const failed of [0,1,2]) cases.push({prompt:'sample',n:3,groups:[0,1,2].map(i=>[i===failed?denied:simple])});
  for(const maxRetries of [-1,0.5]) cases.push({prompt:'test',groups:[[simple]],maxRetries});
  const old=globalThis.AI_SDK_LOG_WARNINGS;
  try {
    globalThis.AI_SDK_LOG_WARNINGS=false;
    await compare('image',cases,reference);
  } finally {
    if(old===undefined) delete globalThis.AI_SDK_LOG_WARNINGS;
    else globalThis.AI_SDK_LOG_WARNINGS=old;
  }
}
