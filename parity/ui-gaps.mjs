import * as ai from 'ai';

// Error objects as Blood reports them. JSON.stringify would drop the message.
const plain = value => JSON.parse(JSON.stringify(value ?? null,(key,item)=>item instanceof Error
  ? {name:item.name,message:item.message,...item} : item));
const settle = async () => { for (let i=0;i<3;i++) await new Promise(resolve=>setImmediate(resolve)); };
const seen = error => 'seen ' + (typeof error === 'string' ? error : JSON.stringify(error));

// createUIMessageStream. Each action settles before the next one, so sources
// interleave in the listed order. Frames compare as JSON text.
async function sdkWriter(input) {
  const result = {frames:[],steps:[],end:null,failure:null};
  const returned = Promise.withResolvers(), sources = {};
  let writer;
  const act = action => {
    if (action.op === 'write') writer.write(structuredClone(action.chunk));
    else if (action.op === 'merge') writer.merge(new ReadableStream({start(c){ sources[action.id] = c; }}));
    else if (action.op === 'push') sources[action.id].enqueue(structuredClone(action.chunk));
    else if (action.op === 'close') sources[action.id].close();
    else if (action.op === 'fail') sources[action.id].error(action.error);
    else if (action.op === 'outcome') writer.setOutcome(action.outcome);
    else if (action.op === 'return') returned.resolve();
    else if (action.op === 'throw') returned.reject(action.error);
    else throw Error('unknown action ' + action.op);
  };
  const options = {generateId:()=>input.id ?? 'reply',execute:w=>{
    writer = w.writer;
    if (!input.sync) return returned.promise;
    for (const action of input.actions) {
      if (action.op === 'return') return;
      if (action.op === 'throw') throw action.error;
      act(action);
    }
  }};
  if ('originalMessages' in input) options.originalMessages = structuredClone(input.originalMessages);
  if (input.custom) options.onError = seen;
  if (input.track) {
    options[input.legacy ? 'onStepFinish' : 'onStepEnd'] = event => { result.steps.push(plain(event)); };
    options[input.legacy ? 'onFinish' : 'onEnd'] = event => { result.end = plain(event); };
  }
  const reader = ai.createUIMessageStream(options).getReader();
  const reading = (async()=>{
    try {
      while (true) {
        const {done,value} = await reader.read();
        if (done) break;
        result.frames.push(JSON.stringify(value));
      }
    } catch (error) { result.failure = plain(error); }
  })();
  await settle();
  for (const action of input.sync ? [] : input.actions) {
    if (action.op === 'cancel') await reader.cancel('gone'); else act(action);
    await settle();
  }
  await reading;
  return result;
}

// readUIMessageStream receives decoded chunks without a schema check.
async function sdkReadChunks(input) {
  const errors = [], snapshots = [];
  const stream = ai.readUIMessageStream({message:structuredClone(input.message),
    stream:ReadableStream.from(structuredClone(input.chunks)),onError:error=>errors.push(plain(error))});
  for await (const message of stream) snapshots.push(message);
  return {snapshots,errors};
}
import assert from 'node:assert/strict';

async function sdkToStream(input) {
  const settings = input.settings ?? {};
  const result = {ok:true,chunks:[],steps:[],warning:false,end:null};
  const previous = globalThis.AI_SDK_LOG_WARNINGS;
  globalThis.AI_SDK_LOG_WARNINGS = ({warnings}) => {
    if (warnings.some(w => w.message?.includes('error text sent to the UI'))) result.warning = true;
  };
  try {
    const options = {
      stream: new ReadableStream({start(c){
        for (const part of input.parts ?? []) c.enqueue(part);
        if (!settings.cancel) c.close();
      }}),
    };
    for (const key of ['tools','sendReasoning','sendSources','sendStart','sendFinish','redactToolErrors','originalMessages']) {
      if (Object.prototype.hasOwnProperty.call(settings,key)) options[key] = settings[key];
    }
    if (settings.metadata) options.messageMetadata = ({part}) => ({part:part.type});
    if (settings.custom) options.onError = () => 'masked';
    if (settings.responseMessageId !== undefined) options.generateMessageId = () => settings.responseMessageId;
    if (settings.track) {
      if (settings.legacy) {
        options.onStepFinish = event => { result.steps.push(JSON.parse(JSON.stringify(event))); };
        options.onFinish = event => { result.end = JSON.parse(JSON.stringify(event)); };
      } else {
        options.onStepEnd = event => { result.steps.push(JSON.parse(JSON.stringify(event))); };
        options.onEnd = event => { result.end = JSON.parse(JSON.stringify(event)); };
      }
    }
    const reader = ai.toUIMessageStream(options).getReader();
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      result.chunks.push(value);
      if (settings.cancel) { await reader.cancel(); break; }
    }
  } finally {
    globalThis.AI_SDK_LOG_WARNINGS = previous;
  }
  return JSON.parse(JSON.stringify(result));
}

async function sdkResponseBody(input) {
  const options = {
    stream: ReadableStream.from(input.chunks ?? []),
    status: input.status,
    statusText: input.statusText,
    headers: input.headers,
    keepAliveMs: input.keepAliveMs,
  };
  const response = ai.createUIMessageStreamResponse(options);
  const body = await response.text();
  return {ok:true,headers:Object.fromEntries(response.headers),body};
}

async function sdkChatFetch(input) {
  const {
    api='/api/chat',baseBody,baseHeaders,credentials,headers,body,metadata,messages=[],
    id='test',messageId,trigger='submit-message',reconnect=false,text=false,prepared,
    status=200,present=true,errorBody='',useClient=false,
  } = input;
  let trace;
  const fetch = async (url, options) => {
    trace = {
      url: url.startsWith('{') ? JSON.parse(url) : url,
      method: options.method,
      credentials: options.credentials,
      body: options.body !== undefined ? JSON.parse(options.body) : undefined,
      ...(input.raw && options.body !== undefined ? {raw:options.body} : {}),
      headers: [...new Headers(options.headers)].map(([k,v])=>k+': '+v),
    };
    const empty = !present || [204,205,304].includes(status);
    return new Response(empty ? null : status >= 300 ? errorBody : '', {status});
  };
  const prepare = async context => {
    if (prepared === 'echo') return reconnect ? {api:JSON.stringify(context)} : {body:context};
    return prepared;
  };
  const Transport = text ? ai.TextStreamChatTransport : ai.DefaultChatTransport;
  const options = {
    api, fetch, resumeStreamIsReplay: input.replay,
    prepareSendMessagesRequest: prepare, prepareReconnectToStreamRequest: prepare,
  };
  if (useClient) {
    options.body = input.baseBody;
    options.headers = input.baseHeaders;
    options.credentials = input.credentials;
  } else {
    options.body = () => input.baseBody;
    options.headers = () => input.baseHeaders;
    options.credentials = () => input.credentials;
  }
  const transport = new Transport(options);
  const requestOptions = {chatId:id, body, headers, metadata, messages, trigger};
  if (Object.prototype.hasOwnProperty.call(input, 'messageId')) requestOptions.messageId = messageId;
  try {
    const stream = reconnect
      ? await transport.reconnectToStream(requestOptions)
      : await transport.sendMessages(requestOptions);
    if (stream) await Array.fromAsync(stream);
    return {...trace, active: stream !== null, replay: transport.resumeStreamIsReplay};
  } catch (error) {
    if (!['AI_APICallError','AI_EmptyResponseBodyError','AI_InvalidArgumentError'].includes(error.name)) throw error;
    return {...error,message:error.message};
  }
}

// AbstractChat over a custom transport. Each row holds the state after an
// action and the callbacks it caused. Chunks without a live response are not sent.
async function sdkChatSession(input) {
  let controller, events = [], rejected = false;
  const state = {
    status:'ready', error:undefined, messages:structuredClone(input.messages ?? []),
    pushMessage(m){ this.messages.push(m); },
    popMessage(){ this.messages.pop(); },
    replaceMessage(i,m){ this.messages[i]=m; },
    snapshot:x=>structuredClone(x),
  };
  const chat = new ai.AbstractChat({id:'chat',state,generateId:()=>'fallback',
    transport:{sendMessages:async()=>new ReadableStream({start(c){ controller = c; }})},
    onFinish:event=>{ events.push(plain(event)); },
    onError:error=>{ events.push({error:plain(error)}); }});
  const start = operation => { operation.catch(error=>{
    if (error.name !== 'AI_InvalidArgumentError') throw error;
    rejected = true;
  }); };
  const rows = [];
  for (const action of input.actions) {
    const kind = action.kind, live = ['submitted','streaming'].includes(chat.status);
    if (kind === 'send' || kind === 'edit') start(chat.sendMessage(structuredClone(action.message)));
    else if (kind === 'continue') start(chat.sendMessage());
    else if (kind === 'regen') start(chat.regenerate('id' in action ? {messageId:action.id} : {}));
    else if (kind === 'stop') await chat.stop();
    else if (kind === 'clear') chat.clearError();
    else if (live && kind === 'chunk') controller.enqueue(structuredClone(action.chunk));
    else if (live && kind === 'finish') controller.close();
    else if (live && kind === 'disconnect') controller.error(new TypeError('network error'));
    await settle();
    rows.push(structuredClone({status:state.status,messages:state.messages,failure:plain(state.error),events,rejected}));
    events = []; rejected = false;
  }
  return rows;
}

class FakeWebSocket {
  static last;
  constructor(url,protocols){
    this.url=url; this.protocols=protocols; this.readyState=0; this.sent=[];
    FakeWebSocket.last=this;
    queueMicrotask(()=>{ this.readyState=1; this.onopen?.({}); });
  }
  send(data){ this.sent.push(JSON.parse(data)); }
  close(){ this.readyState=3; }
}

async function sdkWsSession(input) {
  const transport = new ai.WebSocketChatTransport({url:'ws://127.0.0.1:1/socket',webSocket:FakeWebSocket});
  const stream = await transport.sendMessages({chatId:'chat',trigger:'submit-message',messages:[
    {id:'u',role:'user',parts:[{type:'text',text:'Hi'}]}]});
  const socket = FakeWebSocket.last;
  const requestId = socket.sent[0].requestId;
  const replaceId = value => JSON.parse(JSON.stringify(value,(key,item)=>key==='requestId'&&item==='r'?requestId:item));
  const snapshots = [];
  let failed = false;
  const consumer = (async()=>{
    try {
      for await (const message of ai.readUIMessageStream({stream,terminateOnError:true})) snapshots.push(message);
    } catch { failed = true; }
  })();
  for (const frame of input.frames) {
    socket.onmessage?.({data:JSON.stringify(replaceId(frame))});
    await new Promise(resolve=>setImmediate(resolve));
  }
  await Promise.race([consumer,new Promise(resolve=>setTimeout(resolve,100))]);
  return {failed,snapshots};
}

function projectWsSession(value) {
  if (value.events) {
    return {failed:value.ok===false,
      snapshots:value.events.filter(event=>event.snapshot!=null).map(event=>event.snapshot)};
  }
  return {failed:value.failed,snapshots:value.snapshots};
}

function writerCases() {
  const cases = [], w = chunk => ({op:'write',chunk}), push = (id,chunk) => ({op:'push',id,chunk});
  const done = {op:'return'}, meta = {p:{a:1}};
  const reply = [{type:'start'},{type:'start-step'},{type:'text-start',id:'t'},{type:'text-delta',id:'t',delta:'hi'},
    {type:'text-end',id:'t'},{type:'finish-step'},{type:'finish',finishReason:'stop'}];
  const user = {id:'u',role:'user',parts:[{type:'text',text:'Hi'}]};
  const saved = {id:'a',role:'assistant',metadata:{k:{x:1}},parts:[{type:'text',text:'old'}]};
  const histories = [undefined,[],[user],[user,saved],[saved,user],[user,{...saved,id:''}],
    [user,{role:'assistant',parts:[]}],[user,{...saved,id:null}]];
  // IDs, history and callback payloads.
  for (const track of [false,true]) for (const originalMessages of histories) {
    const base = {what:'writer',track,...(originalMessages ? {originalMessages} : {})};
    for (const start of [{type:'start'},{type:'start',messageId:null,messageMetadata:{k:{y:2}}},{type:'start',messageId:'b'},
      {type:'start',messageId:''},{type:'start',messageId:'a',extra:1}])
      cases.push({...base,actions:[w(start),...reply.slice(1).map(w),done]});
    cases.push({...base,id:'',legacy:true,actions:[...reply.map(w),done]});
    cases.push({...base,actions:[done]},{...base,sync:true,actions:[done]});
    cases.push({...base,sync:true,actions:[...reply.map(w),done]});
  }
  if (cases.some(item=>item.originalMessages===null)) throw Error('null history throws inside the SDK callback');
  // Failures of the application and of merged streams, before and after output.
  const errors = ['bad',{code:1},['x'],null,0,''];
  for (const track of [false,true]) for (const custom of [false,true]) {
    const base = {what:'writer',track,custom,originalMessages:[user]};
    for (const error of errors) {
      for (const sync of [false,true]) for (const count of [0,4,7])
        cases.push({...base,sync,actions:[...reply.slice(0,count).map(w),{op:'throw',error}]});
      const merge = {op:'merge',id:'m'};
      cases.push({...base,actions:[w(reply[0]),merge,push('m',reply[1]),{op:'fail',id:'m',error},w(reply[2]),done,w(reply[3])]});
      cases.push({...base,actions:[merge,done,push('m',reply[0]),{op:'fail',id:'m',error},w(reply[1])]});
      cases.push({...base,actions:[merge,{op:'throw',error},push('m',reply[0]),push('m',reply[1]),{op:'close',id:'m'}]});
      cases.push({...base,actions:[merge,{op:'merge',id:'n'},{op:'fail',id:'m',error:'first'},push('n',reply[0]),
        {op:'fail',id:'n',error},done]});
    }
  }
  // Merges that outlive the application callback, late merges and writes.
  const two = [{op:'merge',id:'m'},{op:'merge',id:'n'}];
  for (const track of [false,true]) {
    const base = {what:'writer',track,originalMessages:[user]};
    cases.push({...base,actions:[w(reply[0]),...two,push('m',{type:'text-start',id:'1'}),push('n',{type:'text-start',id:'2'}),
      push('m',{type:'text-delta',id:'1',delta:'a'}),w({type:'data-x',id:'d',data:1}),push('n',{type:'text-delta',id:'2',delta:'b'}),
      done,{op:'close',id:'m'},w({type:'data-x',id:'d',data:2}),push('n',{type:'text-end',id:'2'}),{op:'close',id:'n'},w(reply[6])]});
    cases.push({...base,actions:[{op:'merge',id:'m'},done,{op:'merge',id:'n'},{op:'close',id:'m'},push('n',reply[0]),{op:'close',id:'n'}]});
    cases.push({...base,actions:[w(reply[0]),w({...reply[0],messageId:'x'}),w(reply[2]),w({type:'start',messageId:'y'}),...reply.slice(3).map(w),done]});
    cases.push({...base,actions:[...reply.slice(0,5).map(w),{type:'reset-step'},reply[2],reply[6]].map(item=>item.op ? item : w(item)).concat(done)});
    // The client cancels before, during and after output.
    for (const count of [0,3,7]) for (const declared of [undefined,{status:'completed'},{status:'aborted'}])
      cases.push({...base,actions:[...reply.slice(0,count).map(w),...(declared ? [{op:'outcome',outcome:declared}] : []),{op:'cancel'}]});
    cases.push({...base,actions:[{op:'merge',id:'m'},push('m',reply[0]),{op:'cancel'}]});
    cases.push({...base,actions:[w(reply[0]),w({type:'abort'}),{op:'cancel'}]});
  }
  // Declared outcomes, aborts and error chunks.
  const outcomes = [{status:'unknown'},{status:'completed'},{status:'aborted'},{status:'failed',error:'x'},{status:'failed',error:{a:1}}];
  for (const first of outcomes) {
    const base = {what:'writer',track:true,custom:true}, set = outcome => ({op:'outcome',outcome});
    for (const second of outcomes) cases.push({...base,actions:[w(reply[0]),set(first),set(second),done]});
    for (const chunk of [{type:'abort'},{type:'abort',reason:'stopped'},{type:'error',errorText:'shown'},{type:'finish',finishReason:'error'}])
      cases.push({...base,actions:[w(reply[0]),w(chunk),set(first),done]});
    cases.push({...base,actions:[set(first),{op:'throw',error:'late'}]});
  }
  // A tracked stream fails on chunks for unknown parts. An untracked one forwards them.
  for (const track of [false,true]) for (const chunk of [{type:'text-delta',id:'z',delta:'x'},{type:'text-end',id:'z'},
    {type:'reasoning-delta',id:'z',delta:'x'},{type:'reasoning-end',id:'z'},{type:'tool-input-delta',toolCallId:'z',inputTextDelta:'x'},
    {type:'tool-output-available',toolCallId:'z',output:1},{type:'tool-output-error',toolCallId:'z',errorText:'e'},
    {type:'tool-output-denied',toolCallId:'z'},{type:'tool-approval-request',toolCallId:'z',approvalId:'p'},
    {type:'tool-approval-response',approvalId:'p',approved:true},{type:'future',x:1},{type:'tool-future',toolCallId:'z'}]) {
    const base = {what:'writer',track,custom:true,originalMessages:[user]};
    cases.push({...base,actions:[w(reply[0]),w(reply[2]),w(chunk),w(reply[3]),done]});
    cases.push({...base,actions:[w(reply[0]),{op:'outcome',outcome:{status:'completed'}},w(chunk),{op:'throw',error:'later'}]});
  }
  // Null options written by the application.
  for (const chunk of nullChunks(meta)) cases.push({what:'writer',track:true,actions:[w(reply[0]),...chunk.map(w),done]});
  return cases;
}

// Sequences where an option is null, missing or repeated.
function nullChunks(meta) {
  const sets = [];
  for (const kind of ['text','reasoning']) for (const first of [undefined,null,meta]) for (const second of [undefined,null,{q:{b:2}}])
    sets.push([{type:kind+'-start',id:'t',providerMetadata:first},{type:kind+'-delta',id:'t',delta:'x',providerMetadata:second},
      {type:kind+'-end',id:'t',providerMetadata:second,citations:null}]);
  sets.push([{type:'text-start',id:'t'},{type:'text-end',id:'t',citations:[]}]);
  for (const value of [null,undefined,'f.txt']) sets.push([{type:'file',mediaType:'m',url:'u',filename:value,providerMetadata:null}],
    [{type:'reasoning-file',mediaType:'m',url:'u',filename:value,providerMetadata:meta}],
    [{type:'source-url',sourceId:'s',url:'u',title:value,providerMetadata:null}],
    [{type:'source-document',sourceId:'s',mediaType:'m',title:'t',filename:value,providerMetadata:null}],
    [{type:'custom',kind:'k',providerMetadata:value === 'f.txt' ? meta : value}]);
  for (const id of [null,undefined,'','d']) for (const transient of [null,false,true])
    sets.push([{type:'data-x',id,data:1,transient},{type:'data-x',id,data:2},{type:'data-y',id,data:null}]);
  for (const finishReason of [null,undefined,'length']) sets.push([{type:'finish',finishReason:'stop'},{type:'finish',finishReason}]);
  // The SDK crashes when an object follows a string or number, so that order is not compared.
  for (const value of [null,{k:1},[1]]) sets.push([{type:'message-metadata',messageMetadata:value},{type:'finish',messageMetadata:{k:{z:1}}}]);
  for (const value of [null,{k:1},'x',0,[1]]) sets.push([{type:'finish',messageMetadata:{k:{z:1}}},{type:'message-metadata',messageMetadata:value}]);
  sets.push([{type:'start-step'},{type:'finish-step',runningToolResults:null,lateToolCallIds:null}],
    [{type:'start-step'},{type:'finish-step',lateToolCallIds:[]}],[{type:'finish-step',lateToolCallIds:['c']}]);
  const call = {toolCallId:'c',toolName:'run'};
  for (const dynamic of [undefined,true]) for (const value of [null,undefined,'set']) {
    const extra = {providerExecuted:value === 'set' ? true : value,title:value,toolMetadata:value === 'set' ? {t:1} : value,
      providerMetadata:value === 'set' ? meta : value};
    const start = {type:'tool-input-start',...call,dynamic,inputEncoding:value === 'set' ? 'text' : value,providerExecuted:true,title:'T',
      toolMetadata:{s:1},providerMetadata:{old:{c:1}}};
    const input = {type:'tool-input-available',...call,dynamic,input:{a:1}};
    for (const setup of [[],[start,{type:'tool-input-delta',toolCallId:'c',inputTextDelta:'{"a":'}]]) {
      sets.push([...setup,{...input,...extra}]);
      sets.push([...setup,{type:'tool-input-error',...call,dynamic,input:null,errorText:'e',...extra}]);
      sets.push([...setup,input,{type:'tool-output-available',toolCallId:'c',output:null,preliminary:value === 'set' ? true : value,...extra},
        {type:'tool-output-available',toolCallId:'c',output:2}]);
      sets.push([...setup,input,{type:'tool-output-error',toolCallId:'c',errorText:'e',...extra}]);
      const request = {type:'tool-approval-request',toolCallId:'c',approvalId:'p',reason:value,signature:value,isAutomatic:extra.providerExecuted,
        approvalDescriptor:value === 'set' ? {type:'x'} : value,inputSchemaInput:null};
      for (const approved of [true,false]) sets.push([...setup,input,request,{type:'tool-approval-response',approvalId:'p',approved,reason:value,
        providerExecuted:extra.providerExecuted,providerMetadata:extra.providerMetadata},{type:'tool-output-denied',toolCallId:'c'}]);
    }
  }
  return sets;
}

function readerCases() {
  const cases = [], message = {id:'m',role:'assistant',metadata:{a:1},parts:[{type:'text',text:'old',state:'done'},{type:'data-x',id:'d',data:0},{type:'data-x',id:null,data:9}]};
  for (const chunks of nullChunks({p:{a:1}})) for (const start of [[],[{type:'start',messageId:null}],[{type:'start',messageId:'other'}]])
    cases.push({what:'read',message:start.length ? message : undefined,chunks:[...start,...chunks]});
  for (const chunk of [{type:'future'},{type:'tool-future',toolCallId:'c'},{type:'error',errorText:'e'},{type:'abort'},{type:'text-delta',id:'z',delta:'x'},
    {type:'tool-output-denied',toolCallId:'z'},{type:'data-',data:1},{type:'data'},{type:'tool'}])
    cases.push({what:'read',chunks:[{type:'start',messageId:'m'},chunk,{type:'text-start',id:'t'}]});
  return cases;
}

function sessionCases(user,assistant,reply) {
  const cases = [], chunk = value => ({kind:'chunk',chunk:value}), send = {kind:'send',message:user};
  const add = (actions,messages=[]) => cases.push({what:'chat-session',messages,actions});
  const start = reply[0], ends = ['finish','stop','disconnect'].map(kind=>({kind}));
  const answered = {...assistant,parts:[{type:'tool-run',toolCallId:'c',state:'approval-responded',input:{},approval:{id:'p',approved:true}}]};
  // Every way to end a response, after each chunk of a reply.
  for (const end of ends) for (let i=0;i<=reply.length;i++) {
    add([send,...reply.slice(0,i).map(chunk),end,{kind:'clear'},{kind:'send',message:{...user,id:'u2'}},chunk(start),{kind:'finish'}]);
    add([{kind:'regen'},...reply.slice(0,i).map(chunk),end],[user,assistant]);
  }
  // Chunks that a custom transport may produce.
  const call = {type:'tool-input-available',toolCallId:'c',toolName:'run',input:{}};
  for (const first of [undefined,start,{type:'start'},{type:'start',messageId:null},{type:'start',messageMetadata:{a:1}},{type:'start',messageId:''}])
    for (const extra of [[],[{type:'future',x:1}],[{type:'tool-future',toolCallId:'c'}],[{type:'error',errorText:'boom'}],[{type:'error',errorText:''}],
      [{type:'abort',reason:'stopped'}],[{type:'message-metadata',messageMetadata:{b:2}},{type:'message-metadata',messageMetadata:null}],
      [{type:'text-delta',id:'z',delta:'x'}],[{type:'tool-output-available',toolCallId:'z',output:1}],[{type:'tool-approval-response',approvalId:'z',approved:true}],
      [call,{...call,toolCallId:'d',providerExecuted:'yes'}],[{type:'data-x',data:1,transient:true},{type:'data-x',id:null,data:2}],
      [{type:'text-start',id:'t'},{type:'start',messageId:'renamed'},{type:'text-delta',id:'t',delta:'x'}],
      [{type:'finish',finishReason:null}],[{type:'finish',finishReason:'interrupted'}],[{type:'finish',finishReason:'length',messageMetadata:{z:1}}]])
      add([send,...(first ? [first] : []),...extra,{type:'text-start',id:'late'}].map(item=>item.kind ? item : chunk(item)).concat({kind:'finish'}));
  // Edits, regeneration and continuation, including unknown targets.
  const edited = {role:'user',parts:[{type:'text',text:'Edited'}]}, history = [user,assistant,{...user,id:'u2'},{...assistant,id:'r2'}];
  for (const messages of [history,[user],[assistant]]) {
    for (const [id,messageId] of [['u','u'],['new','u'],['u2','u2'],['x','missing'],['r','r'],['u','u2']])
      add([{kind:'edit',message:{...edited,id,messageId}},chunk(start),{kind:'finish'}],messages);
    for (const id of [undefined,null,'u','r','u2','r2','missing',''])
      add([id === undefined ? {kind:'regen'} : {kind:'regen',id},chunk(start),{kind:'finish'}],messages);
    add([{kind:'continue'},chunk({type:'text-start',id:'t'}),{kind:'finish'}],messages);
  }
  add([{kind:'regen'}]); add([{kind:'regen',id:'r'}]); add([{kind:'stop'}]); add([{kind:'clear'},{kind:'stop'}],history);
  for (const messages of [[user,answered],[user,answered,{...user,id:'u2'}]]) for (const end of ends)
    add([{kind:'continue'},chunk({type:'tool-output-available',toolCallId:'c',output:1}),end],messages);
  // Errors before output, retries after an error and a stop twice.
  add([send,chunk({type:'error',errorText:'a'}),{kind:'regen'},...reply.map(chunk),{kind:'finish'}]);
  add([send,chunk({type:'error',errorText:'a'}),{kind:'stop'},{kind:'clear'},{kind:'clear'}]);
  add([send,{kind:'stop'},{kind:'stop'},{kind:'regen'},chunk(start),{kind:'disconnect'},{kind:'stop'}]);
  return cases;
}

export async function testUIGaps(compare, compareAsync) {
  // Group 1: toUIMessageStream / createUIMessageStream edges.
  const start = {type:'start'}, step = {type:'start-step'}, done = {type:'finish-step'};
  const finish = {type:'finish',finishReason:'stop'};
  const textStart = {type:'text-start',id:'t'};
  const textEnd = {type:'text-end',id:'t'};
  const cases = [];
  for (const originalMessages of [undefined,null,[],[{id:'a',role:'assistant',parts:[]}],
    [{id:'a',role:'user',parts:[]}],[{role:'assistant',parts:[]}],
    [{id:null,role:'assistant',parts:[]}],[{id:'',role:'assistant',parts:[]}]]) {
    for (const track of [false,true]) for (const responseMessageId of [undefined,'','reply']) {
      if (originalMessages === null && track) continue;
      const settings = {track};
      if (originalMessages !== undefined) settings.originalMessages = originalMessages;
      if (responseMessageId !== undefined) settings.responseMessageId = responseMessageId;
      cases.push({what:'to-stream',settings,parts:[start,step,textStart,done,finish]});
    }
  }
  for (const track of [false,true]) {
    cases.push({what:'to-stream',settings:{track,legacy:true},parts:[start,step,textStart,done,finish]});
    cases.push({what:'to-stream',settings:{track,metadata:true},parts:[start,step,textStart,done,finish]});
    cases.push({what:'to-stream',settings:{track,custom:true,redactToolErrors:false},
      parts:[start,step,{type:'error',error:'secret'},done,finish]});
  }
  for (const error of [undefined,null,'',0,false,{a:1}]) {
    cases.push({what:'to-stream',settings:{track:false},
      parts:[start,step,textStart,{type:'error',error},done,finish]});
  }
  for (const parts of [
    [start,step,textStart,done,finish,{type:'abort',reason:'x'}],
    [start,step,textStart,{type:'abort'},finish],
    [start,step,textStart,{type:'error',error:'one'},{type:'abort'},finish],
    [start,step,textStart,finish,{type:'error',error:'late'}],
    [start,step,textStart,done,{type:'abort',reason:'stopped'}],
    [start,textStart,textEnd,done,done,finish],
    [start,finish,step,textStart,done],
  ]) cases.push({what:'to-stream',settings:{track:true},parts});
  const calls = {type:'tool-call',toolCallId:'c',toolName:'run',input:{},invalid:true,error:'bad'};
  for (const providerExecuted of [undefined,true,false,'yes',1,0,null]) {
    const failure = {type:'tool-error',toolCallId:'c',providerExecuted,error:'bad'};
    const call = {...calls,providerExecuted};
    cases.push({what:'to-stream',settings:{track:true},
      parts:[start,step,call,failure,done,step,{type:'reasoning-start',id:'r'},done,finish]});
  }
  cases.push({what:'to-stream',settings:{track:true,originalMessages:[{id:'a',role:'assistant',parts:[{type:'text',text:'old'}]}]},
    parts:[start,step,textStart,{type:'text-delta',id:'t',text:'hi'},textEnd,done,finish]});
  await compareAsync('ui-gaps',cases,sdkToStream);

  await compareAsync('ui-gaps',writerCases(),sdkWriter);
  await compareAsync('ui-gaps',readerCases(),sdkReadChunks);

  // createUIMessageStreamResponse / response body.
  const responseChunks = [
    {type:'start',messageId:'m'},{type:'start-step'},
    {type:'text-start',id:'t'},{type:'text-delta',id:'t',delta:'hi "there"\n\u2028??'},
    {type:'text-end',id:'t'},{type:'finish-step'},{type:'finish',finishReason:'stop'},
  ];
  const responseCases = [];
  for (const chunks of [responseChunks,[], [{type:'data-x',data:{n:1,a:[1,2]}}], [{type:'error',errorText:'bad'}]]) {
    for (const init of [{},{status:201,statusText:'Created'},
      {status:401,headers:{'X-Test':'a','x-test':'b','Cache-Control':'no-store'}},
      {status:200,headers:[['X-List','a'],['x-list','b'],['Set-Cookie','a=1']]},
      {status:200,keepAliveMs:60000}]) {
      responseCases.push({what:'response-body',chunks,...init});
    }
  }
  await compareAsync('ui-gaps',responseCases,sdkResponseBody,value=>value);

  // Group 2: chat transport bodies, credentials, message IDs and header values.
  const baseChat = {
    api:'/chat/?mode=fast#here',baseBody:{old:true},baseHeaders:{'X-a':' first '},
    headers:[['X-B','two']],body:{data:{n:1}},messages:[
      {id:'u',role:'user',parts:[{type:'text',text:'Hi'}]}],
  };
  const fetchGaps = [];
  for (const useClient of [false,true]) {
    for (const submit of [
      {baseBody:'ab',body:'cd'},
      {baseBody:'',body:''},
      {baseBody:['x','y'],body:'z'},
      {baseBody:'é?',body:null},
      {baseBody:{a:1,messageId:'old'},body:{b:2},messageId:null},
      {baseBody:{a:1,messageId:'old'},body:{b:2}},
      {baseBody:{a:1},body:{b:2},messageId:''},
      {baseBody:{a:1},body:{b:2},messageId:'m'},
      {baseBody:{a:1},body:{b:2},credentials:null},
      {baseBody:{a:1},body:{b:2},credentials:'include'},
      {baseBody:{a:1},body:{b:2},baseHeaders:{x:1,y:false,z:['a',null],n:null}},
      {baseBody:{a:1},body:{b:2},baseHeaders:[['x',2],['y',null],['Z',true]]},
      {baseBody:{a:1},body:{b:2},baseHeaders:'hi'},
      {baseBody:{a:1},body:{b:2},headers:{x:3,y:[1,2],z:{a:1}}},
      {baseBody:{a:1},body:{b:2},headers:{'__proto__':'hidden',x:4}},
      {baseBody:{a:1},body:{b:2},credentials:null,prepared:{body:'px'}},
      ...['.','..','a/b','...'].flatMap(id=>[{id},{id,reconnect:true},{id,reconnect:true,prepared:{api:'/custom'}},{id,reconnect:true,prepared:{api:null}}]),
      ...[{status:204},{status:404},{status:500,errorBody:'gone'},{present:false}].flatMap(reply=>[reply,{...reply,reconnect:true}]),
      {prepared:{api:''}},{prepared:{}},{prepared:null},{prepared:{credentials:''}},{credentials:''},
      {baseHeaders:{'Content-Type':'text/x'}},{baseHeaders:{'content-type':null}},{prepared:{body:{},headers:{}}},{prepared:{headers:{'Content-Type':'a'}}},
    ]) {
      fetchGaps.push({what:'chat-fetch',useClient,...baseChat,...submit});
    }
    for (const prepared of [undefined,{body:'prepared'},{body:null},
      {api:'/custom',body:{p:1}},{headers:null},{headers:{'X-New':null,Y:' z '}},
      {headers:{a:5,b:['c','d'],c:null}},{headers:[['a',6],['b',null]]},
      {credentials:null},'echo']) {
      for (const credentials of [undefined,null,'omit']) {
        fetchGaps.push({what:'chat-fetch',useClient,reconnect:false,text:false,
          api:'/chat/?mode=fast#here',prepared,credentials,
          baseBody:'ab',baseHeaders:{x:1,y:null,z:true},
          headers:[['X-B',2]],body:'cd',metadata:{k:1},
          messages:[{id:'u',role:'user',parts:[{type:'text',text:'Hi'}]}]});
        fetchGaps.push({what:'chat-fetch',useClient,reconnect:true,text:false,
          api:'/chat/?mode=fast#here',prepared,credentials,
          baseBody:'ab',baseHeaders:{x:1,y:null,z:true},
          headers:[['X-B',2]],body:'cd',metadata:{k:1}});
      }
    }
  }
  for (const messageId of [null,'','u',undefined]) {
    const input = {what:'chat-fetch',useClient:true,...baseChat,body:{b:2},baseBody:{a:1}};
    if (messageId !== undefined) input.messageId = messageId;
    fetchGaps.push(input);
  }
  for (const baseBody of ['ab',{a:1}]) for (const body of ['cd',{b:2}]) {
    fetchGaps.push({what:'chat-fetch',useClient:false,...baseChat,baseBody,body,prepared:'echo',raw:true});
  }
  await compareAsync('ui-gaps',fetchGaps,sdkChatFetch);

  // Chat state transitions with custom transport chunks.
  const user = {id:'u',role:'user',parts:[{type:'text',text:'Hi'}]};
  const assistant = {id:'r',role:'assistant',parts:[{type:'text',text:'Old'}]};
  const startChunk = {type:'start',messageId:'r'};
  const textChunks = [
    startChunk,{type:'start-step'},{type:'text-start',id:'t'},
    {type:'text-delta',id:'t',delta:'new'},{type:'text-end',id:'t'},
    {type:'finish-step'},{type:'finish',finishReason:'stop'},
  ];
  await compareAsync('ui-gaps',sessionCases(user,assistant,textChunks),sdkChatSession);

  // Group 3: WebSocket client receiving and request validation.
  const chunkFrames = [
    {type:'start',requestId:'r'},
    {type:'chunk',requestId:'r',sequence:0,chunk:{type:'start',messageId:'m'}},
    {type:'chunk',requestId:'r',sequence:1,chunk:{type:'start-step'}},
    {type:'chunk',requestId:'r',sequence:2,chunk:{type:'text-start',id:'t'}},
    {type:'chunk',requestId:'r',sequence:3,chunk:{type:'text-delta',id:'t',delta:'hi'}},
    {type:'chunk',requestId:'r',sequence:4,chunk:{type:'text-end',id:'t'}},
    {type:'chunk',requestId:'r',sequence:5,chunk:{type:'finish-step'}},
    {type:'chunk',requestId:'r',sequence:6,chunk:{type:'finish',finishReason:'stop'}},
    {type:'end',requestId:'r'},
  ];
  const wsSessionCases = [
    {what:'ws-session',requestId:'r',frames:chunkFrames.slice(1)},
    {what:'ws-session',requestId:'r',frames:[
      chunkFrames[1],chunkFrames[2],chunkFrames[3],{type:'start',requestId:'r'},
      chunkFrames[4],chunkFrames[5],chunkFrames[6],chunkFrames[7],chunkFrames[8]]},
    {what:'ws-session',requestId:'r',frames:[
      ...chunkFrames,
      {type:'chunk',requestId:'r',sequence:7,chunk:{type:'text-delta',id:'t',delta:'late'}},
      {type:'start',requestId:'r'},{type:'end',requestId:'r'},
      {type:'error',requestId:'r',errorText:'late'},
      {type:'no-active',requestId:'r'},{type:'future',requestId:'r'},
      {type:'chunk',requestId:'r',sequence:8,chunk:{type:'text-delta',id:'t',delta:'more'}}]},
    {what:'ws-session',requestId:'r',frames:[
      {type:'start',requestId:'r'},
      {type:'chunk',requestId:'r',sequence:0,chunk:{type:'start',messageId:'m'}},
      {type:'chunk',requestId:'r',sequence:1,chunk:{type:'text-start',id:'t'}},
      {type:'no-active',requestId:'r'},
      {type:'chunk',requestId:'r',sequence:2,chunk:{type:'text-delta',id:'t',delta:'late'}}]},
    {what:'ws-session',requestId:'r',frames:[
      {type:'start',requestId:'r'},
      {type:'chunk',requestId:'r',sequence:0,chunk:{type:'start',messageId:5}},
      {type:'end',requestId:'r'}]},
    {what:'ws-session',requestId:'r',frames:[
      {type:'start',requestId:'r'},
      {type:'chunk',requestId:'r',sequence:-1,chunk:{type:'start'}}]},
    {what:'ws-session',requestId:'r',frames:[
      {type:'start',requestId:'r'},
      {type:'chunk',requestId:'r',sequence:1.5,chunk:{type:'start'}}]},
    {what:'ws-session',requestId:'r',frames:[
      {type:'start',requestId:'r'},
      {type:'chunk',requestId:'r',sequence:0,chunk:{type:'start',messageId:'m'}},
      {type:'chunk',requestId:'r',sequence:1,chunk:{type:'text-start',id:'t'}},
      {type:'chunk',requestId:'r',sequence:1,chunk:{type:'text-start',id:'t'}},
      {type:'chunk',requestId:'r',sequence:2,chunk:{type:'text-delta',id:'t',delta:'x'}},
      {type:'end',requestId:'r'}]},
    {what:'ws-session',requestId:'r',frames:[
      {type:'start',requestId:'r'},
      {type:'chunk',requestId:'r',sequence:0,chunk:{type:'start',messageId:'m'}},
      {type:'chunk',requestId:'r',sequence:2,chunk:{type:'text-start',id:'t'}},
      {type:'end',requestId:'r'}]},
    {what:'ws-session',requestId:'r',frames:[
      {type:'start',requestId:'r'},
      {type:'chunk',requestId:'r',sequence:0,chunk:{type:'start',messageId:'m'}},
      {type:'future',requestId:'r'},
      {type:'end',requestId:'r'}]},
    {what:'ws-session',requestId:'r',frames:[
      {type:'start',requestId:'r'},
      {type:'chunk',requestId:'r',sequence:0,chunk:{type:'start',messageId:'m'}},
      {type:'error',requestId:'r'},
      {type:'end',requestId:'r'}]},
  ];
  await compareAsync('ui-gaps',wsSessionCases,sdkWsSession,projectWsSession);

  const wsValid = [];
  const baseFrame = {type:'send',requestId:'r',id:'chat',trigger:'submit-message',headers:{},body:{},messages:[
    {id:'u',role:'user',parts:[{type:'text',text:'Hi'}]}]};
  for (const extra of [{metadata:null},{metadata:['x']},{messageId:null},{messageId:''},
    {headers:{x:'1',y:'2'}},{headers:{x:1}},{headers:{x:null}},{body:{a:[1,{b:2}]}},{body:[]},
    {messages:[]},{messages:[{id:'u',role:'assistant',parts:[]}]},
    {messages:[{id:'u',role:'user',parts:[]}]},
    {messages:[{id:'u',role:'user',parts:[{type:'text',text:'Hi',extra:1}]}]}]) {
    wsValid.push({...baseFrame,...extra});
  }
  for (const value of [null,undefined,0,false,'send',[],{},{type:'send'},
    {type:'abort',requestId:'r'},{type:'abort',requestId:null,extra:1},
    {type:'resume',requestId:'r',id:'chat',headers:{},body:{}},
    {type:'resume',requestId:'r',id:'chat',headers:{},body:{},lastSequence:0},
    {type:'resume',requestId:'r',id:'chat',headers:{},body:{},lastSequence:-1},
    {type:'resume',requestId:'r',id:'chat',headers:{},body:{},lastSequence:1.5},
    {type:'resume',requestId:'r',id:'chat',headers:{},body:{},lastSequence:null},
    {type:'resume',requestId:'r',id:'chat',headers:{},body:{},lastSequence:9007199254740992},
    {type:'resume',requestId:'r',id:'chat',headers:{x:2},body:{},lastSequence:7},
    {type:'think',requestId:'r'},{type:null,requestId:'r'}]) wsValid.push(value);
  await compareAsync('ui-gaps',wsValid.map(value=>({what:'ws-validate',value})),
    async input=>(await ai.safeValidateWebSocketChatTransportRequest({value:input.value})).success);
}
