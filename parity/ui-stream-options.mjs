// The UI message stream options of DirectChatTransport and the agent UI
// functions, run over the real providers with canned HTTP replies.
import * as ai from 'ai';
import {EventEmitter} from 'node:events';
import {z} from 'zod';
import {createAnthropic} from '@ai-sdk/anthropic';
import {fixtureModel,ids} from './provider-http.mjs';

const plain = value => JSON.parse(JSON.stringify(value,(key,item)=>item instanceof Error ? {name:item.name,message:item.message} : item) ?? 'null');
const frames = text => text.split('\n\n').filter(Boolean).map(part=>{
  if (part.startsWith(':')) return {comment:part};
  if (!part.startsWith('data: ')) throw Error(part);
  return part === 'data: [DONE]' ? '[DONE]' : JSON.parse(part.slice(6));
});

const pause = ms => new Promise(resolve=>setTimeout(resolve,ms));
// What the agent's prepareCall does with a call.
const prepares = {
  rules:call=>({...call,instructions:'Be '+JSON.stringify(call.options ?? null)}),
  prompt:call=>({...call,prompt:[...call.prompt,{role:'user',content:'Now.'}]}),
  bare:call=>({...call,tools:undefined}),limit:call=>({...call,timeout:{stepMs:120}}),zero:call=>({...call,toolCallConcurrency:0}),
  throw(){ throw Error('no plan'); },
};
// Another experimental_transform, which changes the text before the reply.
const changed = change => () => new TransformStream({transform(part,c){ for (const next of change(part)) c.enqueue(next); }});
const loud = (part,...kinds) => kinds.includes(part.type) ? {...part,text:part.text.toUpperCase()} : part;
const block = (kind,id,text) => [{type:kind+'-start',id},{type:kind+'-delta',id,text},{type:kind+'-end',id}];
const without = (...kinds) => changed(part=>kinds.some(kind=>part.type.startsWith(kind)) ? [] : [part]);
const transforms = {
  upper:changed(part=>[loud(part,'text-delta')]),
  // Tools still run with the input that the model sent.
  loud:changed(part=>[part.type === 'tool-call' ? {...part,input:{city:'Bergen'}} : part.type === 'tool-result' ? {...part,output:{found:false,more:[1]}} : loud(part,'text-delta','reasoning-delta')]),
  plain:changed(part=>[part.type === 'tool-result' ? {...part,output:'none'} : part]),
  quiet:without('reasoning-'),mute:without('text-'),bare:without('text-start'),
  note:changed(part=>part.type === 'start-step' ? [part,...block('text','first','Note. ')] : part.type === 'finish-step' ? [...block('text','last',' End.'),part] : [part]),
  think:changed(part=>part.type === 'finish-step' ? [...block('reasoning','why','Because.'),part] : [part]),
};
// The same change, written as data. Each rule names its parts, and optionally the step and the call. It can set or remove fields, drop the part, hold it until the step ends, and add parts around it.
const ruled = rules => () => {
  let step = 0;
  const held = [];
  return new TransformStream({transform(part,c){
    if (part.type === 'start-step') step++;
    if (part.type === 'finish-step') for (const next of held.splice(0)) c.enqueue(next);
    const rule = rules.find(({on,in:only,id})=>on.includes(part.type) && (only === undefined || only === step) && (id === undefined || id === part.toolCallId));
    for (const next of rule?.before ?? []) c.enqueue(next);
    const next = rule ? Object.fromEntries(Object.entries({...part,...rule.set}).filter(([key])=>!rule.unset?.includes(key))) : part;
    if (rule?.hold) held.push(next); else if (!rule?.drop) c.enqueue(next);
    for (const next of rule?.after ?? []) c.enqueue(next);
  }});
};
// Every field of a step that a transform can change.
const whole = step => ({...generation(step),calls:undefined,reasoning:step.reasoning,files:step.files.map(({base64,mediaType})=>({base64,mediaType})),sources:step.sources,
  toolCalls:step.toolCalls.map(({error,...call})=>call),results:step.content.filter(({type})=>type === 'tool-result' || type === 'tool-error'),
  providerMetadata:step.providerMetadata ?? null,response:{id:step.response.id,modelId:step.response.modelId},warnings:step.warnings ?? []});
const generation = step => ({text:step.text,finishReason:step.finishReason,rawFinishReason:step.rawFinishReason ?? null,usage:step.usage,
  calls:step.toolCalls.map(call=>call.toolCallId+':'+call.toolName),messages:step.response.messages});

// What prepareStep makes of the messages: another list, more messages, or the same ones without the results of a call.
const stepped = (messages,{set,add = [],strip}) => [...(set ?? messages).map(message=>strip && message.role === 'tool' ? {...message,content:message.content.filter(part=>part.type !== 'tool-result' || part.toolCallId !== strip)} : message),...add];
const heard = ['onStart','onStepStart','onLanguageModelCallStart','onLanguageModelCallEnd','onToolExecutionStart','onToolExecutionEnd','onStepEnd','onStepFinish','onStepError','onEnd','onError','onAbort'];

export async function sdkRun(input) {
  const events = [], told = [];
  // A step event must come before the client gets the frame that ends the step.
  let ended = 0, steps = 0, ran = null;
  // send_checked reports a bad reply by name only: its entry carries no detail.
  const mapped = [];
  const record = (kind,event) => { events.push([kind,plain(event),kind === 'step' && ended > steps++]); };
  const bodies = [], abort = new AbortController();
  // A background tool ends when the model gets the request that opens its gate.
  const gates = Object.fromEntries(['first','second'].map(name=>{ let open; const done = new Promise(resolve=>{ open = resolve; }); return [name,{open,done}]; }));
  let requests = 0;
  const model = fixtureModel(input.provider,input.model ?? ids[input.provider],async (_,init) => {
    bodies.push(JSON.parse(init.body));
    const reply = input.replies[requests++];
    if (!reply) throw Error('unexpected request');
    gates[reply.opens]?.open();
    // The caller aborts after the client has read everything that arrived.
    if (reply.abort) return new Response(new ReadableStream({start(c){
      init.signal.addEventListener('abort',()=>c.error(init.signal.reason));
      c.enqueue(new TextEncoder().encode(reply.body));
      setTimeout(()=>abort.abort(),30);
    }}),{status:200,headers:reply.headers});
    // Later bodies follow after a wait. The caller's limits can end it.
    if (reply.later) return new Response(new ReadableStream({async start(c){
      let open = true;
      init.signal.addEventListener('abort',()=>{ if (open) { open = false; c.error(init.signal.reason); } });
      if (reply.body) c.enqueue(new TextEncoder().encode(reply.body));
      for (const {after,body} of reply.later) { await pause(after); if (!open) return; c.enqueue(new TextEncoder().encode(body)); }
      open = false; c.close();
    }}),{status:200,headers:reply.headers});
    return new Response(reply.body,{status:reply.status ?? 200,headers:reply.headers});
  });
  const inputSchema = z.object({city:z.string()}).strict();
  const execute = async (_,{toolCallId}) => { if (toolCallId.startsWith('bad')) throw 'work failed'; return {found:true}; };
  const outputSchema = z.object({found:z.boolean()});
  const tools = input.noTools ? undefined : Object.fromEntries((input.tools ?? []).map(name=>[name,name === 'wait' ? createAnthropic({apiKey:'synthetic'}).tools.wait_20261101({}) : (name === 'live' ? ai.dynamicTool : ai.tool)({inputSchema,execute,
    ...(name.endsWith('later') ? {providerOptions:{anthropic:{async:true}},execute:async (args,call)=>{ await gates[call.toolCallId.endsWith('z') ? 'second' : 'first'].done; return execute(args,call); }} : {}),
    ...(name === 'plain' ? {outputSchema} : {}),...(name.startsWith('mapped') ? {toModelOutput:({toolCallId,input,output})=>{ const value = JSON.stringify([toolCallId,input,output]); mapped.push(value); return {type:'text',value}; }} : {})})]));
  const shout = ({city}) => city === 'Oslo' ? {city} : {city:city+'!'};
  const {callers,stopOn,steps:most,...extra} = input.agent ?? {}, given = input.call ?? {};
  if (callers) extra.experimental_toolCallers = Object.fromEntries(callers.map(name=>[name,[ai.DIRECT_TOOL_CALL ?? 'AI_SDK_DIRECT_TOOL_CALL']]));
  if (stopOn) extra.stopWhen = ai.hasToolCall(stopOn);
  if (most) extra.stopWhen = ai.isStepCount(most);
  if (given.schema) extra.callOptionsSchema = z.object({tone:z.string()});
  if (given.prepare) extra.prepareCall = prepares[given.prepare];
  if (input.edits) extra.prepareStep = ({messages,stepNumber}) => { const edit = input.edits[stepNumber]; return edit && {messages:stepped(messages,edit)}; };
  if (input.told) extra.telemetry = {integrations:[Object.fromEntries(heard.map(name=>[name,()=>{ told.push(name); }]))]};
  const generated = input.generation ? {[input.legacy ? 'onStepFinish' : 'onStepEnd']:step=>record('generation',(input.whole ? whole : generation)(step))} : {};
  const agent = new ai.ToolLoopAgent({model,tools,maxRetries:0,onError(){},...extra,...(input.entry === 'direct' ? generated : {}),...(input.whole ? {onEnd:event=>{ ran = {finishReason:event.finishReason,rawFinishReason:event.rawFinishReason ?? null,stoppedBy:event.stoppedBy,totalUsage:event.totalUsage,steps:event.steps.map(whole),messages:event.responseMessages}; }} : {}),experimental_refineToolInput:{'shout-ask':shout,shout},
    toolApproval:({toolCall})=>toolCall.toolName.endsWith('ask') ? {type:'user-approval'} : undefined});
  const {metadata,custom,describe,responseMessageId,track,originalMessages,...settings} = input.settings;
  const options = {...settings};
  if (originalMessages !== undefined) options.originalMessages = originalMessages;
  if (custom) options.onError = () => 'masked';
  if (describe) options.onError = error => error instanceof Error ? error.name+'|'+error.message : 'text|'+error;
  if (responseMessageId !== undefined) options.generateMessageId = () => responseMessageId;
  if (metadata) options.messageMetadata = ({part}) => {
    if (metadata === 'all') return {part:part.type};
    if (!['start','finish-step','finish'].includes(part.type)) return undefined;
    return part.type === 'finish' ? {part:part.type,total:part.totalUsage.totalTokens ?? null} : {part:part.type};
  };
  // The agent functions give onStepEnd the generation step, not the UI message.
  const direct = input.entry === 'direct' || input.entry === 'checked';
  const step = direct ? (input.legacy ? 'onStepFinish' : 'onStepEnd') : 'onUIMessageStepEnd';
  if (track) {
    options[step] = event => record('step',event);
    options[input.legacy ? 'onFinish' : 'onEnd'] = event => record('end',event);
  }
  // The frames that arrived before the stream broke off.
  let sent = [];
  const collect = async stream => {
    const chunks = sent, reader = stream.getReader();
    while (true) {
      const {done,value} = await reader.read();
      if (done) break;
      chunks.push(value);
      if (value.type === 'finish-step') ended++;
      if (input.cancelAfter === chunks.length) { await reader.cancel(); return chunks; }
    }
    return [...chunks,'[DONE]'];
  };
  const previous = globalThis.AI_SDK_LOG_WARNINGS;
  globalThis.AI_SDK_LOG_WARNINGS = false;
  const result = {error:''};
  const steering = input.steering && ai.experimental_createSteering();
  const outcomes = input.steering?.map(({id,text,queued})=>queued ? steering.queue(text,{id}) : steering.steer(text,{id}));
  const http = input.http && {...input.http}, copied = [];
  if (http) {
    result.head = [];
    delete http.copy;
    if (input.http.copy) http.consumeSseStream = async ({stream}) => { for await (const text of stream) copied.push(text); copied.push('copy end'); };
  }
  try {
    const call = {agent,uiMessages:input.messages,abortSignal:abort.signal,...options,...generated,...('options' in given ? {options:given.options} : {}),
      ...(input.timeout === undefined ? {} : {timeout:input.timeout}),...(steering ? {experimental_steering:steering} : {}),
      ...(input.transform ? {experimental_transform:Array.isArray(input.transform) ? ruled(input.transform) : transforms[input.transform] ?? ai.smoothStream({chunking:input.transform,delayInMs:null})} : {}),
      ...(input.convertData ? {convertDataPart:part=>part.type === 'data-skip' ? undefined : {type:'text',text:'data '+(part.data?.name ?? '')}} : {})};
    if (direct) {
      const client = new ai.DirectChatTransport({agent,...options,...('options' in given ? {options:given.options} : {})});
      result.frames = await collect(await client.sendMessages({messages:input.messages,abortSignal:abort.signal}));
    } else if (input.entry === 'stream') result.frames = await collect(await ai.createAgentUIStream(call));
    else if (input.entry === 'response') {
      const response = await ai.createAgentUIStreamResponse({...call,...http});
      if (http) result.head = [{status:response.status,statusText:response.statusText,headers:[...response.headers]},'end'];
      let text = '';
      for await (const bytes of response.body) { text += Buffer.from(bytes).toString(); sent = [text]; }
      result.frames = frames(text);
    }
    else {
      let body = '', head = {};
      const response = Object.assign(new EventEmitter(),{destroyed:false,setHeaders(list){ head.headers = [...list]; },
        writeHead(status,statusText=''){ Object.assign(head,{status,statusText}); },flush(){},
        write(value){ body += Buffer.from(value).toString(); sent = [body]; return true; },end(){ this.writableFinished = true; }});
      await ai.pipeAgentUIStreamToResponse({response,...call,...http});
      if (http) result.head = [head,...(response.writableFinished ? ['end'] : [])];
      result.frames = frames(body);
    }
  } catch (error) {
    if ((error instanceof TypeError && error.code !== 'ERR_INVALID_URL') || error instanceof RangeError) throw error;
    result.frames = sent; result.error = error.name; result.detail = error.message;
  } finally { globalThis.AI_SDK_LOG_WARNINGS = previous; }
  if (!input.bodies) delete result.detail;
  if (http) { await pause(0); result.copy = copied; }
  if (steering) {
    // A call that fails before its run starts never settles a promise.
    const settled = outcomes.map(()=>({type:'pending'}));
    outcomes.forEach((outcome,at)=>outcome.then(value=>{ settled[at] = value; }));
    await pause(5);
    result.steering = settled;
  }
  return {...result,...(input.whole ? {run:plain(ran),mapped} : {}),...(input.told ? {told} : {}),events,requests,...(input.bodies ? {bodies,detail:input.entry === 'checked' ? '' : result.detail ?? ''} : {})};
}

// Generated source, approval, text and hosted call IDs are random in the SDK: number them
// in order of appearance, so that a wrong reference still differs.
const generated = /^aitxt-/, hosted = /^(gemini-\d+|[A-Za-z0-9]{16})$/;
export function project(value) {
  const names = new Map();
  const rename = (item,path) => {
    if (Array.isArray(item)) return item.map(field=>rename(field,path));
    if (item === null || typeof item !== 'object') return item;
    return Object.fromEntries(Object.entries(item).map(([key,field])=>{
      const source = item.type === 'source-url' || item.type === 'source-document' || item.type === 'source';
      const approval = key === 'approvalId' || (key === 'id' && 'approved' in item) || (path === 'approval' && key === 'id');
      const kind = key === 'sourceId' || (source && key === 'id') ? 's' : approval ? 'a' : key === 'id' && generated.test(field) ? 't' : key === 'toolCallId' && hosted.test(field) ? 'h' : '';
      if (!kind || typeof field !== 'string') return [key,rename(field,key)];
      if (!names.has(field)) names.set(field,kind+names.size);
      return [key,names.get(field)];
    }));
  };
  const list = value.frames.flatMap(frame=>typeof frame === 'string' && frame !== '[DONE]' ? frames(frame) : [frame]);
  // An SDK Error is compared by name and message; Blood also lists its fields. The text of a ZodError belongs to Zod.
  const events = value.events.map(([kind,event,late])=>{
    const error = event.outcome?.error;
    return [kind,error?.name && error.message !== undefined ? {...event,outcome:{...event.outcome,error:{name:error.name,...(error.name === 'ZodError' ? {} : {message:error.message})}}} : event,late];
  });
  // A schema library words its own reason. The place and the value must match.
  const extra = value.detail === undefined ? {} : {detail:value.detail.split('\nError message:')[0]};
  // Blood returns the final headers as an object, a Response as pairs.
  const head = value.head && {head:value.head.map(item=>item.headers ? {...item,headers:(Array.isArray(item.headers) ? item.headers : Object.entries(item.headers)).sort(([a],[b])=>a < b ? -1 : 1)} : item)};
  const copy = value.copy && {copy:value.copy.flatMap(item=>item.startsWith('data: ') ? frames(item) : [item])};
  const named = rename({...value,...extra,...head,...copy,events,frames:list});
  // Request bodies, call lists and converted outputs name the hosted calls inside other values.
  const calls = [...names].filter(([,name])=>name[0] === 'h');
  return calls.length ? JSON.parse(calls.reduce((text,[id,name])=>text.replaceAll(id,name),JSON.stringify(named))) : named;
}

export const sse = rows => ({headers:{'content-type':'text/event-stream'},body:rows.map(row=>'data: '+JSON.stringify(row)+'\n\n').join('')+'data: [DONE]\n\n'});
export const delta = (fields,finish_reason=null) => ({id:'r',created:1,model:'test',choices:[{index:0,delta:fields,finish_reason}]});
export const usage = {id:'r',created:1,model:'test',choices:[],usage:{prompt_tokens:3,completion_tokens:2,total_tokens:5}};
const work = (id,name='work',args='{"city":"Rome"}') => ({tool_calls:[{index:0,id,type:'function',function:{name,arguments:args}}]});
export const answer = sse([delta({content:'Hel'}),delta({content:'lo'}),delta({},'stop'),usage]);
const claudeAnswer = {headers:{'content-type':'text/event-stream'},body:[{type:'message_start',message:{id:'m',model:'claude-test',role:'assistant',content:[],stop_reason:null,stop_sequence:null,usage:{input_tokens:3,output_tokens:1}}},
  {type:'content_block_start',index:0,content_block:{type:'text',text:''}},{type:'content_block_delta',index:0,delta:{type:'text_delta',text:'Hello'}},{type:'content_block_stop',index:0},
  {type:'message_delta',delta:{stop_reason:'end_turn',stop_sequence:null},usage:{output_tokens:2}},{type:'message_stop'}].map(row=>`event: ${row.type}\ndata: ${JSON.stringify(row)}\n\n`).join('')};
export const thinking = sse([delta({reasoning_content:'hmm'}),delta({content:'ok'}),delta({},'stop'),usage]);
const cited = sse([delta({content:'see'}),delta({annotations:[{type:'url_citation',url_citation:{url:'https://example.invalid/a',title:'A',start_index:0,end_index:3}}]}),delta({},'stop'),usage]);
export const called = (...args) => sse([delta({content:'use'}),delta(work(...args)),delta({},'tool_calls'),usage]);
export const user = {id:'u',role:'user',parts:[{type:'text',text:'Hi'}]};
export const earlier = {id:'prev',role:'assistant',metadata:{old:1},parts:[{type:'text',text:'old',state:'done'}]};

export function streamOptionCases() {
  const cases = [];
  const runs = [
    {provider:'chat',replies:[answer]},
    {provider:'compatible',replies:[thinking]},
    {provider:'chat',replies:[cited]},
    {provider:'chat',tools:['work'],replies:[called('c1'),answer]},
    {provider:'chat',tools:['work'],replies:[called('bad1'),answer]},
    {provider:'compatible',tools:['work'],replies:[called('bad1'),thinking]},
    {provider:'chat',tools:['live'],replies:[called('c1','live'),answer]},
    {provider:'chat',tools:['work'],replies:[called('c1','work','{"city":1}'),answer]},
    {provider:'chat',tools:['work'],replies:[called('c1','gone'),answer]},
    {provider:'chat',tools:['ask'],replies:[called('c1','ask')]},
    {provider:'chat',tools:['shout-ask'],replies:[called('c1','shout-ask')]},
    {provider:'chat',tools:['shout-ask'],replies:[called('c1','shout-ask','{"city":"Oslo"}')]},
    {provider:'chat',tools:['shout'],replies:[called('c1','shout'),answer]},
    {provider:'chat',replies:[{status:400,headers:{'content-type':'application/json'},body:'{"error":{"message":"bad request","type":"invalid"}}'}]},
    {provider:'chat',replies:[sse([delta({content:'par'}),{error:{message:'broken',type:'server_error'}}])]},
    {provider:'chat',replies:[sse([])]},
  ];
  const settings = [
    {},{responseMessageId:'reply'},{responseMessageId:'reply',track:true},{track:true},
    {responseMessageId:'reply',track:true,metadata:'ends',sendSources:true},
    {responseMessageId:'reply',track:true,metadata:'all',sendSources:true,sendReasoning:false},
    {responseMessageId:'reply',track:true,sendStart:false,sendFinish:false},
    {responseMessageId:'reply',track:true,metadata:'ends',sendStart:false,sendFinish:false},
    {responseMessageId:'reply',track:true,custom:true},{custom:true,redactToolErrors:false},{redactToolErrors:true},
    {responseMessageId:'reply',track:true,describe:true},{describe:true,redactToolErrors:false},
    {responseMessageId:'reply',track:true,originalMessages:[]},{responseMessageId:'reply',track:true,originalMessages:[user,earlier]},
    {responseMessageId:'',track:true},
  ];
  const entries = ['direct','stream','response','pipe'];
  runs.forEach((run,at)=>settings.forEach((options,index)=>{
    for (const [turn,messages] of [[user],[user,earlier]].entries()) {
      cases.push({what:'agent-stream',entry:entries[(at+index+turn)%4],legacy:index%2 === 1,messages,settings:options,...run});
    }
  }));
  for (const entry of ['direct','stream']) for (const run of [runs[0],runs[1],runs[3],runs[4],runs[7]]) for (const cancelAfter of [1,2,3,4,5,6,7,8,9]) {
    cases.push({what:'agent-stream',entry,messages:[user],settings:{responseMessageId:'reply',track:true},cancelAfter,...run});
  }
  // The caller aborts the first or the second request.
  const cut = {...sse([]),abort:true}, part = rows => ({...cut,body:rows.map(row=>'data: '+JSON.stringify(row)+'\n\n').join('')});
  for (const entry of entries) for (const settings of [{responseMessageId:'reply',track:true},{track:true,custom:true},{sendStart:false,metadata:'all'},{responseMessageId:'reply',track:true,sendFinish:false}])
    for (const replies of [[part([])],[part([delta({content:'Hel'})])],[part([delta({content:'use'}),delta(work('c1'))])],[called('c1'),part([])],[called('c1'),part([delta({content:'Hel'}),delta({content:'lo'})])]]) {
      cases.push({what:'agent-stream',entry,messages:[user],settings,provider:'chat',tools:['work'],replies});
    }
  return cases;
}

// Whole histories with parts that the provider prompt must carry or drop.
function contentCases() {
  const cases = [], say = (text,extra={}) => ({type:'text',text,...extra}), data = (type,value,extra={}) => ({type:'data-'+type,data:value,...extra});
  const file = (mediaType,url,extra={}) => ({type:'file',mediaType,url,...extra}), png = 'data:image/png;base64,iVBORw0KGgo=';
  const done = {type:'tool-work',toolCallId:'c1',state:'output-available',input:{city:'Rome'},output:{found:true}};
  const turn = (id,...parts) => ({id,role:'assistant',parts});
  const lists = [
    [{id:'u',role:'user',parts:[say('a'),say('b')]}],[{id:'u',role:'user',parts:[say('')]}],[{id:'s',role:'system',parts:[say('be'),say(' kind')]},user],
    [{id:'u',role:'user',parts:[data('x',{name:'n'})]}],[{id:'u',role:'user',parts:[say('a'),data('x',{name:'n'}),data('skip',1),say('b')]}],[{id:'u',role:'user',parts:[data('skip',1)]}],
    [{id:'u',role:'user',parts:[say('see'),file('image/png',png)]}],[{id:'u',role:'user',parts:[file('image/png','https://example.invalid/a/../b.png',{filename:'f'})]}],
    [{id:'u',role:'user',parts:[file('image/png','nowhere')]}],[{id:'u',role:'user',parts:[file('text/plain','data:text/plain;base64,SGk=')]}],
    [user,turn('a',say('one'),{type:'reasoning',text:'why'},say('two')),{...user,id:'v'}],[user,turn('a',data('x',{name:'n'}),say('one')),{...user,id:'v'}],[user,turn('a',data('x',{name:'n'}))],
    [user,turn('a',{type:'source-url',sourceId:'s',url:'u'},say('one')),{...user,id:'v'}],[user,turn('a',{type:'custom',kind:'a.b'},say('one'))],[user,turn('a')],[user,turn('a'),{...user,id:'v'}],
    [user,turn('a',{type:'step-start'},done,{type:'step-start'},say('found'),{type:'steering-message',id:'n',parts:[say('go on'),file('image/png',png)]},{type:'step-start'},say('ok'))],
    [user,turn('a',{type:'step-start'},{...done,toolCallId:'c1'},{...done,toolCallId:'c2',output:'text'},{type:'step-start'},{...done,toolCallId:'c3'},{type:'step-start'},say('ok'))],
    [user,{...user,id:'v'},turn('a',say('x')),turn('b',say('y')),{...user,id:'w'}],[turn('a',say('first')),user],
  ];
  // Claude reports calls that are still running. Their results arrive in a later step.
  const busy = id => ({type:'tool-result',toolCallId:id,toolName:'work',output:{type:'text',value:'work ('+id+') is still running.'},providerOptions:{anthropic:{status:'running'}}});
  const step = (...ids) => ({type:'step-start',runningToolResults:ids.map(busy)});
  const late = (...ids) => ({type:'step-start',lateToolCallIds:ids});
  const claude = [[user,turn('a',step('c1'),done)],[user,turn('a',step('c1','c2'),done,{...done,toolCallId:'c2'})],
    [user,turn('a',step('c1'),done,{type:'step-start'},say('ok'))],[user,turn('a',step('c1'),done,late('c1'),say('ok'))],
    [user,turn('a',step('c1'),done),{...user,id:'v'}],[user,turn('a',step('c1'),done,{type:'step-start'},say('ok')),{...user,id:'v'}],
    [user,turn('a',step('c1','c2'),done,{...done,toolCallId:'c2'},late('c2'),say('one'),late('c1'),say('two')),{...user,id:'v'}],
    [user,turn('a',step('c1'),done,{type:'step-start'},{...done,toolCallId:'c2'},late('c1'),say('ok')),{...user,id:'v'}]];
  for (const messages of [...lists,...claude]) for (const convertData of [false,true]) for (const [entry,provider] of [['stream','chat'],['response','compatible'],['pipe','anthropic'],...(convertData ? [] : [['direct','anthropic']])]) {
    // Another provider has no running status. A compatible model downloads images, which needs a network.
    if (claude.includes(messages) && provider !== 'anthropic') continue;
    if (provider === 'compatible' && JSON.stringify(messages).includes('https://example.invalid')) continue;
    cases.push({what:'agent-stream',entry,messages,convertData,settings:{responseMessageId:'reply',track:true},provider,...(claude.includes(messages) ? {model:'claude-new',tools:['work','wait']} : {tools:['work']}),bodies:true,replies:[provider === 'anthropic' ? claudeAnswer : answer]});
  }
  return cases;
}

// Saved tool calls of registered, dynamic, renamed and missing tools in every
// state. The reply, the validated history and the provider request must match.
export function agentHistoryCases(tools) {
  const cases = [], rome = {city:'Rome'}, id = 'a1';
  const states = [
    {state:'input-streaming'},{state:'input-streaming',rawInput:'{"ci'},{state:'input-available'},
    {state:'approval-requested',approval:{id}},
    {state:'approval-responded',approval:{id,approved:true}},{state:'approval-responded',approval:{id,approved:false,reason:'no'}},
    {state:'output-available',output:{found:true}},{state:'output-available',output:'text'},
    {state:'output-available',output:{found:true},preliminary:true},{state:'output-available',output:{found:true},approval:{id,approved:true}},
    {state:'output-available',output:{found:true},providerExecuted:true},
    {state:'output-error',errorText:'failed'},{state:'output-error',errorText:'failed',rawInput:'{"ci'},
    {state:'output-denied',approval:{id,approved:false}},
  ];
  const rebuilt = [
    {state:'output-available',output:{found:true},approval:{id,approved:true,inputSchemaInput:rome}},
    {state:'output-available',output:{found:true},approval:{id,approved:true,inputSchemaInput:{city:'Oslo'}}},
    {state:'output-error',errorText:'failed',approval:{id,approved:true,inputSchemaInput:{city:1}}},
    {state:'output-denied',approval:{id,approved:false,inputSchemaInput:{city:1}}},
  ];
  const forms = [];
  for (const name of ['work','live','plain','gone','']) {
    forms.push([name,{type:'tool-'+name}],...[{},{dynamic:true},{dynamic:false}].map(extra=>[name,{type:'dynamic-tool',toolName:name,...extra}]));
  }
  forms.forEach(([name,form],at)=>{
    const inputs = form.type === 'dynamic-tool' ? [{input:rome},{}] : [{input:rome},{input:{city:1}},{input:{}},{}];
    for (const [index,state] of [...states,...(form.type === 'dynamic-tool' ? [] : rebuilt)].entries()) for (const input of inputs) {
      const saved = {id:'m',role:'assistant',parts:[{type:'step-start'},{...form,toolCallId:'c1',...input,...state}]};
      for (const messages of [[user,saved],[user,saved,{...user,id:'u2'}]]) {
        cases.push({what:'agent-stream',entry:(at+index)%2 ? 'direct' : 'stream',messages,settings:{responseMessageId:'reply',track:true},
          provider:'chat',tools,bodies:true,replies:[answer]});
      }
    }
  });
  const part = extra => [{id:'m',role:'assistant',parts:[extra]}], call = {type:'tool-work',toolCallId:'c1',state:'output-available',input:rome,output:1};
  const lists = [[],[{id:'u',role:'user',parts:[]}],[{role:'user',parts:[]}],[{id:'u',role:'tool',parts:user.parts}],[{id:'u',role:'user'}],
    [{...user,metadata:{a:1}}],[{...user,extra:1}],[{id:'s',role:'system',parts:user.parts},user],part({type:'unknown'}),part({type:'text'}),
    part({type:'data-x',data:1}),part({...call,toolCallId:1}),part({...call,toolCallId:undefined}),part({...call,state:'other'}),
    part({...call,output:undefined}),part({...call,state:'output-error'}),part({...call,extra:1,title:'T',toolMetadata:{a:1}}),
    part({...call,callProviderMetadata:{openai:{itemId:'i'}}}),part({...call,type:'dynamic-tool'}),
    part({...call,approval:{id,approved:false}}),part({...call,state:'output-denied',approval:{id,approved:true}}),
    [user,...part(call),...part({...call,toolCallId:'c1'})],[user,{...earlier,id:''},{...user,id:'u2'}],[user,{...earlier,id:'u'}]];
  for (const messages of lists) for (const entry of ['direct','stream']) {
    cases.push({what:'agent-stream',entry,messages:plain(messages),settings:{responseMessageId:'reply',track:true},provider:'chat',tools,bodies:true,replies:[answer]});
  }
  return cases;
}

export async function testUIStreamOptions(compareAsync) {
  await compareAsync('ui-gaps',streamOptionCases(),sdkRun,project);
  await compareAsync('ui-gaps',contentCases(),sdkRun,project);
  for (const tools of [['work','live','plain'],[]]) await compareAsync('ui-gaps',agentHistoryCases(tools),sdkRun,project);
  // An agent that never had tools treats saved tool calls like one with an empty set.
  await compareAsync('ui-gaps',agentHistoryCases([]).filter((_,n)=>n%4 < 2).map(item=>({...item,noTools:true})),sdkRun,project);
}
