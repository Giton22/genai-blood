import {run, project} from './replay-agent.mjs';
import {compareRequests} from './provider-options.mjs';

const transforms={
  change:({model,...rest})=>({...rest,extra:{model,keys:Object.keys(rest).filter(key=>rest[key]!==undefined)}}),
  warn:(body,warnings)=>{warnings.push({type:'other',message:'changed'});return body;},
  replace:()=>({a:1}),
};
const metadata={
  own:list=>({test:{ids:list.map(body=>body.id??null),count:list.length}}),
  other:list=>({other:{n:list.length}}),
  counts:list=>({other:{},test:{rejectedPredictionTokens:9,a:1}}),
  none:()=>undefined,
};
const usages={
  double:usage=>({inputTokens:{total:usage?.prompt_tokens*2||0,noCache:1,cacheRead:2,cacheWrite:3},outputTokens:{total:7,text:4,reasoning:3},raw:{b:1}}),
  partial:usage=>({inputTokens:{total:5},outputTokens:{},...(usage&&{raw:usage})}),
  empty:()=>({inputTokens:{},outputTokens:{}}),
  negative:()=>({inputTokens:{total:1,noCache:-4,cacheRead:5},outputTokens:{total:0}}),
  none:()=>undefined,
};

const hooked=(hooks,name='test')=>({name,hooks,
  ...(hooks.transform&&{transformRequestBody:transforms[hooks.transform]}),
  ...(hooks.metadata&&{metadataExtractor:{extractMetadata:async({parsedBody})=>metadata[hooks.metadata]([parsedBody]),
    createStreamExtractor:()=>{const chunks=[];return {processChunk:chunk=>chunks.push(chunk),buildMetadata:()=>metadata[hooks.metadata](chunks)};}}}),
  ...(hooks.usage&&{convertUsage:usages[hooks.usage]})});

/** Functions of an OpenAI-compatible provider that change the request body. */
export async function testCompatibleTransforms(compare){
  const rows=[];
  for(const transform of Object.keys(transforms))for(const includeUsage of [undefined,true])for(const tools of [false,true])
    for(const providerOptions of [undefined,{test:{user:'u',other:1}},{'my-provider':{a:1}}])for(const settings of [{},{topK:1,temperature:0}])
      rows.push({provider:'compatible',id:'test',compatible:{...hooked({transform},'my-provider'),includeUsage},tools,providerOptions,settings});
  await compareRequests(compare,rows);
}

/** Metadata and token counts that an OpenAI-compatible provider reads itself. */
export async function testCompatibleHooks(compare){
  const cases=[],call={index:0,id:'a',type:'function',function:{name:'lookup',arguments:'{"city":"Rome"}'}};
  const sse=(...frames)=>({status:200,headers:{'content-type':'text/event-stream'},body:frames.map(frame=>'data: '+(typeof frame==='string'?frame:JSON.stringify(frame))+'\n\n').join('')});
  const json=(message,finish_reason,usage)=>({status:200,headers:{'content-type':'application/json'},
    body:JSON.stringify({id:'r',created:1700000000,model:'test',choices:[{index:0,message:{role:'assistant',...message},finish_reason}],...(usage&&{usage})})});
  const chunk=(delta,finish_reason=null,extra={})=>({choices:[{index:0,delta,finish_reason}],...extra});
  const counts=[undefined,{prompt_tokens:3,completion_tokens:1,total_tokens:4,completion_tokens_details:{accepted_prediction_tokens:2,rejected_prediction_tokens:1}},{prompt_tokens:3,completion_tokens:1}];
  const hooks=[...Object.keys(metadata).map(metadata=>({metadata})),...Object.keys(usages).map(usage=>({usage})),{metadata:'counts',usage:'double',transform:'change'}];
  for(const hook of hooks)for(const usage of counts)for(const name of ['test','my-provider']){
    const compatible=hooked(hook,name);
    const add=(buffered,...replies)=>cases.push({provider:'compatible',id:'test',compatible,buffered,...(!replies[1]&&{noReplay:true}),...(replies[0]&&{first:{attempts:[replies[0]]}}),...(replies[1]&&{second:{attempts:[replies[1]]}})});
    add(true,json({content:null,tool_calls:[call]},'tool_calls',usage),json({content:'ok'},'stop',usage));
    const last=usage?{usage}:{};
    add(false,sse(chunk({tool_calls:[call]},null,{id:'r'}),chunk({},'tool_calls',last)),sse(chunk({content:'ok'}),chunk({},'stop',last),'[DONE]'));
    // Bad and failed chunks, and a stream without a finish reason.
    for(const middle of ['{','{"choices":1}',{error:{message:'x'}}])add(false,sse(chunk({content:'o'},null,{id:'r'}),middle,chunk({},'stop',last)));
    add(false,sse(chunk({content:'o'},null,{id:'r',...last})));
  }
  await compare('replay-agent',cases,run,project);
}
