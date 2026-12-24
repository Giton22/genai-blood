import {hostedTools,hostedReply} from './hosted.mjs';
import assert from 'node:assert/strict';
import {stepCountIs,ToolLoopAgent, streamText, tool, jsonSchema} from 'ai';
import {z} from 'zod';
import {betaHeader,fixtureModel,ids} from './provider-http.mjs';
import {completionGate} from './agent-resume.mjs';
import {withRetryClock} from './retry.mjs';
import {outputFixture} from './output.mjs';

export async function run(input) {
  return withRetryClock(0,async delays => {
    const trace = ['agent'];
    const counters = {first:0,second:0};
    const model = fixtureModel(input.provider,input.id,async (url,init)=>{
      const body = JSON.parse(init.body);
      const step = body.messages?.some(m=>m.role==='tool'||m.content?.some?.(c=>c.type==='tool_result')) ||
        body.input?.some?.(i=>i.type==='function_call_output') || body.contents?.some(m=>m.parts.some(p=>p.functionResponse))?'second':'first';
      for (const ms of delays.splice(0)) trace.push(['wait',ms]);
      trace.push(['post',{url,body,...betaHeader(input,init)}]);
      const row = input.hosted?hostedReply(input,counters):input[step].attempts[counters[step]++];
      assert.ok(row,'extra attempt in '+step);
      return new Response(row.body,row);
    },input.compatible);
    const wait=completionGate(input.releaseAfter);
    const inputs={
      onInputStart:({toolCallId})=>{if(!wait)trace.push(['input-start',toolCallId])},
      onInputDelta:({toolCallId,inputTextDelta})=>{if(!wait)trace.push(['input-delta',[toolCallId,inputTextDelta]])},
      onInputAvailable:({toolCallId,input})=>{if(!wait)trace.push(['input-available',[toolCallId,input]])},
    };
    const agent = new ToolLoopAgent({model,output:input.output?outputFixture(input.output):undefined,toolCallConcurrency:wait?2:undefined,streamRetries:input.noReplay?undefined:1,onError(){},stopWhen:stepCountIs(input.limit??20),
      providerOptions:input.providerOptions??(input.store!=null?{openai:{store:input.store}}:input.toolStreaming==null?undefined:{anthropic:{toolStreaming:input.toolStreaming}}),
      tools:{lookup:tool({strict:input.strict,inputSchema:input.wide?jsonSchema({$schema:'http://json-schema.org/draft-07/schema#',
          type:'object',properties:{city:{type:'string'}},required:['city'],additionalProperties:true}):z.object({city:z.string()}),
        providerOptions:input.eager==null?undefined:{anthropic:{eagerInputStreaming:input.eager}},
        ...inputs,
        execute:async ({city},{toolCallId})=>{
        assert.equal(city,'Rome');
        if(wait) {
          await wait(toolCallId);
          if(toolCallId==='failed')throw 'work failed';
          return toolCallId;
        }
        trace.push(['execute',toolCallId]);
        return {weather:'sunny'};
      }}),...hostedTools(input,inputs)},
    });
    if(input.buffered) {
      let result;
      try { result=await agent.generate({prompt:input.prompt??'Hi'}); }
      catch(error) {
        if(input.outputs&&/^AI_(TypeValidation|UnsupportedFunctionality)Error$/.test(error.name)){trace.push(['failed','tool output']);return trace;}
        if(error.name!=='AI_InvalidResponseDataError'&&!/^Tool call \S+ not found\.$/.test(error.message))throw error;
        trace.push(['failed','missing call']);
        return trace;
      }
      for(const step of result.steps) {
        recordStep(trace,step,input);
        for(const call of step.toolCalls) trace.push(['call',call]);
        if(!wait)for(const output of step.toolResults) trace.push(['output',output]);
      }
      trace.push(['total',result.totalUsage]);
      return trace;
    }
    const result = await agent.stream({prompt:input.prompt??'Hi'});
    try {
      for await(const part of result.toUIMessageStream({generateMessageId:()=> 'r',sendReasoning:input.sendReasoning,
        sendSources:input.sendSources})) trace.push(['ui',part]);
    }
    catch(error) {
      if(error.name!=='AI_InvalidResponseDataError')throw error;
      return [...trace,['failed',error]];
    }
    trace.push(['done',null]);
    let steps;
    try { steps = await result.steps; }
    catch (error) {
      trace.push(['no-output',{name:error.name,message:error.message}]);
      return trace;
    }
    for (const step of steps) recordStep(trace,step,input);
    trace.push(['total',await result.totalUsage]);
    return trace;
  });
}

function recordStep(trace,step,input) {
  trace.push(['messages',step.response.messages]);
  if(input.inspectSources)trace.push(['sources',step.sources]);
  if(input.inspectCitations)trace.push(['citations',
    step.content.filter(part=>part.type==='text'&&part.citations!=null).map(part=>part.citations)]);
  trace.push(['text',step.text],['finish',step.finishReason],['usage',step.usage],['metadata',step.providerMetadata]);
  if(input.releaseAfter)for(const part of step.content){
    if(part.type==='tool-result'||part.type==='tool-error')trace.push(['output',part]);
  }
  if(input.inspectReasoning) trace.push(['reasoning',step.reasoning],['reasoningText',step.reasoningText??null]);
}

// Preserve all wire fields and the order within each stream. Only freshly
// generated IDs are compared by identity rather than literal random bytes.
export function project([, ...trace]) {
  const aliases = new Map();
  for (const [type,event] of trace) {
    if (type !== 'ui' || !event.id?.startsWith('aitxt-')) continue;
    assert.match(event.id,/^aitxt-[a-zA-Z0-9]{24}$/);
    if (!aliases.has(event.id)) aliases.set(event.id,'random-'+aliases.size);
    event.id = aliases.get(event.id);
  }
  const requestEvents=['post','execute','wait','input-start','input-delta','input-available'];
  return {requests:trace.filter(([type])=>requestEvents.includes(type)),
    stream:trace.filter(([type])=>!requestEvents.includes(type))};
}

export async function testReplayAgent(compare) {
  const cases = [];
  const sse = (...frames) => ({status:200,headers:{'content-type':'text/event-stream'},
    body:frames.map(f=>'data: '+JSON.stringify(f)+'\n\n').join('')});
  const chunk = (delta,finish_reason=null)=>({choices:[{index:0,delta,finish_reason}]});
  const text = content=>chunk({content});
  const start = (id,args='')=>chunk({tool_calls:[{index:0,id,type:'function',function:{name:'lookup',arguments:args}}]});
  const fragment = args=>chunk({tool_calls:[{index:0,function:{arguments:args}}]});
  const finish = (reason,tokens)=>({...chunk({},reason),usage:{prompt_tokens:tokens,completion_tokens:1,total_tokens:tokens+1}});
  const error = {error:{message:'failure',type:'fatal',code:400}};
  const drop = start('discard','{"city":"Paris"}');
  const success = sse(text('ok'),finish('stop',4));
  for (const provider of ['chat','compatible']) {
    const combined = (row,content)=>chunk({...row.choices[0].delta,content});
    const noUsage = undefined;
    const counts = [noUsage,{prompt_tokens:0,completion_tokens:0,total_tokens:0},
      {prompt_tokens:10,completion_tokens:5,total_tokens:15,prompt_tokens_details:{cached_tokens:2},
        completion_tokens_details:{reasoning_tokens:1}}];
    for (const firstUsage of counts) for (const secondUsage of counts) {
      const first = sse(start('a','{"city":"Rome"}'),{...chunk({},'tool_calls'),usage:firstUsage});
      const second = sse(text('ok'),{...chunk({},'stop'),usage:secondUsage});
      cases.push({provider,id:ids[provider],first:{attempts:[first]},second:{attempts:[second]}});
    }
    const denied = {status:401,body:'Unauthorized'};
    const overloaded = {status:503,body:'busy'};
    for (const attempts of [[denied],[overloaded,overloaded,overloaded]]) {
      cases.push({provider,id:ids[provider],first:{attempts},second:{attempts:[]}});
      cases.push({provider,id:ids[provider],first:{attempts:[sse(start('a','{"city":"Rome"}'),finish('tool_calls',2))]},
        second:{attempts}});
    }
    for (const rejected of [[drop],[text('seen'),drop],[combined(drop,'shown')]]) for (const kept of [
      [start('a','{"city":'),fragment('"Rome"}')],
      [start('a','{"city":"Rome"}')],
      [combined(start('a','{"city":"Rome"}'),'checking')],
      [text('checking'),start('a','{"city":"Rome"}')],
      [start('a'),fragment('{"city":"Rome"}')],
    ]) {
      const first = {attempts:[sse(...rejected,text('hidden'),error),sse(...kept,finish('tool_calls',2))]};
      for (const before of [[],[sse(text('partial'),error)],[sse(drop,error)]]) {
        cases.push({provider,id:ids[provider],first,second:{attempts:[...before,success]}});
      }
    }
  }
  await compare('replay-agent',cases,run,project);
}

async function ui(input) {
  return withRetryClock(0,async delays => {
    const trace = ['ui'];
    let n=0;
    const model = fixtureModel(input.provider,input.id,async (url,init)=>{
      for (const ms of delays.splice(0)) trace.push(['wait',ms]);
      trace.push(['post',{url,body:JSON.parse(init.body)}]);
      const row = input.attempts[n++];
      assert.ok(row);
      return new Response(row.body,row);
    });
    const output = streamText({model,prompt:'Hi',streamRetries:input.streamRetries,onError(){return {retry:input.extra};},
      tools:{lookup:tool({inputSchema:z.object({city:z.string()})})}});
    const response = output.toUIMessageStreamResponse({generateMessageId:()=> 'r'});
    for (const line of (await response.text()).trim().split(/\r?\n\r?\n/)) {
      if (line === 'data: [DONE]') trace.push(['done',null]);
      else {
        assert.match(line,/^data: /);
        trace.push(['ui',JSON.parse(line.slice(6))]);
      }
    }
    return trace;
  });
}

export async function testReplayUI(compare) {
  const cases = [];
  const sse = (...frames) => ({status:200,headers:{'content-type':'text/event-stream'},
    body:frames.map(f=>'data: '+JSON.stringify(f)+'\n\n').join('')});
  const chunk = (delta,finish_reason=null)=>({choices:[{index:0,delta,finish_reason}]});
  const text = content=>chunk({content});
  const start = chunk({tool_calls:[{index:0,id:'a',type:'function',function:{name:'lookup',arguments:'{"city":"Rome"}'}}]});
  const success = sse(text('ok'),chunk({},'stop'));
  const empty = sse(chunk({},'stop'));
  const call = sse(start,chunk({},'tool_calls'));
  const fail = {error:{message:'failure',type:'fatal',code:400}};
  const deny = {status:401,body:'Unauthorized'};
  for (const provider of ['chat','compatible']) for (const streamRetries of [0,1,2]) {
    const add = (...attempts) => cases.push({provider,id:ids[provider],streamRetries,attempts});
    for (const reply of [deny,empty,success,call]) {
      add(reply);
      for (const abandoned of [sse(text('partial'),fail),sse(fail),sse(text('shown'),text('!'),fail),
        sse({error:{message:'unavailable',code:503,type:'overloaded'}})]) {
        add(abandoned,reply);
        add(abandoned,abandoned,reply);
      }
    }
  }
  for (const provider of ['chat','compatible']) for (const streamRetries of [0,1]) {
    const partial = sse(text('again'),fail);
    for (const attempts of [[partial,success],[partial,partial,success],[partial,partial,partial]]) {
      cases.push({provider,id:ids[provider],streamRetries,extra:true,attempts});
    }
  }
  await compare('replay-ui',cases,ui,project);
}

export const events = frames=>({status:200,headers:{'content-type':'text/event-stream'},
  body:frames.map(frame=>'data: '+JSON.stringify(frame)+'\n\n').join('')});

export function claude(blocks,{input=3,usage={},output=4,delta={},stop}={}) {
  const frames=[{type:'message_start',message:{id:'m1',type:'message',role:'assistant',content:[],model:ids.anthropic,
    stop_reason:null,stop_sequence:null,usage:{input_tokens:input,output_tokens:1,...usage}}}];
  for (const [index,block] of blocks.entries()) {
    const text=typeof block==='string';
    const content_block=text?{type:'text',text:''}:{type:'tool_use',id:block.id,name:block.name??'lookup',input:{}};
    frames.push({type:'content_block_start',index,content_block});
    for (const part of text?[block]:block.args) {
      const delta=text?{type:'text_delta',text:part}:{type:'input_json_delta',partial_json:part};
      frames.push({type:'content_block_delta',index,delta});
    }
    frames.push({type:'content_block_stop',index});
  }
  frames.push({type:'message_delta',delta:{stop_reason:stop??(blocks.some(b=>b.id)?'tool_use':'end_turn'),stop_sequence:null},
    usage:{output_tokens:output,...delta}},{type:'message_stop'});
  return frames;
}

export async function testProviderAgents(compare) {
  const cases=[];
  const provider='anthropic';
  const a={id:'a',args:['{"city":"Rome"}']};
  const b={id:'b',args:['{"city":','"Rome"}']};
  const add=(first,second=[])=>cases.push({provider,id:ids[provider],first:{attempts:first},second:{attempts:second}});
  const fail={type:'error',error:{type:'invalid_request_error',message:'bad'}};
  const busy={type:'error',error:{type:'overloaded_error',message:'Busy'}};
  const success=events(claude(['ok']));
  for(const opts of [{},{input:0,output:0},{usage:{extra:1,cache_creation_input_tokens:10,cache_read_input_tokens:7}},
    {usage:{cache_creation_input_tokens:10,cache_read_input_tokens:7},delta:{input_tokens:5,cache_read_input_tokens:2}},
    {delta:{output_tokens_details:{thinking_tokens:2}}},
    {delta:{iterations:[{type:'message',input_tokens:9,output_tokens:1},{type:'compaction',input_tokens:3,output_tokens:5}]}}]) {
    add([events(claude(['ok'],opts))]);
    add([events(claude([a],opts))],[success]);
  }
  for(const blocks of [[a],[b],['before',a],['one','two',b],[a,b],[a,'after'],['first',a,'next',b,'end']]) {
    add([events(claude(blocks))],[success]);
  }
  for(const toolStreaming of [undefined,false,true]) for(const eager of [undefined,false,true]) {
    for(const noReplay of [false,true]) {
      add([events(claude(['雪',a,'tail',b]))],[success]);
      Object.assign(cases.at(-1),{toolStreaming,eager,noReplay});
    }
  }
  const duplicate=claude([a]);
  add([events([duplicate[0],...duplicate])],[success]);
  const conflicting=structuredClone(duplicate[0]);
  conflicting.message.id='other';
  const conflict=events([duplicate[0],conflicting,...duplicate.slice(1)]);
  add([conflict,success],[success]);
  add([conflict,conflict]);
  add([conflict]);
  cases.at(-1).noReplay=true;
  add([events([...claude(['shown']).slice(0,-2),fail]),events([...claude(['shown']).slice(0,-2),fail])]);
  const resumed=claude([],{stop:'tool_use'});
  resumed[0].message.content=[{type:'tool_use',id:'a',name:'lookup',input:{city:'Rome'}}];
  add([events(resumed)],[success]);
  const two=structuredClone(resumed);
  two[0].message.content.push({...two[0].message.content[0],id:'b'});
  add([events(two)],[success]);
  const rejected=[events([busy]),events([fail]),...[[a],['seen'],['seen',a],[a,'hidden']].map(blocks=>
    events([...claude(blocks).slice(0,-2),fail]))];
  for(const failure of rejected) {
    add([failure,success]);
    add([failure,events(claude([b]))],[success]);
    add([events(claude([b]))],[failure,success]);
  }
  await compare('replay-agent',cases,run,project);
}

export function responses(blocks,{usage={input_tokens:3,output_tokens:2,total_tokens:5},incomplete,phase}={}) {
  const frames=[];
  for(const [output_index,block] of blocks.entries()) {
    const text=typeof block==='string';
    const id=text?'msg_'+output_index:'fc_'+block.id;
    const item=text?{type:'message',id,phase}:{type:'function_call',id,call_id:block.id,
      name:block.name??'lookup',arguments:block.initial??'',async:block.async,namespace:block.namespace,caller:block.caller};
    frames.push({type:'response.output_item.added',output_index,item});
    for(const delta of text?[block]:block.args) {
      frames.push({type:text?'response.output_text.delta':'response.function_call_arguments.delta',output_index,item_id:id,delta});
    }
    const done=text?item:{...item,arguments:block.final??JSON.stringify({city:block.city??'Rome'}),status:'completed'};
    frames.push({type:'response.output_item.done',output_index,item:done});
  }
  frames.push({type:incomplete?'response.incomplete':'response.completed',
    response:{usage,incomplete_details:incomplete?{reason:incomplete}:null}});
  return frames;
}

export async function testResponsesAgents(compare) {
  const cases=[];
  const provider='responses';
  const a={id:'a',args:['{"city":"Rome"}']};
  const b={id:'b',args:['{"city":','"Rome"}']};
  const add=(first,second=[])=>cases.push({provider,id:ids[provider],first:{attempts:first},second:{attempts:second}});
  const success=events(responses(['ok']));
  add([success]);
  for(const store of [false,true]) {
    const call={...a,async:true};
    add([events(responses(['foo',call,'bar'],{phase:'commentary'}))],[success]);
    cases.at(-1).store=store;
  }
  for(const blocks of [['first',a],[a],[b],['one','two',b],[a,b],[a,'after'],['first',a,'next',b,'end']]) {
    add([events(responses(blocks))],[success]);
  }
  for(const opts of [{usage:null},{incomplete:'max_output_tokens'},{incomplete:'content_filter'},{incomplete:'other'},
    {usage:{input_tokens:9,input_tokens_details:{cached_tokens:2},output_tokens:5,output_tokens_details:{reasoning_tokens:1},total_tokens:14}},
    {phase:'final_answer'},{phase:'commentary'}]) {
    add([events(responses(['ok'],opts))]);
    add([events(responses(['hello',b],opts))],[success]);
  }
  for(const block of [{...a,async:false},{...b,caller:{type:'direct'}},{...b,namespace:'local'},
    {...a,caller:{type:'program',caller_id:'runner'}},{...a,args:[]},{...a,args:[],initial:'{"city":"Rome"}'},
    {...a,args:['{"city":"Paris"}']},{...a,final:'{ "city": "Rome" }'}]) {
    add([events(responses([block]))],[success]);
    add([events(responses(['x',block,'y']))],[success]);
    cases.at(-1).noReplay=true;
  }
  const orphan=responses([a]);
  orphan.splice(2,1);
  add([events(orphan)]);
  const fail={type:'error',sequence_number:10,code:'invalid_request_error',message:'bad',param:null};
  const busy={...fail,code:'server_is_overloaded'};
  const rejected=[events([busy]),events([fail]),...[[a],['seen'],['seen',a],[a,'hidden']].map(blocks=>
    events([...responses(blocks).slice(0,-1),fail]))];
  for(const failure of rejected) {
    add([failure,success]);
    add([failure,events(responses([b]))],[success]);
    add([events(responses([b]))],[failure,success]);
  }
  await compare('replay-agent',cases,run,project);
}

export async function testFinishGuards(compare) {
  const cases=[];
  function add(provider,first,second) {
    for(const noReplay of [false,true]) cases.push({provider,id:ids[provider],noReplay,
      first:{attempts:[events(first)]},second:{attempts:[events(second)]}});
  }
  for(const provider of ['chat','compatible']) {
    const chunk=(delta,finish_reason=null)=>({choices:[{index:0,delta,finish_reason}]});
    const call={index:0,id:'a',type:'function',function:{name:'lookup',arguments:'{"city":"Rome"}'}};
    for (const reason of ['stop','length','content_filter','tool_calls','function_call','unknown']) {
      add(provider,[chunk({tool_calls:[call]}),chunk({},reason)],[chunk({content:'ok'}),chunk({},'stop')]);
    }
  }
  const a={id:'a',args:['{"city":"Rome"}']};
  for (const stop of ['tool_use','end_turn','refusal','max_tokens','model_context_window_exceeded','pause_turn','compaction']) {
    add('anthropic',claude([a],{stop}),claude(['ok']));
  }
  for (const incomplete of ['max_output_tokens','content_filter','other',undefined]) {
    add('responses',responses([a],{incomplete}),responses(['ok']));
  }
  await compare('replay-agent',cases,run,project);
}

export function buffered(provider,blocks,reason) {
  const calls=blocks.filter(block=>typeof block!=='string');
  const text=blocks.filter(block=>typeof block==='string').join('');
  const args=({city='Rome'})=>({city});
  let body;
  if(provider==='responses') {
    const output=blocks.map((block,i)=>typeof block==='string'?
      {type:'message',role:'assistant',id:'msg_'+i,phase:'commentary',content:[{type:'output_text',text:block,annotations:[]}]}:
      {type:'function_call',name:block.name??'lookup',id:'fc_'+block.id,call_id:block.id,arguments:JSON.stringify(args(block)),status:'completed',...block.fields});
    body={id:'resp',created_at:1700000000,model:ids[provider],object:'response',status:reason?'incomplete':'completed',
      output,usage:{input_tokens:3,output_tokens:1,total_tokens:4},incomplete_details:reason?{reason}:null};
  } else if (provider==='anthropic') {
    body={id:'msg',model:ids[provider],type:'message',role:'assistant',usage:{input_tokens:3,output_tokens:1},
      stop_reason:reason??(calls.length?'tool_use':'end_turn'),content:blocks.map(block=>typeof block==='string'?
        {type:'text',text:block}:{type:'tool_use',name:block.name??'lookup',id:block.id,input:args(block)})};
  } else if (provider==='gemini') {
    body={candidates:[{index:0,finishReason:reason??'STOP',content:{role:'model',parts:blocks.map(block=>typeof block==='string'?
      {text:block}:{functionCall:{id:block.id,name:block.name??'lookup',args:args(block)},...block.fields})}}],
      usageMetadata:{promptTokenCount:3,candidatesTokenCount:1,totalTokenCount:4}};
  } else {
    const message={role:'assistant',content:text||null};
    if(calls.length) message.tool_calls=calls.map(call=>({id:call.id,type:'function',function:{name:call.name??'lookup',arguments:JSON.stringify(args(call))}}));
    body={choices:[{index:0,message,finish_reason:reason??(calls.length?'tool_calls':'stop')}],
      usage:{prompt_tokens:3,completion_tokens:1,total_tokens:4}};
  }
  return {status:200,headers:{'content-type':'application/json'},body:JSON.stringify(body)};
}

export async function testBufferedAgents(compare) {
  const cases=[];
  const a={id:'a'},b={id:'b'};
  for(const [provider,id] of Object.entries(ids)) {
    const ok=buffered(provider,['ok']);
    const add=(blocks,reason,extra={})=>cases.push({provider,id,noReplay:true,buffered:true,
      first:{attempts:[buffered(provider,blocks,reason)]},second:{attempts:[ok]},...extra});
    for(const blocks of [['ok'],[a],['one',a],['x','y',a,b],[a,'after'],['first',a,'next',b,'end']]) add(blocks);
    const reasons={responses:['content_filter','max_output_tokens','other'],anthropic:['max_tokens','refusal','end_turn'],
      gemini:['MAX_TOKENS','SAFETY','OTHER']}[provider]??['length','content_filter','stop'];
    for(const reason of reasons) add([a],reason);
    if(provider==='responses') for(const store of [false,true]) add(['hello',{...a,fields:{async:true,caller:{type:'direct'}}},'done'],undefined,{store});
    if(provider==='gemini') add([{...a,fields:{thoughtSignature:'c2ln'}}]);
  }
  await compare('replay-agent',cases,run,project);
}

export function google(parts,reason='STOP',usage={promptTokenCount:2,candidatesTokenCount:1,totalTokenCount:3},split=false) {
  const frames=(split?parts.map(part=>[part]):[parts]).map(group=>({candidates:[{index:0,content:{role:'model',parts:group}}]}));
  frames.at(-1).candidates[0].finishReason=reason;
  frames.at(-1).usageMetadata=usage;
  return frames;
}

export async function testGeminiAgents(compare) {
  const cases=[];
  const provider='gemini';
  const a={functionCall:{id:'a',name:'lookup',args:{city:'Rome'}}};
  const b={functionCall:{...a.functionCall,id:'b'},thoughtSignature:'c2ln'};
  const x={text:'before'},y={text:'after'},z={text:'!'},signed={...x,thoughtSignature:'c2ln'};
  const success=events(google([{text:'ok'}]));
  function add(first,second=[success],extra={}) {
    cases.push({provider,id:ids[provider],first:{attempts:first},second:{attempts:second},...extra});
  }
  add([success]);
  for (const split of [false,true]) for(const noReplay of [false,true]) {
    for(const parts of [[a],[b],[x,a],[a,b],[a,y],[x,y,a],[x,a,y,b,z],[signed,a],[x,{text:'',thoughtSignature:'c2ln'},a]]) {
      add([events(google(parts,'STOP',undefined,split))],[success],{noReplay});
    }
  }
  for(const reason of ['MAX_TOKENS','SAFETY','OTHER','MALFORMED_FUNCTION_CALL']) add([events(google([a],reason))]);
  const sig='c2ln';
  const arg=(path,fields={})=>({jsonPath:'$.'+path,...fields});
  const city=(stringValue,willContinue)=>arg('city',{stringValue,willContinue});
  const start=(args,more)=>({functionCall:{id:'a',name:'lookup',partialArgs:args,willContinue:more},thoughtSignature:sig});
  const next=(args,more)=>({functionCall:{partialArgs:args,willContinue:more}});
  const stop={functionCall:{}};
  const items=[arg('list[0].label',{stringValue:'雪"yes'}),arg('list[0].n',{numberValue:0}),
    arg('list[1].empty[]'),arg('list[1].nested{}'),arg('end',{boolValue:false}),arg('nil',{nullValue:null})];
  const variants=[
    [start([city('Rome')])],
    [start(undefined,true),next([city('Ro',true)]),next([city('me')])],
    [start([city('Rome',true)]),stop],
    [start([city('Rome')],true),stop],
    [start([city('Ro',true)]),next([city('me',true)]),next([arg('city')])],
    [start([city('Rome')],true),next(items)],
    [start([city('Rome'),...items])],
    [start([city('Rome')],true),next([arg('tags[3]',{stringValue:'gap'}),arg('tags[]')])],
    [start([city('Rome')],true),next([arg('list[0]',{numberValue:3}),arg('list.1',{numberValue:4})])],
    [start([city('Rome')],true),next([arg('list[0]',{stringValue:'x'}),arg('list[]')])],
  ];
  for(const parts of variants) for(const split of [false,true]) for(const noReplay of [false,true]) {
    add([events(google([x,...parts,y],'STOP',undefined,split))],[success],{noReplay,wide:true});
  }
  for(const partial of [[start(undefined,true)],[start([city('Ro',true)])]]) {
    add([events(google(partial,'MAX_TOKENS'))]);
    add([events(google(partial,'STOP'))]);
  }
  const fail={error:{message:'failure',status:'INVALID_ARGUMENT',code:400}};
  for(const parts of [[x],[a],[x,a,y],[start([city('Ro',true)])],[x,...variants[1],y]]) {
    const interrupted=google(parts);
    delete interrupted[0].candidates[0].finishReason;
    delete interrupted[0].usageMetadata;
    const rejected=events([...interrupted,fail]);
    add([rejected,success]);
    add([rejected,events(google([b]))]);
    add([events(google([a]))],[rejected,success]);
  }
  for(const usage of [null,{promptTokenCount:2,candidatesTokenCount:1,thoughtsTokenCount:2,cachedContentTokenCount:1},
    {promptTokenCount:4,candidatesTokenCount:0,toolUsePromptTokenCount:3}]) {
    add([events(google([a],'STOP',usage))]);
  }
  for(const parts of [[{functionCall:{...a.functionCall,args:'{"city":"Rome"}'}}],
    [start([city('Ro',true)]),{functionCall:{id:'b',name:'lookup',partialArgs:[city('Rome')]}},next([city('me')])]]) {
    add([events(google(parts))]);
  }
  await compare('replay-agent',cases,run,project);
}
