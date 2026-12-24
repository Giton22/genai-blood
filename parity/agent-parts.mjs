import {hostedTools,hostedReply} from './hosted.mjs';
import {withFrameClock} from './response-grace.mjs';
import assert from 'node:assert/strict';
import {experimental_createSteering,NoObjectGeneratedError,NoOutputGeneratedError,ToolLoopAgent,stepCountIs,dynamicTool,tool,jsonSchema} from 'ai';
import {z} from 'zod';
import {betaHeader,fixtureModel,ids} from './provider-http.mjs';
import {stream} from './tool-order.mjs';
import {buffered,claude,events,google,responses} from './replay-agent.mjs';
import {withRetryClock} from './retry.mjs';
import {outputFixture} from './output.mjs';
import {completionGate,resumeSettings} from './agent-resume.mjs';

const wallMs=1700000000123;

// Why the run ended, and what became of its steering messages.
async function endSummary(trace,input,result,outcomes){
  if(input.held||input.steering){
    let reason='none';
    try {reason=await result.stoppedBy}
    catch(error){if(!NoOutputGeneratedError.isInstance(error))throw error}
    trace.push(['stopped',reason]);
  }
  if(input.steering)trace.push(['steering',await Promise.all(outcomes)]);
}

export async function capture(input){
  const OriginalDate=globalThis.Date;
  const previous=Object.getOwnPropertyDescriptor(performance,'now');
  let sample=0;
  Object.defineProperty(performance,'now',{configurable:true,value:()=>{
    if(input.releaseAfter)return 0;
    if(input.ticks)return input.ticks[sample++]??input.ticks.at(-1);
    return ++sample*4;
  }});
  globalThis.Date=class extends OriginalDate {
    constructor(...args){super(...(args.length?args:[wallMs]))}
    static now(){return wallMs}
  };
  try {
    const invoke=delays=>input.timed?withFrameClock(source=>run(input,delays,source)):run(input,delays);
    if(input.retry)return await withRetryClock(wallMs,invoke);
    return await invoke([]);
  } finally {
    globalThis.Date=OriginalDate;
    if(previous)Object.defineProperty(performance,'now',previous);
    else delete performance.now;
  }
}

function contentSummary(trace,steps){
  for(const {text,reasoningText,finishReason,rawFinishReason,usage} of steps){
    trace.push(['step',{text,reasoningText,finishReason,rawFinishReason,usage}]);
  }
}

// Bytes are read lazily, so only the encoded form is compared.
const fileData=({base64,mediaType})=>({base64,mediaType});

function filesSummary(trace,steps){
  for(const step of steps)trace.push(['files',step.files.map(fileData)]);
}

function citationsSummary(trace,steps){
  for(const step of steps)trace.push(['citations',step.content.filter(part=>part.type==='text'&&part.citations!=null).map(part=>part.citations)]);
}

async function run(input,delays,source){
  const trace=['parts'];
  const wait=completionGate(input.releaseAfter);
  let index=0;
  const counters={};
  const model=fixtureModel(input.provider,input.id,async(url,init)=>{
    for(const ms of delays.splice(0))trace.push(['wait',ms]);
    trace.push(['post',{url:String(url),body:JSON.parse(init.body),...betaHeader(input,init)}]);
    const row=input.hosted?hostedReply(input,counters):[...input.first.attempts,...input.second.attempts][index++];
    assert.ok(row);
    return new Response(row.frames?source(row.frames,trace):row.body,row);
  });
  const effects=input.effect?resumeSettings(input).tools.work:null;
  const agent=new ToolLoopAgent({model,output:input.output?outputFixture(input.output):undefined,include:input.include,toolCallConcurrency:wait?2:1,onError(){},
    maxRetries:input.retry?1:0,streamRetries:input.retry?1:undefined,
    providerOptions:input.providerOptions??(input.store==null?undefined:{openai:{store:input.store}}),
    stopWhen:stepCountIs(input.limit??20),
    prepareStep:input.edit?({messages,stepNumber})=>{
      if(!stepNumber)return;
      const updated={role:'user',content:'Updated'};
      return {messages:input.edit==='replace'?[updated,...messages.slice(1)]:
        [updated,{role:'assistant',content:'OK'},...messages]};
    }:undefined,
    toolApproval:input.decision?()=>({type:input.decision,reason:'policy'}):undefined,
    tools:{lookup:(input.dynamic?dynamicTool:tool)({
      ...(input.dynamic?{title:'City',metadata:{origin:'host'}}:{}),
      inputSchema:input.invalid?jsonSchema(input.schema,{validate:()=>({success:false,error:new Error('number expected')})}):z.object({city:z.string()}),
      toModelOutput:effects?.toModelOutput,strict:input.strict,
      execute:input.held?.includes('lookup')?undefined:effects?.execute??(async (_,{toolCallId})=>{
        if(wait)await wait(toolCallId);
        if(toolCallId==='failed')throw 'work failed';
        return toolCallId;
      }),
    }),...hostedTools(input)}});
  const steering=input.steering&&experimental_createSteering(),call={prompt:input.prompt??'Hi',experimental_steering:steering};
  const outcomes=input.steering?.map(({id,text,queued})=>queued?steering.queue(text,{id}):steering.steer(text,{id}));
  if(input.buffered){
    let result;
    try {result=await agent.generate(call)}
    catch(error) {
      // An answer that does not parse ends the run after its last request.
      if(error.name==='AI_InvalidResponseDataError'||/^Tool call \S+ not found\.$/.test(error.message))return [...trace,['failed','missing call']];
      if(input.outputs&&/^AI_(TypeValidation|UnsupportedFunctionality)Error$/.test(error.name))return [...trace,['failed','tool output']];
      if(!input.output||!NoObjectGeneratedError.isInstance(error))throw error;
      return [...trace,['failed','invalid output']];
    }
    for(const {request,response:{messages,...response},providerMetadata} of result.steps){
      trace.push(['metadata',{request,response,providerMetadata}]);
    }
    if(input.inspectSources)for(const step of result.steps)trace.push(['sources',step.sources]);
    if(input.inspectContent)contentSummary(trace,result.steps);
    if(input.inspectFiles)filesSummary(trace,result.steps);
    if(input.inspectCitations)citationsSummary(trace,result.steps);
    if(input.store!=null)for(const step of result.steps)trace.push(['warnings',step.warnings??[]]);
    for(const step of result.steps)trace.push(['messages',step.response.messages]);
    for(const step of result.steps)trace.push(['timing',step.performance]);
    await endSummary(trace,input,result,outcomes);
    return trace;
  }
  const result=await agent.stream(call);
  try {for await(const part of result.fullStream)trace.push(['part',part.file?{...part,file:fileData(part.file)}:part])}
  catch(error) {
    if(error.name!=='AI_InvalidResponseDataError')throw error;
    return [...trace,['failed',error]];
  }
  if(trace.some(([kind,event])=>kind==='part'&&event.type==='finish-step')){
    if(input.inspectSources)for(const step of await result.steps)trace.push(['sources',step.sources]);
    if(input.inspectContent)contentSummary(trace,await result.steps);
    if(input.inspectFiles)filesSummary(trace,await result.steps);
    if(input.inspectCitations)citationsSummary(trace,await result.steps);
    if(input.store!=null)for(const step of await result.steps)trace.push(['warnings',step.warnings??[]]);
    for(const step of await result.steps)trace.push(['messages',step.response.messages]);
    if(input.include)for(const step of await result.steps)trace.push(['request',step.request]);
  }
  await endSummary(trace,input,result,outcomes);
  if(input.ticks){
    for(const step of await result.steps)trace.push(['timing',step.performance]);
  }
  if(input.effect||input.invalid){
    for(const step of await result.steps){
      trace.push(['step',step.content.filter(part=>part.type==='tool-error'||part.type==='tool-result')]);
    }
  }
  return trace;
}

export function project([,...trace]){
  const requests=[],parts=[],approvals=new Map(),textIds=new Map(),responseIds=new Set();
  for(const [kind,event] of trace){
    if(kind==='post'||kind==='wait'){requests.push(event);continue}
    const messages=kind==='messages'?event:kind==='request'?event.messages:event.request?.messages;
    if(messages){
      for(const {content} of messages)for(const part of Array.isArray(content)?content:[]){
        if(part.type==='tool-approval-request'){
          assert.ok(part.approvalId);
          if(!approvals.has(part.approvalId))approvals.set(part.approvalId,part.toolCallId);
          assert.equal(approvals.get(part.approvalId),part.toolCallId);
        }
        if(part.approvalId){
          assert.ok(approvals.has(part.approvalId));
          part.approvalId=approvals.get(part.approvalId);
        }
      }
    }
    if(kind==='stopped'||kind==='steering'||kind==='failed'||kind==='sources'||kind==='files'||kind==='citations'||kind==='warnings'||kind==='step'||kind==='timing'||kind==='request'||kind==='messages'){parts.push([kind,event]);continue}
    assert.ok(kind==='part'||kind==='metadata');
    if(event.id?.startsWith('aitxt-')&&/^(text|reasoning)-/.test(event.type)){
      assert.match(event.id,/^aitxt-[a-zA-Z0-9]{24}$/);
      if(event.type.endsWith('-start')){
        assert.ok(!textIds.has(event.id));
        textIds.set(event.id,'random-'+textIds.size);
      }
      assert.ok(textIds.has(event.id));
      event.id=textIds.get(event.id);
    }
    if(event.type==='finish-step'||kind==='metadata'){
      if(kind==='part')assert.ok(event.performance);
      const response=event.response;
      assert.equal(typeof response.id,'string');
      assert.equal(new Date(response.timestamp).toISOString(),response.timestamp);
      if(response.id.startsWith('aitxt-')){
        assert.match(response.id,/^aitxt-[a-zA-Z0-9]{24}$/);
        assert.ok(!responseIds.has(response.id),'duplicate generated response ID');
        responseIds.add(response.id);
        response.id='generated-'+responseIds.size;
      }
    }
    if(event.type==='tool-approval-request'){
      assert.ok(event.approvalId&&!approvals.has(event.approvalId));
      approvals.set(event.approvalId,event.toolCall.toolCallId);
    }
    if(event.approvalId){
      assert.equal(approvals.get(event.approvalId),event.toolCall.toolCallId);
      event.approvalId=approvals.get(event.approvalId);
    }
    parts.push(event);
  }
  return {requests,parts};
}

export async function testAgentParts(compare){
  const cases=[];
  for(const [provider,id] of Object.entries(ids)){
    const add=(order,extra={})=>{
      const calls=order.map(id=>({id,args:['{"city":"Rome"}']}));
      cases.push({provider,id,...extra,first:{attempts:[stream(provider,calls.length?calls:['ok'])]},
        second:{attempts:[stream(provider,['ok'])]}});
    };
    add([]);
    for(const dynamic of [false,true]){
      for(const decision of [undefined,'approved','denied','user-approval'])add(['a'],{decision,dynamic});
      add(['a','b'],{dynamic});
      add(['a'],{dynamic,limit:1});
      add(['failed'],{dynamic});
      for(const effect of ['mapped','yield-ok','yield-empty','yield-failed'])add([effect],{dynamic,effect});
      const schema={type:'object',properties:{city:{type:'number'}},required:['city'],additionalProperties:false};
      for(const retry of [false,true])for(const invalid of [['a'],['a','b']]){
        add(invalid,{dynamic,invalid:true,schema,retry});
      }
      add(['slow','fast','third'],{dynamic,releaseAfter:2});
      add(['slow','failed','third'],{dynamic,releaseAfter:2});
    }
  }
  await compare('agent-parts',cases,capture,project);
}

/** Calls to tools without execute end the run unanswered. */
export async function testHeldTools(compare){
  const cases=[],city='{"city":"Rome"}';
  const messages=[undefined,[{id:'s',text:'Also Oslo'}],[{id:'q',text:'Later',queued:true}],[{id:'s',text:'Also Oslo'},{id:'q',text:'Later',queued:true}]];
  for(const [provider,id] of Object.entries(ids))for(const reply of [stream,buffered])for(const steering of messages){
    const add=(calls,extra={})=>{
      const answers=[{attempts:[reply(provider,calls.map(call=>typeof call==='string'?{id:call,args:[city]}:call))]},{attempts:[reply(provider,['ok']),reply(provider,['more'])]}];
      cases.push({provider,id,hosted:{},held:['lookup'],steering,buffered:reply===buffered,...extra,first:answers[0],second:answers[1]});
    };
    for(const decision of [undefined,'approved','denied','user-approval'])for(const dynamic of [false,true]){
      add(['a'],{decision,dynamic});
      add(['a','b'],{decision,dynamic});
    }
    add(['a'],{limit:1});
    // Steering messages also appear before the error of a request that fails.
    const refused={status:401,headers:{'content-type':'application/json'},body:'{"error":{"message":"no"}}'},busy={...refused,status:503};
    if(reply===stream)for(const [attempts,retry] of [[[refused],false],[[busy],false],[[busy,stream(provider,['ok'])],true]])
      cases.push({provider,id,hosted:{},held:[],steering,retry,first:{attempts:attempts.slice(0,1)},second:{attempts:[...attempts.slice(1),stream(provider,['ok']),stream(provider,['more'])]}});
    for(const held of [[],['lookup']]){
      add([{id:'b',args:['{"city":3}']}],{held});
      add([{id:'b',args:['{"city":3}']},'a'],{held});
      add(['a'],{held,limit:1,decision:'user-approval'});
    }
  }
  for(let i=0;i<cases.length;i+=40)await compare('agent-parts',cases.slice(i,i+40),capture,project);
}

// Random tool IDs must be unique and consistent through the next request.
function projectChatTools(trace){
  const generated=new Map(),seen=new Set();
  const record=id=>{
    assert.ok(id && !seen.has(id),'duplicate or empty tool ID');
    seen.add(id);
    if(!['a','b','c','alias'].includes(id)){
      assert.match(id,/^[a-zA-Z0-9]{16}$/);
      generated.set(id,'generated-call-'+generated.size);
    }
  };
  const buffered=trace.some(([kind])=>kind==='metadata');
  for(const [kind,event] of trace.slice(1)){
    if(kind==='part'&&event.type==='tool-input-start')record(event.id);
    if(buffered&&kind==='messages')for(const message of event){
      for(const part of message.content)if(part.type==='tool-call')record(part.toolCallId);
    }
  }
  const normalized=JSON.parse(JSON.stringify(trace,(key,v)=>{
    // The timing map uses the same IDs as keys. Keep every duration and
    // verify its key matches the ID announced in the input-start event.
    if(key==='toolExecutionMs' && v!=null){
      return Object.fromEntries(Object.entries(v).map(([id,ms])=>{
        assert.ok(seen.has(id),'timing for an unknown tool ID');
        return [generated.get(id)??id,ms];
      }));
    }
    if(typeof v!=='string')return v;
    if(generated.has(v))return generated.get(v);
    for(const [id,token] of generated){
      if(v===JSON.stringify(id))return JSON.stringify(token);
      // The buffered compatible adapter exposes a serialized request body.
      if(key==='body')v=v.replaceAll(JSON.stringify(id),JSON.stringify(token));
    }
    return v;
  }));
  return project(normalized);
}

export async function testChatToolDeltas(compare){
  const city=name=>JSON.stringify({city:name}),rome=city('Rome'),oslo=city('Oslo');
  const call=(index,id,args,name='lookup',signature)=>({index,id,type:'function',
    function:{name,arguments:args},extra_content:signature?{google:{thought_signature:signature}}:undefined});
  const more=(index,args,id)=>call(index,id,args,null);
  const a=call(0,'a',rome),b=call(1,'b',oslo);
  const start=call(0,'a','{"city":'),end=more(0,'"Rome"}');
  for(const provider of ['chat','compatible']){
    const cases=[],id=ids[provider];
    const patterns=[
      [a,b],[b,a],[[b,a]],[start,end],[start,call(0,'a','"Rome"}')],
      [start,more(0,''),end],[start,call(0,'alias',''),more(0,'"Rome"}','alias')],
      [start,more(0,'"Ro','alias'),more(0,'me"}','alias')],
      [a,call(0,'b',oslo)],[a,call(0,'b',''),more(0,oslo,'b')],
      [call(0,'a','{"city":"}'),call(0,'a','[town]"}')],
      [call(0,'a','{"city":"a\\'),call(0,'a','"}'),more(0,'b"}')],
      [call(0,'a','{"city":"'),call(0,'b','{"city":"'),more(0,'ignored'),
        more(0,'Rome"}','a'),more(0,'Oslo"}','b')],
      [call(0,'a','{"city":"'),call(1,'b','{"city":"'),more(0,'ignored','b'),
        more(0,'Rome"}','a'),more(1,'Oslo"}','b')],
      [a,call(1,'a',oslo)],[a,call(0,'a',oslo)],[call(0,undefined,rome)],
      [call(0,'  ',rome)],[call(0,'a',rome,'  '),b],
      [start,call(0,null,'"Rome"}','  ')],[start,b,end],[start,more(0,'null','alias'),more(0,'}','a')],
    ];
    if(provider==='compatible')patterns.push(
      [call(undefined,'a',rome),call(undefined,'b',oslo)],
      [call(null,'a','{"city":'),more(undefined,'"Rome"}')],
      [call(undefined,'a','{"city":'),more(null,'"Rome"}','a')],
      [b,call(undefined,'c',rome),a],[call(1,'a','{"city":'),more(undefined,'"Rome"}','a')],
      [more(0,'{"city":','a'),call(0,null,'"Rome"}')],
      [more(0,'{"city":','a'),b,more(0,'"Ro'),call(0,'alias','me"}')],
      [more(0,'{"city":'),call(0,'a','"Rome"}')],
      [call(0,'a',rome,'lookup','sig')],[call(0,'a','{',null,'sig'),call(0,null,'"city":"Rome"}')],
      [call(null,'a',rome,'lookup','sig')],[more(0,'','a'),{reasoning:'thinking'},a],
      [call(null,'a','{"city":"'),call(null,'b','{"city":"'),more(null,'ignored'),
        more(null,'Rome"}','a'),more(null,'Oslo"}','b')]);
    for(const pattern of patterns){
      const frames=pattern.map(item=>({choices:[{index:0,delta:item.reasoning?item:
        {tool_calls:Array.isArray(item)?item:[item]}}]}));
      frames.push({choices:[{index:0,delta:{},finish_reason:'tool_calls'}]});
      for(const retry of [false,true])for(const rawChunks of [false,true]){
        cases.push({provider,id,retry,include:{rawChunks,requestBody:true,requestMessages:true},
          first:{attempts:[events(frames)]},second:{attempts:[stream(provider,['ok'])]}});
      }
    }
    for(let i=0;i<cases.length;i+=40)await compare('agent-parts',cases.slice(i,i+40),capture,projectChatTools);
  }
}

export async function testBufferedChatTools(compare){
  for(const provider of ['chat','compatible']){
    const cases=[];
    for(const idsInReply of [[undefined],[null],[''],['a'],[null,'a',undefined]]){
      for(const signature of [undefined,'sig'])for(const responseBody of [false,true]){
        const row=buffered(provider,['ok']);
        const body=JSON.parse(row.body),choice=body.choices[0];
        choice.finish_reason='tool_calls';
        choice.message.tool_calls=idsInReply.map((id,i)=>({
          id,type:'function',function:{name:'lookup',arguments:JSON.stringify({city:'Rome'+i})},
          extra_content:signature?{google:{thought_signature:signature+i}}:undefined
        }));
        if(provider==='compatible')choice.message.reasoning_content='checking';
        row.body=JSON.stringify(body);
        cases.push({provider,id:ids[provider],buffered:true,include:{responseBody,requestBody:true,requestMessages:true},
          first:{attempts:[row]},second:{attempts:[buffered(provider,['ok'])]}});
      }
    }
    await compare('agent-parts',cases,capture,projectChatTools);
  }
}

export async function testChatToolTypes(compare){
  for(const provider of ['chat','compatible']){
    const cases=[];
    for(const input of [{},{city:3},{city:false},{city:[]},{city:{}},null,true,7,[], 'Rome']){
      for(const retry of [false,true])for(const rawChunks of [false,true]){
        const call={id:'a',args:[JSON.stringify(input)]};
        cases.push({provider,id:ids[provider],retry,include:{rawChunks,requestBody:true,requestMessages:true},
          first:{attempts:[stream(provider,[call])]},second:{attempts:[stream(provider,['ok'])]}});
      }
    }
    await compare('agent-parts',cases,capture,projectChatTools);
  }
}

export async function testChatContent(compare){
  const thought={type:'thinking',thinking:[{type:'text',text:'why'},null,{type:'image'},{type:'text',text:'?'}]};
  const a={type:'text',text:'a'},b={type:'text',text:'b'};
  for(const provider of ['chat','compatible']){
    const cases=[],id=ids[provider];
    const messages=[{content:'hello'},{content:''},{refusal:'denied'},{content:'part',refusal:'no'},
      {content:null,refusal:'no'},{content:'empty',refusal:''},
      ...(provider==='chat'?[{audio:{transcript:'speech'}},{content:'',audio:{transcript:'speech'},refusal:'no'},
        {content:'written',audio:{transcript:'ignore'}}]:[
        {content:[a,b]},{reasoning_content:'first',reasoning:'fallback',content:'visible'},
        {reasoning:'why',content:'there'},{reasoning_content:'',reasoning:'ignored',content:'text'},
        {reasoning:'only'},{content:[a,thought,b],refusal:'no'},
        {content:[thought,a,thought,b],reasoning:'start'},
        {content:[{type:'text',text:4},a,{type:'other'},b],refusal:false},
        {content:[a,thought],refusal:{text:'unused'}}])];
    for(const message of messages){
      for(const finish_reason of ['stop','length','content_filter','other']){
        const row=buffered(provider,['ok']);
        const body=JSON.parse(row.body);
        body.choices=[{index:0,message,finish_reason}];
        row.body=JSON.stringify(body);
        const add=(attempt,buffered,include)=>cases.push({provider,id,buffered,include,inspectContent:true,
          first:{attempts:[attempt]},second:{attempts:[]}});
        add(row,true,{responseBody:true});
        add(row,true,{responseBody:false});
        if(message.audio)continue;
        for(const rawChunks of [false,true]){
          add(events([{choices:[{index:0,delta:message,finish_reason}]},{choices:[],usage:body.usage}]),false,{rawChunks});
          add(events([{choices:[{index:0,delta:{content:'before'}}]},{choices:[{index:0,delta:message}]},
            {choices:[{index:0,delta:{content:'after'},finish_reason}],usage:body.usage}]),false,{rawChunks});
        }
      }
    }
    for(let i=0;i<cases.length;i+=100)await compare('agent-parts',cases.slice(i,i+100),capture,project);
  }
}

export async function testChatUsage(compare){
  const token={token:'yes',logprob:-0.3,bytes:[1],top_logprobs:[{token:'hi',logprob:-0.5,bytes:[0]}]};
  const refusal={token:'no',logprob:-1,top_logprobs:[]};
  const counts={prompt_tokens:9,completion_tokens:4,total_tokens:13,
    prompt_tokens_details:{cached_tokens:2,cache_write_tokens:3,other:'a'},
    completion_tokens_details:{reasoning_tokens:3,accepted_prediction_tokens:0,rejected_prediction_tokens:2},extra:true};
  const measurements=[undefined,{},counts,{prompt_tokens:4,completion_tokens:2},
    {prompt_tokens_details:{cached_tokens:2,cache_write_tokens:1}},
    {completion_tokens:2,completion_tokens_details:{reasoning_tokens:3,accepted_prediction_tokens:4}},
    {prompt_tokens:0,completion_tokens:0,prompt_tokens_details:{cache_write_tokens:0}}];
  for(const provider of ['chat','compatible']){
    const cases=[],id=ids[provider];
    for(const usage of measurements){
      for(const logprobs of [undefined,{content:[],refusal:null},{content:null,refusal:[refusal]},
        {content:[token],refusal:[refusal]}]){
        const row=buffered(provider,['ok']);
        const message={content:'yes',refusal:'no'},finish_reason='stop';
        row.body=JSON.stringify({choices:[{index:0,message,logprobs,finish_reason}],usage});
        const add=(attempt,buffered,include)=>cases.push({provider,id,buffered,include,inspectContent:true,
          first:{attempts:[attempt]},second:{attempts:[]}});
        for(const rawChunks of [false,true]){
          add(row,true,{responseBody:rawChunks});
          add(events([{choices:[{index:0,delta:message,logprobs,finish_reason}]},
            {choices:[],usage}]),false,{rawChunks});
          add(events([{choices:[{index:0,delta:{content:'yes'},logprobs}],usage:counts},
            {choices:[{index:0,delta:{refusal:'no'},logprobs,finish_reason}],usage}]),false,{rawChunks});
        }
      }
    }
    for(let i=0;i<cases.length;i+=72)await compare('agent-parts',cases.slice(i,i+72),capture,project);
  }
}

export async function testMixedEvents(compare){
  for(const [provider,id] of Object.entries(ids)){
    const cases=[];
    const partial=provider==='responses'?responses(['seen']).slice(0,2):
      provider==='anthropic'?claude(['seen']).slice(0,3):
      provider==='gemini'?[{candidates:[{index:0,content:{role:'model',parts:[{text:'seen'}]}}]}]:
        [{choices:[{index:0,delta:{content:'seen'}}]}];
    const ok=stream(provider,['ok']);
    const frames=({
      chat:[{choices:[{index:0,delta:{content:'hi'}}],error:{message:'unrelated'}},{choices:[],error:'unused'},
        {choices:[{delta:{content:'missing index'}}],error:{message:'failure',type:'fatal',code:400}}],
      compatible:[{choices:[{index:0,delta:{content:'hi'}}],error:{message:'unrelated'}},{choices:[],error:'unused'}],
      responses:[{type:'response.unknown',error:{message:'unused'}},
        {type:'error',sequence_number:0,error:{message:'failed',type:'fatal',code:'invalid_request_error',param:null}},
        {type:'error',sequence_number:2,error:{message:'busy',type:'server_error',code:null,param:null}},
        {type:'response.failed',sequence_number:1,response:{error:{message:'failed',code:'invalid_request_error'},id:'r',model:'test'}}],
      gemini:[{error:null},{candidates:null}],
      anthropic:[{type:'ping',error:'unused'}],
    })[provider];
    for(const frame of frames){
      for(const prefix of [[],partial]){
        const row=events([...prefix,frame]);
        for(const rawChunks of [false,true]){
          const add=(attempts,retry=false)=>cases.push({provider,id,include:{rawChunks},retry,first:{attempts},second:{attempts:[]}});
          add([row]);
          add([row,ok],true);
          add([row,row],true);
          add([{...row,body:row.body+ok.body}]);
        }
      }
    }
    for(let i=0;i<cases.length;i+=96)await compare('agent-parts',cases.slice(i,i+96),capture,project);
  }
}

function providerError(provider){
  return {
    chat:{error:{message:'failure',type:'fatal',code:400}},
    compatible:{error:{message:'failure',type:'fatal',code:400}},
    responses:{type:'error',sequence_number:1,code:'invalid_request_error',message:'failure',param:null},
    gemini:{error:{code:400,status:'INVALID_ARGUMENT',message:'failure'}},
    anthropic:{type:'error',error:{type:'invalid_request_error',message:'failure'}},
  }[provider];
}

export async function testAgentPartErrors(compare){
  const cases=[];
  for(const [provider,id] of Object.entries(ids)){
    const frame=providerError(provider);
    const partial=provider==='responses'?responses(['seen']).slice(0,2):
      provider==='anthropic'?claude(['seen']).slice(0,3):
      provider==='gemini'?[{candidates:[{index:0,content:{role:'model',parts:[{text:'seen'}]}}]}]:
        [{choices:[{index:0,delta:{content:'seen'}}]}];
    const http=status=>({status,statusText:'Failure',headers:{'content-type':'text/plain'},body:'failure'});
    const ok=stream(provider,['ok']);
    const call=stream(provider,[{id:'a',args:['{"city":"Rome"}']}]);
    for(const failure of [http(401),http(503),events([frame]),events([...partial,frame]),events(partial)]){
      for(const follow of [false,true]){
        const add=(attempts,retry=false)=>cases.push({provider,id,retry,
          first:{attempts:follow?[call]:attempts},second:{attempts:follow?attempts:[]}});
        add([failure]);
        if(failure.status===503||failure.status===200){
          add([failure,ok],true);
          add([failure,failure],true);
        }
      }
    }
  }
  await compare('agent-parts',cases,capture,project);
}

export async function testAgentMetadata(compare){
  const cases=[];
  for(const [provider,id] of Object.entries(ids)){
    const add=frames=>cases.push({provider,id,first:{attempts:[events(frames)]},second:{attempts:[]}});
    const stamp=1660000123;
    if(provider==='chat'||provider==='compatible'){
      const chat=(metadata,text,finish_reason=null)=>({...metadata,choices:[{index:0,delta:{content:text},finish_reason}]});
      const full={id:'reply',model:'returned',created:stamp};
      for(const first of [{},{created:0},{model:'earlier'},{id:'early'},{created:stamp-20},{created:stamp+0.125},
          {id:'',model:'',created:0},{...full,id:'first'},{created:-2}]){
        for(const second of [{},full])add([chat(first,'a'),chat(second,'b','stop')]);
      }
    }else if(provider==='responses'){
      for(const created_at of [0,stamp,stamp+0.125,-2]){
        const start={type:'response.created',response:{id:'reply',model:'returned',created_at}};
        add([start,...responses(['ok'])]);
        for(const initial of [[],[start]]){
          const frames=responses(['ok']);
          Object.assign(frames.at(-1).response,{id:'terminal',model:'later',created_at:stamp+30});
          add([...initial,...frames]);
        }
      }
    }else if(provider==='gemini'){
      for(const responseId of [undefined,'first'])for(const later of [undefined,'last']){
        const [first,second]=google([{text:'a'},{text:'b'}],'STOP',undefined,true);
        add([{...first,responseId,modelVersion:'actual'},{...second,responseId:later,modelVersion:'updated'}]);
      }
    }else{
      const frames=claude(['ok']);
      Object.assign(frames[0].message,{model:'returned',id:'reply'});
      add(frames);
    }
  }
  await compare('agent-parts',cases,capture,project);
}

export async function testAgentTimings(compare){
  const cases=[];
  for(const provider of ['chat','compatible','anthropic','responses','gemini']){
    const id=ids[provider];
    const add=(frames,ticks)=>cases.push({provider,id,ticks,first:{attempts:[events(frames)]},second:{attempts:[]}});
    const empty=provider==='responses'?responses([]):provider==='anthropic'?claude([]):
      provider==='gemini'?google([]):[{choices:[{index:0,delta:{},finish_reason:'stop'}],
        usage:{prompt_tokens:2,completion_tokens:0,total_tokens:2}}];
    add(empty,[0,2,12,15]);
    for(const order of [['a'],['a','b'],['failed','b']]){
      const calls=order.map(id=>({id,args:['{"city":"Rome"}']}));
      const ticks=[0,1.25,2.5,4,8,9,10,10.5,14,20,22,32,34,38,51,60,78,79,80,89];
      cases.push({provider,id,ticks,first:{attempts:[stream(provider,calls)]},second:{attempts:[stream(provider,['ok'])]}});
    }
    for(const n of [1,2,3,5,11,12,24]){
      const deltas=Array.from({length:n},(_,i)=>'t'+i);
      let frames;
      if(provider==='chat'||provider==='compatible'){
        frames=deltas.map(content=>({choices:[{index:0,delta:{content},finish_reason:null}]}));
        frames.push({choices:[{index:0,delta:{},finish_reason:'stop'}],
          usage:{prompt_tokens:7,completion_tokens:3,total_tokens:10}});
      }else if(provider==='anthropic'){
        frames=claude(['t0']);
        frames.splice(2,1,...deltas.map(text=>({type:'content_block_delta',index:0,delta:{type:'text_delta',text}})));
      }else if(provider==='gemini'){
        frames=google(deltas.map(text=>({text})),'STOP',undefined,true);
      }else{
        frames=responses(['t0']);
        frames.splice(1,1,...deltas.map(delta=>({...frames[1],delta})));
      }
      const samples=[0,1.25,2.5];
      for(let i=0;i<n+1;i++)samples.push(samples.at(-1)+[5,1.25,0,8,2,1,7,3][i%8]);
      for(const ticks of [samples,[0],[0,2,2,5,7,9,10]]){
        add(frames,ticks);
      }
    }
  }
  await compare('agent-parts',cases,capture,project);
}

export async function testBufferedPerformance(compare){
  const cases=[];
  for(const [provider,id] of Object.entries(ids)){
    const ok=buffered(provider,['ok']);
    const failure={status:503,statusText:'Failure',headers:{'content-type':'text/plain'},body:'failure'};
    const add=(blocks,extra={})=>cases.push({provider,id,buffered:true,
      first:{attempts:[...(extra.retry?[failure]:[]),buffered(provider,blocks)]},second:{attempts:[ok]},...extra});
    const ticks=[0,1.25,2.5,4,8,9,10,10.5,14,20,22,32,34,38,51,60,78,79,80,89];
    for(const blocks of [['ok'],[{id:'a'}],[{id:'failed'}],['text',{id:'a'},{id:'failed'}]]){
      add(blocks);
      add(blocks,{ticks});
      add(blocks,{ticks:[0]});
      add(blocks,{retry:true,ticks});
      add(blocks,{dynamic:true,ticks,limit:1});
    }
    for(const decision of ['approved','denied','user-approval'])add([{id:'a'}],{decision,ticks});
    add([{id:'slow'},{id:'fast'}],{releaseAfter:1});
    add([{id:'slow'},{id:'failed'},{id:'third'}],{releaseAfter:2});
  }
  await compare('agent-parts',cases,capture,project);
}

export async function testBufferedMetadata(compare){
  const cases=[];
  for(const [provider,id] of Object.entries(ids)){
    const add=fields=>{
      const reply=buffered(provider,['ok']);
      reply.body=JSON.stringify({...JSON.parse(reply.body),...fields});
      reply.headers['x-trace']='test';
      cases.push({provider,id,buffered:true,first:{attempts:[reply]},second:{attempts:[]}});
    };
    if(provider==='chat'||provider==='compatible'){
      for(const created of [0,-2,1660000123,1660000123.125,0.0001,undefined]){
        add({created,id:'remote',model:'returned'});
        add({created,id:'',model:''});
      }
    }else if(provider==='responses'){
      for(const created_at of [0,-2,1660000123,1660000123.125]){
        add({id:'reply',model:'remote',created_at,service_tier:'auto'});
      }
    }else if(provider==='gemini'){
      for(const responseId of ['reply',undefined])add({responseId,modelVersion:'remote'});
    }else{
      for(const stop_sequence of [null,'end'])add({id:'reply',model:'remote',stop_sequence});
    }
  }
  await compare('agent-parts',cases,capture,project);
}

export async function testAgentInclude(compare){
  const cases=[];
  for(const [provider,id] of Object.entries(ids)){
    for(const isBuffered of [false,true]){
      const reply=isBuffered?buffered:stream;
      const call=id=>({id,args:['{"city":"Rome"}']});
      const failure={status:503,statusText:'Failure',headers:{'content-type':'text/plain'},body:'failure'};
      for(const requestBody of [false,true])for(const responseBody of [false,true]){
        for(const requestMessages of [false,true]){
          const include={requestBody,responseBody,requestMessages};
          const add=(blocks,extra={})=>cases.push({provider,id,buffered:isBuffered,include,...extra,
            first:{attempts:[...(extra.retry?[failure]:[]),reply(provider,blocks)]},
            second:{attempts:[reply(provider,['ok'])]}});
          add(['ok']);
          add([call('a')]);
          add([call('a'),call('failed')],{dynamic:true});
          add([call('a')],{retry:true});
          add([call('a')],{decision:'denied'});
          if(requestMessages)for(const edit of ['replace','prepend']){
            add([call('a')],{decision:'approved',edit});
          }
        }
      }
    }
  }
  await compare('agent-parts',cases,capture,project);
}

export async function testAgentMessages(compare){
  const cases=[];
  for(const [provider,id] of Object.entries(ids)){
    for(const isBuffered of [false,true]){
      const reply=isBuffered?buffered:stream;
      const call=id=>({id,args:['{"city":"Rome"}']});
      const add=(blocks,extra={})=>cases.push({provider,id,buffered:isBuffered,...extra,
        first:{attempts:[reply(provider,blocks)]},second:{attempts:[reply(provider,['ok'])]}});
      for(const decision of [undefined,'approved','denied','user-approval']){
        add([call('b'),call('a')],{decision});
        if(isBuffered||!['chat','compatible'].includes(provider)){
          add(['before',call('a'),'after'],{decision});
          add([call('a'),'middle',call('failed')],{decision});
        }
      }
    }
  }
  await compare('agent-parts',cases,capture,project);
}

export async function testAgentRawChunks(compare){
  for(const suite of [testAgentParts,testAgentPartErrors,testAgentTimings,testAgentMetadata,testAgentMessages]){
    await suite((op,cases,run,project)=>{
      const streams=cases.filter(input=>!input.buffered).map(input=>({...input,include:{rawChunks:true}}));
      return compare(op,streams,run,project);
    });
  }
}

export async function testRawBoundary(compare){
  const cases=[];
  for(const [provider,id] of Object.entries(ids)){
    const add=(attempts,retry=false)=>{
      for(const rawChunks of [false,true])cases.push({provider,id,include:{rawChunks},retry,
        first:{attempts},second:{attempts:[stream(provider,['end'])]}});
    };
    const call={id:'a',args:['{"city":"Rome"}']};
    const success=stream(provider,['ok']);
    const fail=providerError(provider);
    const start={
      chat:{choices:[{index:0,delta:{role:'assistant'}}]},
      compatible:{choices:[{index:0,delta:{role:'assistant'}}]},
      responses:{type:'response.created',response:{id:'r',model:'returned',created_at:123}},
      anthropic:{type:'ping'},
      gemini:{candidates:[]},
    }[provider];
    const prefix=provider==='responses'?responses([call]).slice(0,-1):
      provider==='anthropic'?claude([call]).slice(0,-2):
      provider==='gemini'?[{candidates:[{index:0,content:{role:'model',
        parts:[{functionCall:{id:'a',name:'lookup',args:{city:'Rome'}}}]}}]}]:
        [{choices:[{index:0,delta:{tool_calls:[{index:0,id:'a',type:'function',
          function:{name:'lookup',arguments:call.args[0]}}]}}]}];
    for(const frames of [[start,fail],[...prefix,fail]]){
      const error=events(frames);
      add([error]);
      add([error,success],true);
      add([error,error],true);
    }
    add([events(prefix)]);
    const row=stream(provider,[call]);
    const preamble=events([{...start,extra:{unknown:1}}]);
    add([{...row,body:preamble.body+row.body}]);
  }
  await compare('agent-parts',cases,capture,project);
}

/** Chat frames before the first output, then an end, an answer or a failure. */
export async function testChatPrefix(compare){
  const cases=[],chunk=(delta,finish_reason=null,extra={})=>({id:'c',created:123,model:'returned',choices:[{index:0,delta,finish_reason}],...extra});
  const usage={prompt_tokens:3,completion_tokens:2,total_tokens:5};
  const prefixes=[[],[chunk({role:'assistant',content:''})],[chunk({role:'assistant'}),chunk({content:'',refusal:''}),chunk({tool_calls:[],annotations:[]})],
    [{id:'a',choices:[],prompt_filter_results:[]},chunk({role:'assistant',content:''})],[{choices:[],usage}],[chunk({content:''},null,{usage})],[chunk({content:''},'stop')]];
  const call=chunk({tool_calls:[{index:0,id:'a',type:'function',function:{name:'lookup',arguments:'{"city":"Rome"}'}}]});
  const error={error:{message:'failure',type:'server_error',code:null,param:null}},fatal={error:{message:'failure',type:'invalid_request_error'}};
  const link={type:'url_citation',url_citation:{start_index:0,end_index:1,url:'https://a.com/',title:'A'}};
  const rests=[[],[chunk({content:'ok'}),chunk({},'stop',{usage})],[chunk({},'stop'),{choices:[],usage}],[call,chunk({},'tool_calls')],[chunk({refusal:'no'}),chunk({},'stop')],
    [chunk({annotations:[link]}),chunk({content:'x'}),chunk({},'stop')],[error],[fatal],[chunk({},'stop'),error],[chunk({content:'x'}),error],[{choices:'bad'}],[{choices:'bad'},chunk({content:'x'}),chunk({},'stop')],
    [error,chunk({content:'x'}),chunk({},'stop')]];
  for(const provider of ['chat','compatible'])for(const prefix of prefixes)for(const rest of rests)for(const rawChunks of [false,true])for(const [retry,tail] of [[false,''],[true,''],[false,'data: [DONE]\n\n'],[false,'data: {\n\n']]){
    const first=events([...prefix,...rest]);
    cases.push({provider,id:ids[provider],include:{rawChunks},retry,first:{attempts:[{...first,body:first.body+tail},stream(provider,['end'])].slice(0,retry?2:1)},
      second:{attempts:[stream(provider,['end'])]}});
  }
  // Source IDs are random.
  const sources=trace=>{let count=0;for(const part of trace.parts)if(part.type==='source'){assert.ok(part.id);part.id='source-'+count++}return trace};
  for(let i=0;i<cases.length;i+=100)await compare('agent-parts',cases.slice(i,i+100),capture,trace=>sources(project(trace)));
}

export async function testResponsesGrace(compare){
  const cases=[];
  const provider='responses',id=ids.responses;
  const response={id:'r',model:'returned',created_at:123};
  const progress={type:'response.in_progress',response};
  const created={type:'response.created',response};
  const fail=providerError(provider);
  const success=stream(provider,['ok']);
  const data=(...frames)=>events(frames).body;
  const add=(frames,retry=false)=>{
    for(const rawChunks of [false,true])cases.push({provider,id,include:{rawChunks},timed:true,retry,
      first:{attempts:[{...events([]),frames},success]},second:{attempts:[]}});
  };
  for(const initial of [[created],[progress],[created,progress],[progress,created]]){
    for(const at of [0,49,50,51,105]){
      const head={at:0,data:data(...initial)};
      add([head,{at,checkpoint:true,data:data(fail)}]);
      add([head,{at,data:data(fail)}]);
      add([head,{at,checkpoint:true,data:data({...fail,code:'server_error'})}],true);
      add([head,{at,checkpoint:true,data:success.body}]);
    }
  }
  for(const next of [progress,created,{type:'response.unknown'}]){
    for(const at of [70,86])add([{at:0,data:data(progress)},{at:35,data:data(next)},
      {at,checkpoint:true,data:data(fail)}]);
  }
  const bytes=data(fail);
  for(const partial of [': heartbeat\n\n',bytes.slice(0,9)])add([
    {at:0,data:data(progress)},{at:35,data:partial},
    {at:70,checkpoint:true,data:partial.startsWith(':')?bytes:bytes.slice(9)}]);
  add([{at:0,data:data(progress)},{at:60,data:data(created)},{at:63,checkpoint:true,data:bytes}]);
  await compare('agent-parts',cases,capture,project);
}

// After the last replay, a stream continues after its error like one without replays.
export async function testExhaustedStreams(compare){
  const cases=[],failures={chat:{error:{message:'failure',type:'fatal',code:400}},compatible:{error:{message:'failure',type:'fatal',code:400}},
    responses:{type:'error',sequence_number:1,error:{type:'server_error',code:'x',message:'failure',param:null}},anthropic:{type:'error',error:{type:'api_error',message:'failure'}},gemini:{error:{code:400,message:'failure',status:'INVALID_ARGUMENT'}}};
  for(const [provider,id] of Object.entries(ids)){
    const a={id:'a',args:['{"city":"Rome"}']},ok=stream(provider,['ok']);
    for(const blocks of [['ok'],['before',a,'after']]){
      const events=stream(provider,blocks).body.trim().split('\n\n');
      const last=['chat','compatible'].includes(provider)?events.length:events.length-1;
      for(const bad of ['data: {bad',provider==='gemini'?'data: {"candidates":5}':'data: {"type":5}','data: '+JSON.stringify(failures[provider])])for(let i=0;i<=last;i++)for(const twice of [false,true]){
        const broken=[...events.slice(0,i),bad,...events.slice(i)];
        if(twice)broken.splice(-1,0,bad);
        const first={...ok,body:broken.join('\n\n')+'\n\n'};
        cases.push({provider,id,retry:true,inspectContent:true,first:{attempts:[first,first,ok]},second:{attempts:[ok,ok]}});
      }
    }
  }
  for(let i=0;i<cases.length;i+=40)await compare('agent-parts',cases.slice(i,i+40),capture,project);
}
export async function testMalformedEvents(compare){
  const cases=[];
  for(const [provider,id] of Object.entries(ids)){
    const partial=provider==='responses'?responses(['seen']).slice(0,2):
      provider==='anthropic'?claude(['seen']).slice(0,3):
      provider==='gemini'?[{candidates:[{index:0,content:{role:'model',parts:[{text:'seen'}]}}]}]:
        [{choices:[{index:0,delta:{content:'seen'}}]}];
    const ok=stream(provider,['ok']);
    for(const text of ['{"bad":','{','not json','','  ','{} {}','{"error":{}} trailing']){
      for(const prefix of [[],partial]){
        const row=events(prefix);
        row.body+='data: '+text+'\n\n';
        for(const rawChunks of [false,true]){
          const add=(attempts,retry=false)=>cases.push({provider,id,include:{rawChunks},retry,first:{attempts},second:{attempts:[]}});
          add([row]);
          add([row,ok],true);
          add([row,row],true);
          add([{...row,body:row.body+ok.body}]);
          add([{...row,body:row.body+'data: {\n\n'}]);
        }
      }
    }
  }
  await compare('agent-parts',cases,capture,project);
}

export async function testEventShapes(compare){
  for(const [provider,id] of Object.entries(ids)){
    const cases=[];
    const partial=provider==='responses'?responses(['seen']).slice(0,2):
      provider==='anthropic'?claude(['seen']).slice(0,3):
      provider==='gemini'?[{candidates:[{index:0,content:{role:'model',parts:[{text:'seen'}]}}]}]:
        [{choices:[{index:0,delta:{content:'seen'}}]}];
    const ok=stream(provider,['ok']);
    const frames=[null,[],42,'wrong',false,{}, {error:{}},{error:'broken'},
      {type:'response.in_progress'},{type:'response.unknown'},
      {choices:[{index:0,delta:{content:'hello'}}]},
      ...({
        chat:[{choices:null},{choices:[{}]},{choices:[{index:0,delta:{role:'tool'}}]},
          {choices:[{index:0,delta:{content:22,tool_calls:[{function:{name:33}}]}}]},
          {error:{message:3,code:false}},{choices:[],usage:{total_tokens:false}}],
        compatible:[{choices:2},{choices:[{delta:[]}]},{choices:[{index:0,delta:{content:false}}]},
          {choices:[{index:0,delta:{tool_calls:[{function:null}]}}]}],
        responses:[{choices:[],type:12},{type:'response.created',response:{id:null,created_at:'s'}},
          {type:'response.output_text.delta',delta:3},{type:'response.completed',response:{usage:{input_tokens:false}}},
          {type:'response.output_item.added',output_index:0,item:{type:'message'}},
          {type:'response.output_item.done',output_index:0,item:{type:'function_call',name:'lookup'}},
          {type:'response.output_item.added',output_index:0,item:{type:'future_tool'}},
          {type:'error',sequence_number:0,error:{message:false}}],
        gemini:[{candidates:1},{candidates:[{content:{parts:[{text:3}]}}]},
          {candidates:[{finishReason:false}]},{error:{code:'broken',message:5}}],
        anthropic:[{type:'content_block_start',index:0,content_block:{}},
          {type:'content_block_delta',index:'0',delta:{type:'text_delta',text:4}},
          {type:'message_delta',delta:{}},{type:'error',error:{message:'failure'}}],
      })[provider]];
    for(const frame of frames){
      for(const prefix of [[],partial]){
        const row=events([...prefix,frame]);
        for(const rawChunks of [false,true]){
          const add=(attempts,retry=false)=>cases.push({provider,id,include:{rawChunks},retry,first:{attempts},second:{attempts:[]}});
          add([row]);
          add([row,ok],true);
          add([row,row],true);
          add([{...row,body:row.body+ok.body}]);
        }
      }
    }
    for(let i=0;i<cases.length;i+=96)await compare('agent-parts',cases.slice(i,i+96),capture,project);
  }
}

const responseMetadata=[
  {service_tier:'auto',reasoning:{context:'all_turns'},prompt_cache_diagnostics:{type:'miss',reason:'prefix',
    cache_missed_tokens:4,comparison_reusable_tokens:2,ignored:1},
    input_transformations:[{id:'one',type:'text',action:'omit',reason:'limit',ignored:1}]},
  {service_tier:null,reasoning:{context:null},prompt_cache_diagnostics:null,input_transformations:null},
  {service_tier:'priority',reasoning:{context:'current_turn'},input_transformations:[]},
];

export async function testResponsesMetadata(compare){
  const cases=[],provider='responses',id=ids.responses;
  for(const fields of responseMetadata){
    for(const responseBody of [true,false]){
      const row=buffered(provider,['ok']);
      row.body=JSON.stringify({...JSON.parse(row.body),...fields});
      cases.push({provider,id,buffered:true,include:{responseBody},first:{attempts:[row]},second:{attempts:[]}});
    }
    for(const incomplete of [undefined,'max_output_tokens']){
      for(const identity of [true,false]){
        const frames=responses(['ok'],{incomplete});
        Object.assign(frames.at(-1).response,fields);
        if(identity)frames.unshift({type:'response.created',response:{id:'r',model:'returned',created_at:123}});
        cases.push({provider,id,first:{attempts:[events(frames)]},second:{attempts:[]}});
      }
    }
  }
  await compare('agent-parts',cases,capture,project);
}

export async function testResponsesFailures(compare){
  const cases=[],provider='responses',id=ids.responses;
  const ok=stream(provider,['ok']);
  const frames=[];
  const usage={input_tokens:3,output_tokens:2,total_tokens:5};
  for(const [type,code] of [['fatal','invalid_request_error'],['server_error',null],
      ['rate_limit_error','insufficient_quota'],['authentication_error','401'],['overloaded','503']]){
    const error={message:'failure',type,code,param:null,unknown:'drop'};
    frames.push({type:'error',sequence_number:0,error,unknown:'drop'});
    for(const details of [{},{usage,incomplete_details:{reason:'max_output_tokens'},service_tier:'auto'},...responseMetadata]){
      frames.push({type:'response.failed',sequence_number:1,response:{id:'r',model:'test',error,...details}});
    }
  }
  for(const error of [null,undefined])for(const incomplete_details of [null,{reason:'content_filter'}]){
    frames.push({type:'response.failed',sequence_number:9,response:{id:'r',error,usage,incomplete_details}});
  }
  for(const frame of frames){
    for(const prefix of [[],responses(['seen']).slice(0,2)]){
      const row=events([...prefix,frame]);
      for(const rawChunks of [false,true]){
        const add=(attempts,retry=false)=>cases.push({provider,id,include:{rawChunks},retry,first:{attempts},second:{attempts:[]}});
        add([row]);
        add([row,ok],true);
        add([row,row],true);
      }
    }
  }
  await compare('agent-parts',cases,capture,project);
}

// An unreadable event is reported, but the rest of the response still counts.
export async function testRecoveredStreams(compare){
  const cases=[];
  for(const [provider,id] of Object.entries(ids)){
    const a={id:'a',args:['{"city":"Rome"}']},b={id:'b',args:['{"city":','"Oslo"}']};
    for(const blocks of [['ok'],[a],['before',a],[a,b,'after']]){
      const events=stream(provider,blocks).body.trim().split('\n\n');
      // Reading stops at the final event, except in Chat streams.
      const last=['chat','compatible'].includes(provider)?events.length:events.length-1;
      for(const bad of ['data: {bad','data: {"type":5}'])for(let i=0;i<=last;i++){
        const first={...stream(provider,blocks),body:[...events.slice(0,i),bad,...events.slice(i)].join('\n\n')+'\n\n'};
        for(const retry of [false,true])cases.push({provider,id,retry,inspectContent:true,
          first:{attempts:retry?[first,stream(provider,['ok'])]:[first]},second:{attempts:[stream(provider,['ok'])]}});
      }
    }
  }
  for(let i=0;i<cases.length;i+=40)await compare('agent-parts',cases.slice(i,i+40),capture,project);
}
