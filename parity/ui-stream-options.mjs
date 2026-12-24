// The UI message stream options of DirectChatTransport and the agent UI
// functions, run over the real providers with canned HTTP replies.
import * as ai from 'ai';
import {EventEmitter} from 'node:events';
import {z} from 'zod';
import {fixtureModel,ids} from './provider-http.mjs';

const plain = value => JSON.parse(JSON.stringify(value,(key,item)=>item instanceof Error ? {name:item.name,message:item.message} : item) ?? 'null');
const frames = text => text.split('\n\n').filter(Boolean).map(part=>{
  if (!part.startsWith('data: ')) throw Error(part);
  return part === 'data: [DONE]' ? '[DONE]' : JSON.parse(part.slice(6));
});

async function sdkRun(input) {
  const events = [];
  const record = (kind,event) => { events.push([kind,plain(event)]); };
  const bodies = [];
  let requests = 0;
  const model = fixtureModel(input.provider,ids[input.provider],async (_,init) => {
    bodies.push(JSON.parse(init.body));
    const reply = input.replies[requests++];
    if (!reply) throw Error('unexpected request');
    return new Response(reply.body,{status:reply.status ?? 200,headers:reply.headers});
  });
  const inputSchema = z.object({city:z.string()}).strict();
  const execute = async (_,{toolCallId}) => { if (toolCallId.startsWith('bad')) throw 'work failed'; return {found:true}; };
  const outputSchema = z.object({found:z.boolean()});
  const tools = Object.fromEntries((input.tools ?? []).map(name=>[name,(name === 'live' ? ai.dynamicTool : ai.tool)({inputSchema,execute,
    ...(name === 'plain' ? {outputSchema} : {})})]));
  const agent = new ai.ToolLoopAgent({model,tools,maxRetries:0,onError(){},
    toolApproval:({toolCall})=>toolCall.toolName === 'ask' ? {type:'user-approval'} : undefined});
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
  const step = input.entry === 'direct' ? (input.legacy ? 'onStepFinish' : 'onStepEnd') : 'onUIMessageStepEnd';
  if (track) {
    options[step] = event => record('step',event);
    options[input.legacy ? 'onFinish' : 'onEnd'] = event => record('end',event);
  }
  const abort = new AbortController();
  const collect = async stream => {
    const chunks = [], reader = stream.getReader();
    while (true) {
      const {done,value} = await reader.read();
      if (done) break;
      chunks.push(value);
      if (input.cancelAfter === chunks.length) { await reader.cancel(); return chunks; }
    }
    return [...chunks,'[DONE]'];
  };
  const previous = globalThis.AI_SDK_LOG_WARNINGS;
  globalThis.AI_SDK_LOG_WARNINGS = false;
  const result = {error:''};
  try {
    const call = {agent,uiMessages:input.messages,abortSignal:abort.signal,...options};
    if (input.entry === 'direct') {
      const client = new ai.DirectChatTransport({agent,...options});
      result.frames = await collect(await client.sendMessages({messages:input.messages}));
    } else if (input.entry === 'stream') result.frames = await collect(await ai.createAgentUIStream(call));
    else if (input.entry === 'response') result.frames = frames(await (await ai.createAgentUIStreamResponse(call)).text());
    else {
      let body = '';
      const response = Object.assign(new EventEmitter(),{destroyed:false,setHeaders(){},writeHead(){},flush(){},
        write(value){ body += Buffer.from(value).toString(); return true; },end(){ this.writableFinished = true; }});
      await ai.pipeAgentUIStreamToResponse({response,...call});
      result.frames = frames(body);
    }
  } catch (error) {
    if (error instanceof TypeError || error instanceof RangeError) throw error;
    result.frames = []; result.error = error.name; result.detail = error.message;
  } finally { globalThis.AI_SDK_LOG_WARNINGS = previous; }
  if (!input.bodies) delete result.detail;
  return {...result,events,requests,...(input.bodies ? {bodies,detail:result.detail ?? ''} : {})};
}

// Generated source, approval and text IDs are random in the SDK: number them
// in order of appearance, so that a wrong reference still differs.
const generated = /^aitxt-/;
function project(value) {
  const names = new Map();
  const rename = (item,path) => {
    if (Array.isArray(item)) return item.map(field=>rename(field,path));
    if (item === null || typeof item !== 'object') return item;
    return Object.fromEntries(Object.entries(item).map(([key,field])=>{
      const source = item.type === 'source-url' || item.type === 'source-document' || item.type === 'source';
      const approval = key === 'approvalId' || (key === 'id' && 'approved' in item) || (path === 'approval' && key === 'id');
      const kind = key === 'sourceId' || (source && key === 'id') ? 's' : approval ? 'a' : key === 'id' && generated.test(field) ? 't' : '';
      if (!kind || typeof field !== 'string') return [key,rename(field,key)];
      if (!names.has(field)) names.set(field,kind+names.size);
      return [key,names.get(field)];
    }));
  };
  const list = value.frames.flatMap(frame=>typeof frame === 'string' && frame !== '[DONE]' ? frames(frame) : [frame]);
  // An SDK Error is compared by name and message; Blood also lists its fields.
  const events = value.events.map(([kind,event])=>{
    const error = event.outcome?.error;
    return [kind,error?.name && error.message !== undefined ? {...event,outcome:{...event.outcome,error:{name:error.name,message:error.message}}} : event];
  });
  // A schema library words its own reason. The place and the value must match.
  const extra = value.detail === undefined ? {} : {detail:value.detail.split('\nError message:')[0]};
  return rename({...value,...extra,events,frames:list});
}

const sse = rows => ({headers:{'content-type':'text/event-stream'},body:rows.map(row=>'data: '+JSON.stringify(row)+'\n\n').join('')+'data: [DONE]\n\n'});
const delta = (fields,finish_reason=null) => ({id:'r',created:1,model:'test',choices:[{index:0,delta:fields,finish_reason}]});
const usage = {id:'r',created:1,model:'test',choices:[],usage:{prompt_tokens:3,completion_tokens:2,total_tokens:5}};
const work = (id,name='work',args='{"city":"Rome"}') => ({tool_calls:[{index:0,id,type:'function',function:{name,arguments:args}}]});
const answer = sse([delta({content:'Hel'}),delta({content:'lo'}),delta({},'stop'),usage]);
const thinking = sse([delta({reasoning_content:'hmm'}),delta({content:'ok'}),delta({},'stop'),usage]);
const cited = sse([delta({content:'see'}),delta({annotations:[{type:'url_citation',url_citation:{url:'https://example.invalid/a',title:'A',start_index:0,end_index:3}}]}),delta({},'stop'),usage]);
const called = (...args) => sse([delta({content:'use'}),delta(work(...args)),delta({},'tool_calls'),usage]);
const user = {id:'u',role:'user',parts:[{type:'text',text:'Hi'}]};
const earlier = {id:'prev',role:'assistant',metadata:{old:1},parts:[{type:'text',text:'old',state:'done'}]};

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
  for (const name of ['work','live','plain','gone']) {
    forms.push([name,{type:'tool-'+name}],...[{},{dynamic:true},{dynamic:false}].map(extra=>[name,{type:'dynamic-tool',toolName:name,...extra}]));
  }
  // Left out: Blood refuses an approved call of a missing tool with InvalidTool
  // and validates an approved call without input as null instead of undefined.
  const open = (state,name,input) => state.approval?.approved && state.state === 'approval-responded' && (!tools.includes(name) || !('input' in input));
  forms.forEach(([name,form],at)=>{
    const inputs = form.type === 'dynamic-tool' ? [{input:rome},{}] : [{input:rome},{input:{city:1}},{input:{}},{}];
    for (const [index,state] of [...states,...(form.type === 'dynamic-tool' ? [] : rebuilt)].entries()) for (const input of inputs) {
      if (form.type === 'dynamic-tool' && open(state,name,input)) continue;
      const saved = {id:'m',role:'assistant',parts:[{type:'step-start'},{...form,toolCallId:'c1',...input,...state}]};
      for (const messages of [[user,saved],[user,saved,{...user,id:'u2'}]]) {
        cases.push({what:'agent-stream',entry:(at+index)%2 ? 'direct' : 'stream',messages,settings:{responseMessageId:'reply',track:true},
          provider:'chat',tools,bodies:true,replies:[answer]});
      }
    }
  });
  // Left out: Blood refuses an empty tool name before the provider call.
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
  for (const tools of [['work','live','plain'],[]]) await compareAsync('ui-gaps',agentHistoryCases(tools),sdkRun,project);
}
