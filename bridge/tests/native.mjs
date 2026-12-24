import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createOpenAI } from '@ai-sdk/openai';
import { createCohere } from '@ai-sdk/cohere';
import { createMistral } from '@ai-sdk/mistral';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { execute } from '../sdk.mjs';

import { createAnthropic } from '@ai-sdk/anthropic';
import { createGroq } from '@ai-sdk/groq';
import { createGateway } from '@ai-sdk/gateway';
import { createXai } from '@ai-sdk/xai';

const factories = {gateway:createGateway,groq:createGroq,anthropic:createAnthropic,xai:createXai,openai:createOpenAI, cohere:createCohere, mistral:createMistral,
  google:createGoogleGenerativeAI};
const values = ['one','二'];
const rows = [[1,-0.5],[0.12,3]];
const embeddings = rows.map(values=>({values}));
const data = rows.map(embedding=>({embedding}));
const pngHeader = 'iVBORw0KGgo=';
const image = {created:123,data:[{b64_json:pngHeader}],output_format:'png'};
const textInput = {messages:[{role:'user',content:'Hi'}]};
const chat = {id:'chat',object:'chat.completion',created:1700000000,model:'demo',
  choices:[{index:0,message:{role:"assistant",content:"hello"},finish_reason:"stop"}],
  usage:{prompt_tokens:2,completion_tokens:1,total_tokens:3}};
const response = {id:"resp_demo",created_at:1700000000,model:"demo",object:"response",
  status:"completed",output:[{id:"msg_demo",status:"completed",type:"message",role:"assistant",content:[
    {type:"output_text",text:"hello",annotations:[]}]}],
  usage:{input_tokens:2,output_tokens:1,total_tokens:3}};
const cohere = {id:"msg",finish_reason:"COMPLETE",message:{role:'assistant',
  content:[{type:'text',text:'hello'}]},usage:{tokens:{input_tokens:2,output_tokens:1}}};
const gateway = {content:[{type:'text',text:'hello'}],warnings:[],
  finishReason:{unified:'stop',raw:'stop'},usage:{inputTokens:{total:2},outputTokens:{total:1}}};
const anthropic = {id:'demo',type:'message',role:'assistant',model:'claude-sonnet-4-5',
  content:[{type:'text',text:'hello'}],stop_reason:'end_turn',usage:{input_tokens:2,output_tokens:1}};
const google = {candidates:[{index:0,finishReason:'STOP',content:{role:'model',
  parts:[{text:'hello'}]}}],usageMetadata:{promptTokenCount:2,candidatesTokenCount:1,totalTokenCount:3}};
const decision = {state:'Ready',questions:{ok:{type:'boolean',instructions:'Ready?'}}};
const answer = {answers:{ok:{type:'boolean',probability:1}},warnings:[]};
const video = {type:'base64',data:'AA==',mediaType:'video/mp4'};
const batch={id:'b1',provider:'gateway.batch'};
const row={type:'text',id:'r',model:'openai/demo',prompt:'Hi'};
const pending={status:'pending',requestCounts:{pending:1,completed:0,failed:1,total:2}};
const batchLines = [{id:'r',type:'text',status:'succeeded',result:gateway},
  ...['cancelled','failed','expired'].map(status=>({id:status,type:'text',status,error:{message:'failure'}}))];
function answerCases() {
  const cases=[];
  const data={type:'file',data:'AAE=',filename:'a.bin',mediaType:'application/octet-stream'};
  const png={...data,data:{type:'data',data:pngHeader},providerOptions:{demo:{tag:'x'}}};
  const text={type:'text',text:'Hi 🌸'};
  const json={type:'json',value:{list:[1,2]}};
  const states=['', {a:'Hi',n:2}, [], [text,json,text], [data], [png], [json,data,text,png],
    [{...data,data:'data:text/plain;base64,SGk=',mediaType:'text/plain'}]];
  const settings={maxOutputTokens:32,reasoning:'low'};
  const warnings=[{type:'unsupported',feature:'reasoning',details:'disabled',unknown:'drop'},
    {type:'compatibility',feature:'output'},{type:'deprecated',setting:'old',message:'old option'},{type:'other',message:'ok'}];
  const providerMetadata={gateway:{model:'demo'}};
  const list={type:'list',items:'text',instructions:'Names?'};
  const fields={names:list};
  const found={answers:{names:{type:'list',value:['Ada'],items:[{confidence:0.9,source:null,extra:1}],
    pNull:null,confidence:null,unknown:'drop'}},warnings:[...warnings,{type:'unknown',hint:'new'}],providerMetadata};
  for(const state of states) {
    for(const mode of ['decision','evaluation']) {
      cases.push([mode,{...decision,...settings,state},{...answer,providerMetadata,warnings}]);
    }
    cases.push(['extraction',{...settings,state,fields},found]);
  }
  for(const value of [{gateway:'id'},{type:'reference',reference:{gateway:'id'}}]) {
    const state=[{...data,data:value}];
    cases.push(['extraction',{fields,state},{answers:{names:{type:'list',value:['Ada'],items:[
      {source:{type:'file',part:0,extra:1},confidence:null}]}},usage:{inputTokens:null,outputTokens:4},warnings:null}]);
  }
  cases.push(['decision',{state:[text],questions:{score:{type:'score',criteria:['low','mid','high']}}},
    {answers:{score:{type:'score',score:1,probabilities:{0:.33,1:.33,2:.33},ignored:true}},
      rounding:{probabilityDecimals:2,extra:1},warnings:[]}]);
  cases.push(['extraction',{state:[text],fields:{x:{type:'text'}}},
    {answers:{x:{type:'text',value:null,guess:'Hi',source:{type:'text',part:0,start:0,end:5,extra:1},confidence:null}}}]);
  return cases;
}
const gatewayCases = [
  ...answerCases(),
  ['batch-start',{requests:[row]},{batchId:'b1',status:'pending'}],
  ['batch-start',{requests:[{...row,tools:{add:{description:'Adds',inputSchema:{type:'object',properties:{a:{type:'number'}}},strict:true}},
    toolChoice:{type:'tool',toolName:'add'}}]},{batchId:'b1',status:'pending'}],
  ['batch-start',{requests:[{...row,system:'be kind',maxOutputTokens:12,temperature:0.3},{...row,id:'q'}]},
    {...pending,batchId:'b1'}],
  ['batch-status',{batch},{...pending,createdAt:'2026-01-02T00:00:00.000Z'}],
  ['batch-status',{batch},{...pending,requestCounts:{...pending.requestCounts,total:4}}],
  ['batch-cancel',{batch},{status:'pending',providerMetadata:{x:{y:2}}}],
  ['batch-results',{batch},batchLines.map(line=>JSON.stringify(line)).join('\n')+'\n'],
  ['embed',{values},{embeddings:rows}],
  ['rerank',{documents:values,query:'q',topN:1},{ranking:[{index:1,relevanceScore:.8}]}],
  ['image',{prompt:'demo'},{images:[pngHeader],warnings:[]}],
  ['speech',{text:'demo',voice:'alloy'},{audio:'AQI=',warnings:[]}],
  ['transcribe',{data:'AQI='},{text:'hello',segments:[],warnings:[]}],
  ['decision',decision,answer],
  ['evaluation',decision,{...answer,usage:{inputTokens:2,outputTokens:4}}],
  ['extraction',{state:'Ada',fields:{name:{type:'text',instructions:'name'}},referenceDate:'2026-01-02'},
    {answers:{name:{type:'text',value:'Ada'}},warnings:[],usage:{inputTokens:3,outputTokens:4}}],
  ['video-start',{prompt:'demo',duration:4},{operation:{id:'vid'},warnings:[]}],
  ['video-start',{prompt:{image:'iVBORw0KGgo=',text:'demo'},inputReferences:['https://example.invalid/a.png',{data:'/9j/',mediaType:'image/x-demo'}]},
    {operation:{id:'vid'},warnings:[]}],
  ['video-start',{prompt:'demo',frameImages:[{image:'iVBORw0KGgo=',frameType:'first_frame'},{image:'/9j/',frameType:'last_frame'}],inputReferences:['/9j/']},
    {operation:{id:'vid'},warnings:[]}],
  ['video-status',{operation:{id:'vid'}},{status:'pending'}],
  ['video-status',{operation:{id:'vid'}},{status:'completed',videos:[video]}],
  ['video',{prompt:'demo'},{type:'result',videos:[video],warnings:[]}],
];
const job = {id:'batch_a',status:'in_progress',created_at:1700000000,
  expires_at:1700003000,request_counts:{total:5,completed:3,failed:1}};
const openaiBatch = {batch:{id:job.id,provider:'openai.batch'}};
const jobs = [job,{id:'batch_b',status:'expired',errors:{data:[{code:'expired'}]}},
  {id:'batch_c',status:'cancelled',request_counts:{total:1,completed:2,failed:0}},
  {id:'batch_d',status:'completed',output_file_id:'a',error_file_id:'b'},
  {id:'batch_e',status:'new_status'}];
const file={filename:'demo.txt',mediaType:'text/plain',data:'AAH/'};
const skill={displayTitle:'Title',files:[{path:'SKILL.md',data:'YQ=='},{path:'sample.bin',data:'AAH/'}]};
const uploaded={id:'file-id',bytes:3,filename:'name.txt'};
const skillInfo={id:'skill-id',source:'custom',name:'Test',description:'D',display_title:'Title',
  created_at:'2026-01-02T00:00:00Z',updated_at:'2026-01-03T00:00:00Z'};
const textModels = [
  ['groq','openai/gpt-oss-20b',chat], ['mistral','mistral-large',chat], ['xai','grok-4',response],
  ['openai','gpt-4.1-mini',response], ['openai','gpt-5.2',response], ['cohere','command-a',cohere],
  ['google','gemini-2.5-flash',google], ['anthropic','claude-sonnet-4-5',anthropic],
  ['gateway','openai/gpt-4.1-mini',gateway],
];
const sampled = {...textInput,system:'Be helpful',maxOutputTokens:68,temperature:0.4,
  topP:0.9,topK:5,presencePenalty:0.1,frequencyPenalty:0.2,stopSequences:['abc','终'],seed:123};
function detailedUsage(provider,reply) {
  const res=structuredClone(reply);
  if (provider==='google') res.usageMetadata={promptTokenCount:10,cachedContentTokenCount:2,candidatesTokenCount:5,thoughtsTokenCount:4,toolUsePromptTokenCount:1,totalTokenCount:20,unknown:1};
  else if (provider==='gateway') res.usage={inputTokens:{total:9,noCache:6,cacheRead:2,cacheWrite:1},outputTokens:{total:5,text:4,reasoning:1},raw:{x:1}};
  else if (provider==='cohere') res.usage={tokens:{input_tokens:10,output_tokens:5,reasoning_tokens:3},cached_tokens:2,billed_units:{input_tokens:8,output_tokens:5},unknown:1};
  else if (provider==='anthropic') res.usage={input_tokens:10,output_tokens:5,cache_read_input_tokens:2,cache_creation_input_tokens:1,output_tokens_details:{thinking_tokens:2},unknown:1};
  else if (provider==='xai'||provider==='openai') res.usage={input_tokens:10,input_tokens_details:{cached_tokens:2,...(provider==='openai'?{cache_write_tokens:1}:{})},output_tokens:5,output_tokens_details:{reasoning_tokens:2},total_tokens:15,unknown:1};
  else res.usage={prompt_tokens:10,prompt_tokens_details:{cached_tokens:2},completion_tokens:5,completion_tokens_details:{reasoning_tokens:2},total_tokens:15,unknown:1};
  return res;
}
const histories = [
  {system:'Be helpful',messages:[...textInput.messages,{role:'user',content:'second'},
    {role:'assistant',content:'sure'},{role:'user',content:'next'}]},
  {messages:[{role:'user',content:[{type:'text',text:'Hi'},{type:'text',text:' all'}]},
    {role:'assistant',content:[{type:'text',text:' yes'},{type:'text',text:' okay'}]},
    {role:'assistant',content:'more  '}]},
  {messages:[{role:'user',content:[{type:'text',text:'describe'},{type:'image',image:pngHeader,mediaType:'image/png'}]}]},
  {messages:[{role:'user',content:[{type:'image',image:'data:image/png;base64,'+pngHeader}]}]},
  {messages:[{role:'user',content:[{type:'file',data:pngHeader,mediaType:'image/png'}]},
    {role:'assistant',content:[{type:'text',text:' sure \n'},{type:'text',text:' yes   '}]}]},
];
const providerSettings = {
  google:[{thinkingConfig:{thinkingBudget:512,includeThoughts:true},
    safetySettings:[{category:'HARM_CATEGORY_HARASSMENT',threshold:'BLOCK_NONE'}],responseModalities:['TEXT'],
    cachedContent:'cachedContents/test',labels:{demo:'yes'}},
    {thinkingConfig:{thinkingLevel:'low'},audioTimestamp:true,mediaResolution:'MEDIA_RESOLUTION_HIGH',serviceTier:'priority'},
    {threshold:'BLOCK_ONLY_HIGH',cacheControl:{mode:'OFF'},continuationToken:'token'},
    {thinkingConfig:{includeThoughts:false,thinkingBudget:0},audioTimestamp:false}],
  anthropic:[{thinking:{type:'enabled',budgetTokens:1500},metadata:{userId:'example'},disableParallelToolUse:true,
    cacheControl:{type:'ephemeral'},effort:'high',speed:'fast'},
    {thinking:{type:'enabled'}},{thinking:{type:'disabled'},speed:'standard',cacheControl:{type:'ephemeral',ttl:'1h'}},
    {thinking:{type:'adaptive',display:'updates'},speed:'fast',serviceTier:'standard_only',inferenceGeo:'us',
      taskBudget:{type:'tokens',total:30000,remaining:2300},metadata:{userId:'example'}}],
  openai:[{store:false,reasoningEffort:'high',reasoningSummary:'auto',textVerbosity:'low',
    parallelToolCalls:false,metadata:{key:'value'},previousResponseId:'resp_1',user:'test',instructions:'follow',
    serviceTier:'default',promptCacheKey:'my-key',safetyIdentifier:'test',truncation:'auto',maxToolCalls:4,
    include:['reasoning.encrypted_content']},
    {store:false,reasoningEffort:'none',logprobs:4,promptCacheRetention:'24h'},
    {store:true,conversation:'conv_123',logprobs:true,serviceTier:'flex'},
    {reasoningMode:'standard',reasoningContext:'auto',reasoningSummary:'auto'}],
  xai:[{store:false,reasoningEffort:'high',parallelToolCalls:false,previousResponseId:'resp_1',user:'test'},
    {store:true,topLogprobs:4,minP:0.9,maxTurns:2,serviceTier:'priority'},
    {store:false,include:['reasoning.encrypted_content'],reasoningSummary:'auto'}],
  groq:[{reasoningFormat:'parsed',reasoningEffort:'high',parallelToolCalls:false,user:'demo',serviceTier:'auto'},
    {reasoningFormat:'hidden',reasoningEffort:'none',serviceTier:'performance'}],
  mistral:[{safePrompt:true,parallelToolCalls:false,reasoningEffort:'high'},
    {safePrompt:false,documentImageLimit:2,documentPageLimit:4}],
  cohere:[{safetyMode:'STRICT',thinking:{type:'enabled',tokenBudget:512}},
    {thinking:{type:'disabled'}},{thinking:{tokenBudget:10},citationOptions:{mode:'FAST'}}],
  gateway:[{tags:['sample'],user:'caller'}],
};
const finishReasons = {
  gateway:['stop','length','error','content-filter','tool-calls','interrupted','other'],
  google:['STOP','MAX_TOKENS','CONTINUATION','SAFETY','IMAGE_SAFETY','RECITATION','BLOCKLIST',
    'PROHIBITED_CONTENT','SPII','MALFORMED_FUNCTION_CALL','OTHER','FINISH_REASON_UNSPECIFIED','stop'],
  anthropic:['pause_turn','end_turn','stop_sequence','max_tokens','model_context_window_exceeded',
    'compaction','refusal','schema_enforcement_failed','tool_use'],
  mistral:['stop','length','model_length','error','unknown','content_filter','tool_calls'],
  cohere:['COMPLETE','STOP_SEQUENCE','MAX_TOKENS','ERROR','other','stop','TOOL_CALL'],
  groq:['stop','length','content_filter','unknown','error','completed','function_call','tool_calls'],
  openai:['max_output_tokens','content_filter','refusal'],
  xai:['max_output_tokens','content_filter','refusal'],
};
function withReason(provider,reply,reason) {
  const res=structuredClone(reply);
  if(provider==='gateway') res.finishReason={unified:reason,raw:reason};
  else if(provider==='anthropic') res.stop_reason=reason;
  else if(provider==='cohere') res.finish_reason=reason;
  else if(provider==='google') res.candidates[0].finishReason=reason;
  else if(provider==='groq'||provider==='mistral') res.choices[0].finish_reason=reason;
  else if(reason==='refusal') res.output[0].content=[{type:'refusal',refusal:'no'}];
  else {res.status='incomplete';res.incomplete_details={reason};}
  return res;
}
const fixtures = [
  ['mistral','mistral-large','text',textInput,{...chat,choices:[{...chat.choices[0],message:{
    role:'assistant',content:[{type:'text',text:'Hi'},{type:'thinking',thinking:[{type:'text',text:'hidden'}]},
    {type:'text',text:' all'}]}}]},{}],
  ...['SAFETY','OTHER','BLOCK_REASON_UNSPECIFIED'].map(blockReason=>['google','gemini-2.5-flash','text',textInput,
    {usageMetadata:google.usageMetadata,promptFeedback:{blockReason}},{}]),
  ['google','gemini-2.5-flash','text',textInput,{...google,promptFeedback:{blockReason:'SAFETY'}},{}],
  ['openai','demo','file',file,uploaded,{}],
  ['openai','demo','file',file,{id:'file-id'},{purpose:'batch',expiresAfter:7200}],
  ['anthropic','demo','file',file,{id:'file-id',size_bytes:3,mime_type:'text/markdown'},{}],
  ['xai','demo','file',file,uploaded,{teamId:'a',expiresAfter:3600}],
  ...['openai','xai'].map(provider=>[provider,'demo','file',file,{...uploaded,object:'file',purpose:'assistants',
    status:'processed',created_at:1700000000,expires_at:1700086400},{}]),
  ['anthropic','demo','file',file,{id:'file-id',type:'file',filename:'server.txt',mime_type:'text/plain',size_bytes:3,
    created_at:'2024-01-02T03:04:05Z',expires_at:'2024-01-03T04:05:06.789Z',downloadable:true},{}],
  ['openai','demo','skill',skill,{id:'s',name:'Test',created_at:123,latest_version:'2',default_version:'1'},{}],
  ['anthropic','demo','skill',skill,skillInfo,{}],
  ['anthropic','demo','skill',skill,{...skillInfo,latest_version:'2',type:'version',skill_id:'skill-id'},{}],
  ['openai','demo','batch-list',{limit:5,cursor:'x & 🌍'},{object:'list',data:jobs,has_more:true,last_id:'batch_e'},{}],
  ['openai','demo','batch-list',{},{object:'list',data:[],has_more:false},{}],
  ['openai','demo','batch-status',openaiBatch,job,{}],
  ['openai','demo','batch-cancel',openaiBatch,job,{}],
  ...gatewayCases.map(([op,input,reply])=>['gateway','openai/demo',op,input,reply,{}]),
  ...textModels.flatMap(([provider,model,reply])=>[
    [provider,model,'text',textInput,reply,{}],
    [provider,model,'text',sampled,reply,{}],
    ...finishReasons[provider].map(reason=>[provider,model,'text',textInput,withReason(provider,reply,reason),{}]),
    ...histories.map(input=>[provider,model,'text',input,reply,{}]),
    ...(providerSettings[provider]??[]).map(settings=>[provider,model,'text',sampled,reply,settings]),
    [provider,model,'text',textInput,detailedUsage(provider,reply),{}],
    ...(['mistral','anthropic','gateway'].includes(provider)?[]:[
      [provider,model,'text',textInput,{...reply,usage:undefined,usageMetadata:undefined},{}],
    ]),
    [provider,model,'text',{...textInput,temperature:0,topP:0,seed:-1,frequencyPenalty:0},reply,{}],
  ]),
  ...['claude-opus-4-7','claude-sonnet-4-6','claude-sonnet-5-6'].flatMap(model=>[
    ['anthropic',model,'text',sampled,anthropic,{thinking:{type:'adaptive',display:'summarized'},effort:'max'}],
    ['anthropic',model,'text',sampled,anthropic,{thinking:{type:'enabled',budgetTokens:1500}}],
  ]),
  ['anthropic','claude-sonnet-4-5','text',textInput,anthropic,{thinking:{type:'enabled',budgetTokens:1500}}],
  ['xai','grok-4','text',textInput,{...response,usage:{...response.usage,input_tokens_details:{cached_tokens:7}}},{}],
  ['mistral','mistral-large','text',textInput,{...chat,usage:{...chat.usage,num_cached_tokens:1}},{}],
  ['cohere','command-a','text',textInput,{...cohere,usage:{billed_units:{input_tokens:6}}},{}],
  ['openai','gpt-4.1-mini','text',{system:'Be helpful',maxOutputTokens:23,messages:[
    ...textInput.messages,{role:'assistant',content:'Hello'},{role:'user',content:'Again'}]},response,{}],
  ['openai','gpt-image-1','image',{prompt:'demo'},image,{quality:'high',outputFormat:'png'}],
  ['openai','dall-e-3','image',{prompt:'demo'},image,{}],
  ['xai','grok-imagine-image','image',{prompt:'demo'},image,{}],
  ['google','gemini-2.5-flash-image','image',{prompt:'demo'},
    {candidates:[{index:0,finishReason:'STOP',content:{role:'model',
      parts:[{inlineData:{mimeType:'image/png',data:pngHeader}}]}}]},{}],
  ['openai','text-embedding-3-small','embed',{values},{data},{dimensions:2,user:'demo'}],
  ['mistral','mistral-embed','embed',{values},{data},{}],
  ['google','gemini-embedding-001','embed',{values},{embeddings},
    {taskType:'RETRIEVAL_QUERY',outputDimensionality:2}],
  ['google','gemini-embedding-001','embed',{values:['one']},{embedding:embeddings[0]},{}],
  ['cohere','embed-v4.0','embed',{values},
    {embeddings:{float:rows},meta:{billed_units:{input_tokens:2}}},{inputType:'search_document'}],
  ['cohere','rerank-v3.5','rerank',{documents:values,query:'two',topN:1},
    {results:[{index:1,relevance_score:0.9}]},{maxTokensPerDoc:512,priority:1}],
];

async function trace(url,headers,body,method='POST') {
  const h = new Headers(headers);
  let type=h.get('content-type');
  if (body instanceof FormData || type?.startsWith('multipart/form-data')) {
    const form=body instanceof FormData ? body :
      await new Response(Buffer.from(body,'base64'),{headers:h}).formData();
    type='multipart/form-data';
    const parts=[];
    for(const [key,value] of form) {
      parts.push([key,typeof value==='string'?value:{filename:value.name,mediaType:value.type||'application/octet-stream',
        data:Buffer.from(await value.arrayBuffer()).toString('base64')}]);
    }
    body=parts;
  } else body=body?JSON.parse(body):null;
  return {url, method, auth:h.get('authorization'), google:h.get('x-goog-api-key'),
    type, beta:h.get('anthropic-beta'), anthropic:h.get('x-api-key'), version:h.get('anthropic-version'),
    gateway:Object.fromEntries([...h].filter(([key])=>key.startsWith('ai-'))),body};
}

export async function compareNative(cwd,runner) {
  // The SDK warns when a model intentionally drops an unsupported sampling field.
  const logging = globalThis.AI_SDK_LOG_WARNINGS;
  globalThis.AI_SDK_LOG_WARNINGS = false;
  try {
    await compareRequests(cwd,runner);
  } finally {
    if (logging === undefined) delete globalThis.AI_SDK_LOG_WARNINGS;
    else globalThis.AI_SDK_LOG_WARNINGS = logging;
  }
}

async function compareRequests(cwd,runner) {
  for (const [provider,model,operation,input,response,settings] of fixtures) {
    const requests = [];
    const api = factories[provider]({apiKey:'synthetic',fetch:async(url,init)=>{
      requests.push(await trace(url,init.headers,init.body,init.method));
      if(operation==='batch-results') return new Response(response,{headers:{'content-type':'application/x-ndjson'}});
      if(operation==='video') return new Response('data: '+JSON.stringify(response)+'\n\n',
        {headers:{'content-type':'text/event-stream'}});
      return Response.json(response);
    }});
    const providerOptions = {[provider]:settings};
    const expected = await execute({provider,model,operation,input,providerOptions},new Map([[provider,api]]));
    const actual = execFileSync(runner,['backend',provider,'200',typeof response==='string'?response:JSON.stringify(response),model,
      JSON.stringify(providerOptions),operation,JSON.stringify(input)],{cwd,encoding:'utf8',timeout:10000});
    const lines = actual.trim().split(/\r?\n/).map(line=>JSON.parse(line));
    const result = lines.pop();
    const recorded = await Promise.all(lines.map(({url,headers,body,method})=>trace(url,headers.map(header=>{
      const i = header.indexOf(':');
      return [header.slice(0,i),header.slice(i+1).trim()];
    }),body,method)));
    if(operation==='video-start'||operation==='video-status') {
      // The buffered transport does not retain response timestamps or headers.
      assert.equal(expected.response.modelId,model);
      delete expected.response;
    }
    if(provider==='gateway' && operation==='text') {
      // Identify the actual caller in each implementation.
      assert.equal(recorded[0].body.headers['user-agent'],'genai-blood/0.1.0');
      assert.equal(requests[0].body.headers['user-agent'],'ai/7.1.20');
      delete recorded[0].body.headers;
      delete requests[0].body.headers;
    }
    assert.deepEqual(recorded,requests,provider+' '+operation+' request');
    // Compare the worker's serialized output, which omits undefined fields.
    assert.deepEqual(result,JSON.parse(JSON.stringify(expected)),provider+' '+operation+' result');
  }
  console.log('Matched',fixtures.length,'native provider fixtures');
}
