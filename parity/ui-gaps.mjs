import * as ai from 'ai';

// Error objects as Blood reports them. JSON.stringify would drop the message.
const plain = value => JSON.parse(JSON.stringify(value ?? null,(key,item)=>item instanceof Error
  ? {name:item.name,message:item.message,...item} : item));
const settle = async () => { for (let i=0;i<3;i++) await new Promise(resolve=>setImmediate(resolve)); };
const seen = error => 'seen ' + (typeof error === 'string' ? error : JSON.stringify(error));

// createUIMessageStream. Each action settles before the next one, so sources
// interleave in the listed order. Frames compare as JSON text.
export async function sdkWriter(input) {
  const result = {frames:[],steps:[],end:null,failure:null};
  const returned = Promise.withResolvers(), sources = {}, cancelled = new Set(), late = new Set();
  let writer, ended = false;
  const act = action => {
    // A producer stops when its merged stream is cancelled.
    if (cancelled.has(action.id) && ['push','close','fail'].includes(action.op)) return;
    if (action.op === 'write') writer.write(structuredClone(action.chunk));
    else if (action.op === 'merge') writer.merge(new ReadableStream({start(c){ sources[action.id] = c; },cancel(){ cancelled.add(action.id); }}));
    else if (action.op === 'push') sources[action.id].enqueue(structuredClone(action.chunk));
    else if (action.op === 'close') sources[action.id].close();
    else if (action.op === 'fail') sources[action.id].error(action.error);
    else if (action.op === 'outcome') writer.setOutcome(action.outcome);
    else if (action.op === 'return') returned.resolve();
    else if (action.op === 'throw') returned.reject(action.error);
    else throw Error('unknown action ' + action.op);
  };
  const options = {...(input.generate === 'default' ? {} : {generateId:input.generate ? ai.createIdGenerator(input.generate) : ()=>input.id ?? 'reply'}),execute:w=>{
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
  if (input.checked) options.onError = error => {
    const text = seen(plain(error));
    if (text.includes('lost')) throw new Error('handler failed');
    return text;
  };
  if (input.track) {
    if (input.only !== 'end') options[input.legacy ? 'onStepFinish' : 'onStepEnd'] = event => { result.steps.push(plain(event)); if (input.stepError) throw input.stepError; };
    if (input.only !== 'step') options[input.legacy ? 'onFinish' : 'onEnd'] = event => { result.end = plain(event); };
  }
  const reader = ai.createUIMessageStream(options).getReader();
  const reading = (async()=>{
    try {
      while (true) {
        const {done,value} = await reader.read();
        if (done) { ended = true; break; }
        result.frames.push(JSON.stringify(value));
      }
    } catch (error) { result.failure = plain(error); }
  })();
  await settle();
  let gone = false;
  for (const action of input.sync ? [] : input.actions) {
    if (gone && action.op === 'merge') late.add(action.id);
    // A stream that failed or ended has nothing to cancel.
    gone ||= action.op === 'cancel' && !ended && !result.failure;
    // Cancelling a failed stream repeats its error.
    if (action.op !== 'cancel') act(action); else if (!result.failure) await reader.cancel('gone');
    await settle();
  }
  await reading;
  // Streams merged after the client left: the SDK cancels them at once.
  if (late.size) result.refused = [...late].filter(id=>cancelled.has(id));
  // The writer hands out the handler, for streams that the application merges.
  if (input.ask !== undefined) {
    try { result.asked = writer.onError(input.ask); } catch (error) { result.asked = plain(error); }
  }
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

// The tool call that the SDK's warning about changed error texts names.
export const warningCall = messages => messages.map(text=>/^The error text sent to the UI for tool call "([^]*?)" differs from/.exec(text)?.[1]).find(id=>id !== undefined) ?? null;

async function sdkToStream(input) {
  const settings = input.settings ?? {};
  const result = {ok:true,chunks:[],steps:[],warning:null,end:null};
  const previous = globalThis.AI_SDK_LOG_WARNINGS;
  globalThis.AI_SDK_LOG_WARNINGS = ({warnings}) => {
    result.warning ??= warningCall(warnings.map(w => String(w.message)));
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
  const headers = Object.fromEntries(response.headers), cookies = response.headers.getSetCookie();
  if (cookies.length > 1) headers['set-cookie'] = cookies;
  return {ok:true,headers,body};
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

// The cause of a refused frame is Zod's error, whose text belongs to Zod. The
// cause of refused messages is the validation error with its value.
export function socketRequestResult({success,data,error}) {
  if (success) return {valid:true,data};
  const {name,message,value,parameter} = error.cause;
  return {valid:false,error:{name:error.name,message:error.message},cause:name === '$ZodError' ? {name} : {name,message:message.split('\nError message: ')[0],value,parameter}};
}

// WebSocketChatTransport over a scripted socket. Each request uses its own
// chat ID, which replaces the random request ID in frames and messages.
// With a list, keep only the steps that a real socket and reader allow at that point.
export async function sdkSocket(input,kept) {
  const actions = [], events = {}, ids = {}, controllers = {}, readers = {};
  let socket;
  class ScriptedSocket {
    readyState = 0;
    constructor(url,protocols=[]){ socket = this; actions.push(['connect',String(url),[protocols].flat()]); }
    send(text){
      const frame = JSON.parse(text);
      if (frame.type !== 'abort') ids['r-'+frame.id] = frame.requestId;
      const name = Object.keys(ids).find(key=>ids[key]===frame.requestId);
      actions.push(['send',text.replace(frame.requestId,name)]);
    }
    close(code,reason){ this.readyState = 3; actions.push(['close',code,reason]); }
  }
  const overrides = new Map(), prepare = ({id}) => overrides.get(id);
  const transport = new ai.WebSocketChatTransport({url:'ws://chat.test/a',...input.client,webSocket:ScriptedSocket,
    prepareSendMessagesRequest:prepare,prepareReconnectToStreamRequest:prepare});
  const run = async (key,promise) => {
    const log = events['r-'+key] = [];
    const fail = error => { if (!log.cancelled) log.push(['failed',error.name,error.message]); };
    let stream;
    try { stream = await promise; } catch (error) { return fail(error); }
    if (stream === null) { log.push(['inactive']); return; }
    log.push(['started']);
    const reader = readers[key] = stream.getReader();
    try {
      while (true) {
        const {done,value} = await reader.read();
        if (log.cancelled) return;
        if (done) { log.push(['ended']); return; }
        log.push(['chunk',value]);
      }
    } catch (error) { fail(error); }
  };
  for (const step of input.steps) {
    if (Array.isArray(kept)) {
      const state = socket?.readyState ?? 3;
      if (step.op === 'open' ? state !== 0 : step.op === 'message' ? state !== 1 : ['error','close'].includes(step.op) ? state === 3 : step.op === 'abort' ? !controllers[step.id] : step.op === 'cancel' && (!readers[step.id] || events['r-'+step.id].some(([name])=>name === 'failed'))) continue;
      kept.push(step);
    }
    if (step.op === 'send' || step.op === 'reconnect') {
      const chat = structuredClone(step.chat ?? {});
      if ('prepared' in step) overrides.set(step.id,structuredClone(step.prepared));
      controllers[step.id] = new AbortController();
      const options = {chatId:step.id,abortSignal:controllers[step.id].signal,...chat};
      void run(step.id,step.op === 'send'
        ? transport.sendMessages({trigger:'submit-message',messages:[],...options}) : transport.reconnectToStream(options));
    } else if (step.op === 'open') { socket.readyState = 1; socket.onopen({}); }
    else if (step.op === 'message') {
      const text = step.text ?? JSON.stringify(step.frame);
      socket.onmessage({data:text.replace(/r-\w+/g,name=>ids[name] ?? name)});
    } else if (step.op === 'error') socket.onerror({});
    else if (step.op === 'close') { socket.readyState = 3; socket.onclose(step.event); }
    else if (step.op === 'shutdown') transport.close();
    else if (step.op === 'abort') controllers[step.id].abort(...('reason' in step ? [step.reason?.message ? Object.assign(new Error(step.reason.message),{name:step.reason.name}) : step.reason] : []));
    else if (step.op === 'cancel') { events['r-'+step.id].cancelled = true; await readers[step.id].cancel(); }
    else throw Error('unknown step ' + step.op);
    await settle();
  }
  return {actions,events};
}

function socketCases() {
  const cases = [], add = (steps,client) => cases.push({what:'socket',steps,...(client ? {client} : {})});
  const send = (id,extra) => ({op:'send',id,...extra}), resume = (id,extra) => ({op:'reconnect',id,...extra}), open = {op:'open'};
  const frame = (type,id='a',extra={}) => ({op:'message',frame:{type,requestId:'r-'+id,...extra}});
  const chunk = (sequence,id='a',value={type:'text-start',id:'t'}) => frame('chunk',id,{sequence,chunk:value});
  const text = value => ({op:'message',text:value}), shutdown = {op:'shutdown'};
  // Endpoint URLs and connection parameters.
  const params = [undefined,{},{a:'1'},{a:'x y&=+é',b:''},{q:'new',z:'~*!()'}];
  for (const url of ['ws://chat.test','wss://chat.test/a?q=1&q=2&p=a%20b+c&&e','http://chat.test:80/a','https://chat.test:443/a?x','http://chat.test:443/',
    'https://chat.test:80/','WS://CHAT.test/../b c','ws://chat.test/a#','ws://chat.test/?a=%zz&%61=2&b=%E9'])
    for (const value of params) add([send('a'),open,shutdown],{url,...(value ? {params:value} : {})});
  for (const url of ['','/api','ws://chat.test/a#x','chat.test','ftp://chat.test/a','mailto:a@b','ws://','ws://a b/','http://chat.test:99999/','file:///a','javascript:1'])
    for (const first of [send('a'),resume('a')]) add([first,send('b')],{url});
  // Request frames.
  const messages = [{id:'u',role:'user',parts:[{type:'text',text:'Hi'}]}];
  const clients = [{},{headers:{'X-A':'1',b:'2'},body:{a:1,2:'two',1:'one'}},{headers:null,body:null},{headers:[['X-A','1'],['x-a','2'],['C',null]],body:[7]}];
  const chats = [{},{messages,trigger:'regenerate-message',messageId:'m'},{messageId:null,metadata:null},{messageId:'',metadata:{a:[1]}},
    {headers:{'x-a':'3',B:null},body:{a:2,messageId:'x',type:'y'}},{headers:null,body:null,metadata:0}];
  const prepared = [undefined,null,{},{messages:[],headers:{Z:'9'},body:{p:1}},{messages:null,headers:null,body:null},{headers:[],body:{}}];
  for (const client of clients) for (const chat of chats) for (const change of prepared) {
    const extra = {chat,...(change === undefined ? {} : {prepared:change})};
    add([send('a',extra),open,resume('b',extra)],client);
  }
  // Every way a connection ends, at each stage of a send and a resume.
  const ends = [{op:'error'},shutdown,{op:'abort',id:'a'},{op:'abort',id:'a',reason:'stopped'},{op:'abort',id:'a',reason:{name:'TypeError',message:'gone'}},...[{},{code:1000},{code:1006,reason:''},{code:4001,reason:'expired'},{reason:'only'},{code:'1000',reason:'x'}]
    .map(event=>({op:'close',event}))];
  for (const first of [send('a'),resume('a')]) for (const end of ends) {
    const stages = [[],[open],[open,frame('start')],[open,chunk(0)],[open,frame('start'),chunk(0),chunk(1)],[open,frame('end')],[open,frame('no-active')],
      [open,frame('error','a',{errorText:'no'})]];
    for (const stage of stages) {
      const after = end.op === 'close' ? [send('b'),open,chunk(0,'b')] : [send('b')];
      add([first,...stage,end,...after]);
      add([first,...stage,send('c'),end,end]);
    }
  }
  for (const first of [send('a'),resume('a')]) {
    add([first,open,chunk(0),{op:'cancel',id:'a'},chunk(1),frame('end'),send('b'),frame('start','b')]);
    // Server frames, including late, repeated and malformed ones.
    for (const late of [frame('start'),chunk(1),chunk(5),frame('end'),frame('no-active'),frame('error'),frame('future'),frame('error','a',{errorText:5}),
      frame('chunk','a',{}),frame('chunk','a',{sequence:'1'})]) {
      add([first,open,late,send('b'),frame('start','b')]);
      add([first,open,frame('start'),chunk(0),late,send('b')]);
      add([first,open,chunk(0),frame('end'),late,send('b')]);
      add([first,open,{op:'message',frame:{...late.frame,requestId:'other'}},chunk(0)]);
    }
    for (const sequence of ['0','-0','0.0','0e3','1','-1','0.5','1e400','9007199254740992','null','"0"','true','[]'])
      add([first,open,text(`{"type":"chunk","requestId":"r-a","sequence":${sequence},"chunk":{"type":"start"}}`),chunk(1)]);
    for (const value of ['','{','null','[]','5','"x"','{}','{"type":"start"}','{"requestId":"r-a"}','{"type":1,"requestId":"r-a"}','{"type":"start","requestId":null}',
      '{"type":"start","requestId":"r-a","__proto__":1}','{"type":"start","requestId":"r-a","constructor":{"prototype":1}}',' {"type":"start","requestId":"r-a","extra":[1]} '])
      add([first,open,text(value),chunk(0)]);
    for (const value of [undefined,null,5,{},{type:'future'},{type:'text-start'},{type:'start',messageId:5},{type:'data-x',data:1,extra:2},{type:'error',errorText:'e'},
      {type:'text-end',id:'t',citations:[{source:{type:'source',sourceType:'url',id:'s',url:'u',extra:1},extra:2}]},{type:'file',url:'u',mediaType:'m',providerMetadata:null}])
      add([first,open,chunk(0,'a',value),chunk(1)]);
  }
  // Requests that share the connection.
  add([send('a'),resume('b'),send('c'),{op:'abort',id:'b'},open,chunk(0,'c'),chunk(0),{op:'abort',id:'c'},chunk(1),chunk(1,'c'),frame('end')]);
  add([send('a'),resume('b'),open,chunk(0,'b'),frame('error','b'),chunk(0),{op:'close',event:{code:1012,reason:'restart'}},resume('c'),send('d'),open,frame('no-active','c'),chunk(0,'d')]);
  add([send('a'),open,shutdown,shutdown,send('b'),open,chunk(1,'b'),send('c')]);
  return cases;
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
    } catch (error) {
      if (error instanceof TypeError || error instanceof RangeError) throw error;
      failed = true;
    }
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
    {type:'tool-output-denied',toolCallId:'z'},{type:'data-',data:1},{type:'data'},{type:'tool'},{type:'steering-message',id:'s',parts:[{type:'text',text:'go'}]},{type:'steering-message',id:'s',parts:[]}])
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

// Saved calls of registered and missing tools, with and without `tools`.
async function sdkConvertForTools(input) {
  const tool = input.format ? {toModelOutput:()=>({type:'text',value:'formatted'})} : {};
  return ai.convertToModelMessages(input.messages,{ignoreIncompleteToolCalls:input.ignore,
    tools:Object.fromEntries(input.tools.map(name=>[name,tool]))});
}
function convertToolCases() {
  const cases = [], id = 'a', input = {a:1}, user = {id:'u',role:'user',parts:[{type:'text',text:'Hi'}]};
  const states = [{state:'input-streaming'},{state:'input-available'},{state:'approval-requested',approval:{id}},
    {state:'approval-responded',approval:{id,approved:true}},{state:'approval-responded',approval:{id,approved:false,reason:'no'}},
    ...[1,'text',null,{b:[1]}].map(output=>({state:'output-available',output})),
    {state:'output-available',output:1,preliminary:true},{state:'output-available',output:1,providerExecuted:true},
    {state:'output-error',errorText:'failed'},{state:'output-error',errorText:'failed',providerExecuted:true},{state:'output-denied',approval:{id,approved:false}}];
  const forms = [{type:'tool-run'},...[{},{dynamic:true},{dynamic:false}].map(extra=>({type:'dynamic-tool',toolName:'run',...extra}))];
  for (const form of forms) for (const state of states) for (const tools of [[],['run'],['other'],['other','run']]) for (const ignore of [false,true]) {
    const saved = {id:'m',role:'assistant',parts:[{type:'step-start'},{...form,toolCallId:'c',input,...state},{type:'text',text:'done'}]};
    for (const messages of [[user,saved],[user,saved,user]]) {
      cases.push({what:'convert-tools',messages,tools,ignore,format:false});
      // A formatter belongs to a registered tool in the SDK.
      if (tools.includes('run')) cases.push({what:'convert-tools',messages,tools,ignore,format:true});
    }
  }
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

  await compareAsync('ui-gaps',convertToolCases(),sdkConvertForTools);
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
      {status:200,headers:[['Set-Cookie','a=1; Path=/'],['X','y'],['set-cookie','b=2'],['SET-COOKIE','a=1; Path=/']]},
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

  await compareAsync('ui-gaps',socketCases(),input=>sdkSocket(input));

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
  for (const type of ['send','resume','abort']) for (const change of [{extra:1},{headers:JSON.parse('{"__proto__":"x","a":"b"}'),body:JSON.parse('{"__proto__":1,"a":{"__proto__":2}}')},
    {messages:null},{messages:undefined},{messages:'x'},{id:undefined},{headers:undefined},{body:undefined},{trigger:'x'},{metadata:JSON.parse('{"__proto__":1,"a":1}')},
    {lastSequence:3},{messages:[{...baseFrame.messages[0],extra:1,parts:[{type:'text',text:'Hi',extra:1},{type:'data-x',data:1,extra:2}]}]}])
    wsValid.push({...baseFrame,type,...change});
  await compareAsync('ui-gaps',wsValid.map(value=>({what:'ws-validate',value})),async input=>{
    const result = await ai.safeValidateWebSocketChatTransportRequest({value:input.value});
    return socketRequestResult(result);
  });

  await (await import('./ui-shape-gaps.mjs')).testUIShapes(compareAsync);
}
