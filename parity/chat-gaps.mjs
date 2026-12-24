import * as ai from 'ai';
import * as ui from 'ai/ui';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {setImmediate as tick} from 'node:timers/promises';

const uiUser = {id:'u',role:'user',parts:[{type:'text',text:'Hi'}]};

// ---------- Group 1: chat transports and decoder ----------
async function fetchExpected(sdk,input) {
  const {api,baseBody,baseHeaders,credentials,headers,body,metadata,messages=[],id:chatId='test',
    messageId,trigger='submit-message',reconnect,text,prepared,status=200,present=true,errorBody=''}=input;
  const order=[];
  const resolve=(label,value)=>async()=>{order.push(label);return value;};
  let trace;
  const fetch=async (url,options)=>{
    order.push('fetch');
    trace={url:url.startsWith('{')?JSON.parse(url):url,method:options.method,credentials:options.credentials,
      body:options.body?JSON.parse(options.body):undefined,
      ...(input.raw&&options.body?{raw:options.body}:{}),
      headers:[...new Headers(options.headers)].map(([k,v])=>k+': '+v)};
    const empty=!present||[204,205,304].includes(status);
    return new Response(empty?null:status>=300?errorBody:'',{status});
  };
  const prepare=async context=>{
    order.push('prepare');
    if(prepared==='echo') return reconnect?{api:JSON.stringify(context)}:{body:context};
    return prepared;
  };
  const Transport=text?sdk.TextStreamChatTransport:sdk.DefaultChatTransport;
  const transport=new Transport({api,fetch,body:resolve('body',baseBody),headers:resolve('headers',baseHeaders),
    credentials:resolve('credentials',credentials),resumeStreamIsReplay:input.replay,
    prepareSendMessagesRequest:prepare,prepareReconnectToStreamRequest:prepare});
  const options={chatId,body,headers,metadata,messages,messageId,trigger};
  try {
    const stream=reconnect?await transport.reconnectToStream(options):await transport.sendMessages(options);
    if(stream) await Array.fromAsync(stream);
    assert.deepEqual(order,['body','headers','credentials','prepare','fetch']);
    return {...trace,active:stream!==null,replay:transport.resumeStreamIsReplay};
  } catch (error) {
    if(!['AI_APICallError','AI_EmptyResponseBodyError','AI_InvalidArgumentError'].includes(error.name)) throw error;
    assert.equal(error.requestBodyValues,undefined);
    return {...error,message:error.message};
  }
}

function fetchCases() {
  const cases=[];
  const base={api:'/chat/?mode=fast#here',baseHeaders:{'X-a':' first ','X-test':'T',skip:null},
    headers:[['X-A','second'],['x-a','last'],['X-b','  three  ']],baseBody:{old:true,data:{one:1},messageId:'stale'},
    body:{data:{two:2},id:'stale'},credentials:'same-origin',metadata:{source:'test'},messages:[
      {role:'user',id:'u',parts:[{type:'text',text:'private message'}]}]};
  const protoRecord=()=>JSON.parse('{"__proto__":"hidden","X-Present":"yes"}');
  for(const text of [false,true]) for(const reconnect of [false,true]) {
    // Explicit null fields replace, rather than inherit, the resolved value.
    for(const prepared of [{api:null,headers:null,body:null,credentials:null},{api:null},
      {headers:null},{body:null},{credentials:null},{headers:{'X-New':null,'Y':' z '}}])
      cases.push({...base,text,reconnect,prepared});
    // Array bodies spread their indices like object spread.
    for(const baseBody of [null,{},[1,2],{a:1}]) for(const body of [null,{[1]:2},[3,4],{b:2}]) {
      cases.push({...base,baseBody,body,text,reconnect});
    }
    // The body text keeps object property order, with array indices first.
    for(const baseBody of [{old:true,id:'stale',10:'j',2:'b'},[1,2],{a:1,b:2}])
      for(const body of [{b:3,1:'x'},[3],{messageId:'x',trigger:'y'},null])
        cases.push({...base,baseBody,body,text,reconnect,raw:true});
    for(const headers of [protoRecord(),{'__PROTO__':'hidden',X:'1'},[['__proto__','pair'],['X','1']]])
      cases.push({...base,text,reconnect,prepared:{api:'/custom',headers}});
    // Header record and pair-list merges, including __proto__ dropped by normalization.
    for(const baseHeaders of [{},[],null,protoRecord(),{'__PROTO__':'hidden','X-Present':'yes'},
      [['X',' a '],['x','b'],['Y',null]],{A:null,B:'b'}])
      for(const headers of [{}, {'X':' c '}, protoRecord(), {'__PROTO__':'hidden'}, [['x','d']], [['__proto__','pair']]])
        cases.push({...base,baseHeaders,headers,text,reconnect});
    for(const api of ['','?q=1','#h','a//','/a//b/','ftp://x/y'])
      for(const id of ['','a b','a~b','a_b-c.d','💥','%','a+b','a&b=c','a\\b'])
        cases.push({...base,api,id,text,reconnect});
    for(const credentials of [undefined,'include','omit','', 'custom'])
      cases.push({...base,credentials,text,reconnect});
    for(const status of [206,299,300,399,599])
      cases.push({...base,status,errorBody:status===300?'':status===399?'gone':'',text,reconnect});
    cases.push({...base,text,reconnect,prepared:'echo',metadata:null,messageId:'m',raw:true});
    cases.push({...base,text,reconnect,prepared:{api:'/custom',headers:[['X-Z','1'],['x-z','2']],body:{}}});
  }
  return cases;
}

function decoderCases() {
  const bytes=s=>Array.from(Buffer.from(s));
  const event=data=>'data: '+JSON.stringify(data)+'\n\n';
  const first=event({type:'start',messageId:'m'});
  const last=event({type:'finish'});
  const chunkSets=[
    bytes('data:{"type":"start"}\n\ndata:{"type":"finish"}\n\n'),
    bytes(': comment\nid: 7\nevent: custom\nretry: 20\ndata: {"type":"start"}\n\n: ping\n\ndata: {"type":"finish"}\n\n'),
    bytes('data: {"type":\ndata: "start"}\n\ndata: {"type":"finish"}\n\n'),
    bytes('data: [DONE]\n\ndata: [DONE]\n\ndata: {"type":"start"}\n\n'),
    bytes('data: [DONE] \n\n'),
    bytes('data:\n\ndata: {"type":"start"}\n\n'),
    bytes('\r\n\r\ndata: {"type":"start"}\r\n\r\ndata: {"type":"finish"}\r\n\r\n'),
    bytes('data: {"type":"data-x","data":{"a":1},"id":"k","extra":true}\n\n'),
    bytes('data: {"type":"message-metadata","messageMetadata":null}\n\n'),
    bytes('data: {"type":"start","messageId":"m","messageMetadata":{"x":1}}\n\ndata: {"type":"finish","messageMetadata":{"y":2}}\n\n'),
    bytes(event({type:'steering-message',id:'s',extra:1,parts:[{type:'text',text:'hi',extra:2}]})),
    bytes(event({type:'tool-approval-request',approvalId:'a',toolCallId:'c',approvalDescriptor:{k:1},reason:'r',isAutomatic:true,signature:'s'})),
    bytes(event({type:'text-end',id:'t',citations:[{source:{type:'source',sourceType:'document',id:'d',mediaType:'text/plain',title:'T',filename:'f'},startIndex:0,endIndex:2,citedText:'hi'}]})),
    bytes(event({type:'tool-output-available',toolCallId:'c',output:null,toolMetadata:{a:{b:1}},preliminary:true})),
    bytes(event({type:'finish-step',runningToolResults:[{type:'tool-result',toolCallId:'c',toolName:'run',output:{type:'text',value:'v'},providerOptions:{a:{b:1}}}],lateToolCallIds:[]})),
    bytes('\ufeff'+first+last),
  ];
  const cases=[];
  for(const data of chunkSets) {
    cases.push({chunks:[data]});
    cases.push({chunks:data.map(byte=>[byte])});
    for(let i=0;i<data.length;i+=23) cases.push({chunks:[data.slice(0,i),[],data.slice(i)]});
  }
  for(const input of [[],bytes('\uFEFFHi 🌺!'),bytes('a\uFEFFb'),[239,187],[240,159,146],
    [244,144,128,128],[255,32,97],[0,9,13,10]]) {
    cases.push({chunks:[input],text:true});
    cases.push({chunks:input.map(byte=>[byte]),text:true});
  }
  return cases;
}

async function decoderExpected(sdk,{chunks,text}) {
  const Transport=text?sdk.TextStreamChatTransport:sdk.DefaultChatTransport;
  const transport=new Transport({fetch:async()=>new Response(ReadableStream.from(chunks.map(chunk=>Uint8Array.from(chunk))))});
  const result=[];
  const stream=await transport.sendMessages({chatId:'test',trigger:'submit-message',messages:[]});
  try { for await(const part of stream) result.push(part); }
  catch(error) {
    if(error.name==='AI_TypeValidationError') result.push(error.name,error.value);
    else if(error.name==='AI_JSONParseError') result.push({...error,message:error.message});
    else throw error;
  }
  return result;
}

// ---------- Group 2: WebSocket client protocol frames ----------
function wsRequestCases() {
  const base={type:'send',requestId:'r-1',id:'chat',trigger:'submit-message',
    headers:{'X-A':' a '},body:{k:'v'},messages:[uiUser]};
  const cases=[];
  for(const requestId of ['r-1','','r/🌏','r']) {
    cases.push({...base,requestId});
    cases.push({type:'abort',requestId});
    for(const lastSequence of [undefined,0,1,3,7]) {
      const frame={type:'resume',requestId,id:'chat',headers:{},body:{}};
      if(lastSequence!==undefined) frame.lastSequence=lastSequence;
      cases.push(frame);
    }
  }
  for(const trigger of ['submit-message','regenerate-message']) {
    for(const messageId of [undefined,'u','']) {
      const frame={...base,trigger,headers:{},body:{},extra:'ignored'};
      if(messageId!==undefined) frame.messageId=messageId;
      cases.push(frame);
    }
  }
  for(const headers of [{},{x:'1','X-Test':' two '},{empty:''}]) for(const body of [{},{a:[1,2]},{flag:true}]) {
    cases.push({...base,headers,body});
    cases.push({type:'resume',requestId:'r',id:'chat',headers,body,metadata:{k:1}});
  }
  cases.push({...base,id:'',metadata:null});
  cases.push({type:'resume',requestId:'r',id:'chat',headers:{},body:{},metadata:null});
  return cases;
}

const wsChunks=[
  {type:'start',messageId:'native-ws'},{type:'start-step'},{type:'text-start',id:'t0'},
  {type:'text-delta',id:'t0',delta:'hello'},{type:'text-delta',id:'t0',delta:' 🌏'},
  {type:'text-end',id:'t0'},{type:'finish-step'},{type:'finish',finishReason:'stop'},
];
async function wsExpected(sdk,request) {
  const checked=await sdk.safeValidateWebSocketChatTransportRequest({value:request});
  assert.equal(checked.success,true);
  if(request.type==='abort') return [];
  const frames=[{type:'start',requestId:request.requestId}];
  const start=request.type==='resume'&&request.lastSequence!=null?request.lastSequence+1:0;
  for(let i=start;i<wsChunks.length;i++) {
    const validated=await sdk.uiMessageChunkSchema().validate(wsChunks[i]);
    assert.equal(validated.success,true);
    frames.push({type:'chunk',requestId:request.requestId,sequence:i,chunk:validated.value});
  }
  frames.push({type:'end',requestId:request.requestId});
  return frames;
}

function wsValidCases() {
  const base={type:'send',requestId:'r',id:'chat',trigger:'submit-message',headers:{},body:{},messages:[uiUser]};
  const cases=[];
  for(const extra of [{extra:1},{lastSequence:3},{metadata:{a:1}},{metadata:null}]) cases.push({...base,...extra});
  for(const value of [null,undefined,'',0,{},[]]) {
    const frame={...base,metadata:value};
    cases.push(frame);
  }
  for(const messages of [[uiUser],[{...uiUser,id:'u2'}],[]]) cases.push({...base,messages});
  for(const headers of [{x:'1'},{x:1},{x:null},{},[]]) cases.push({...base,headers});
  for(const body of [{},{a:null},{a:[1]},null,[],'x']) cases.push({...base,body});
  for(const lastSequence of [-1,-0,0,7,8,1.5,'1',null,true]) {
    cases.push({type:'resume',requestId:'r',id:'chat',headers:{},body:{},lastSequence});
  }
  for(const frame of [{type:'abort'},{type:'abort',requestId:null},{type:'abort',requestId:'r',extra:1},
    {type:'resume',requestId:'r',id:'chat',headers:{},body:{},metadata:['x']},
    {type:'resume',requestId:'r',id:'chat',headers:{},body:{},extra:1}]) cases.push(frame);
  return cases;
}

// ---------- Group 3: UI message stream response and piping ----------
// Object.fromEntries keeps one cookie. Several become a list.
function headerFields(headers) {
  const fields=Object.fromEntries(headers), cookies=headers.getSetCookie();
  if(cookies.length>1) fields['set-cookie']=cookies;
  return fields;
}
async function httpBodyExpected(sdk,[values,plain,status,statusText,headers,keepAliveMs]) {
  const create=plain?sdk.createTextStreamResponse:sdk.createUIMessageStreamResponse;
  const stream=ReadableStream.from(values);
  let result;
  try { result=create({stream,status,statusText,headers,keepAliveMs}); }
  catch { return null; }
  const frames=await Array.fromAsync(result.body,bytes=>new TextDecoder().decode(bytes));
  if(!plain&&!keepAliveMs) {
    const transform=ReadableStream.from(values).pipeThrough(new sdk.JsonToSseTransformStream());
    assert.deepEqual(frames,await Array.fromAsync(transform));
  }
  return [sdk.UI_MESSAGE_STREAM_HEADERS,result.status,result.statusText,headerFields(result.headers),frames];
}

function httpBodyCases() {
  const data=[{type:'start'},{type:'text-delta',id:'a',delta:'line\u2028sep\u2029 🌍'},{type:'finish'}];
  const text=['hi','🌷'];
  const headerSets=[{'X':'a','x':'b'},{'Content-Type':'text/custom','content-type':'text/other'},
    {'x':null},{'x':''},{'x':42},{'x':true},{'__proto__':'hidden','X-Present':'yes'},
    JSON.parse('{"__proto__":"hidden","X-Present":"yes"}'),[['set-cookie','a=1'],['set-cookie','b=2']],
    {'Set-Cookie':'a=1','set-cookie':'b=2; Path=/','X':'1'},[['Set-Cookie',' a=1, x '],['Y','2'],['set-cookie','']],{'set-cookie':'a=1'},
    [['__proto__','pair'],['X','1']],[['X','a','b']],[['','a']],[[null,'a']]];
  const cases=[];
  for(const headers of headerSets) for(const status of [200,206,299,300,599,199,600])
    for(const statusText of ['','OK','a\tb','\u0080','\u00ff','a\nb','a\u0100']) {
      cases.push([data,false,status,statusText,headers]);
      cases.push([text,true,status,statusText,headers]);
    }
  for(const keepAliveMs of [1,2147483647,2147483648]) {
    cases.push([data,false,200,'OK',{},keepAliveMs]);
    cases.push([[],false,200,'OK',{},keepAliveMs]);
  }
  return cases;
}

async function pipeRun(input) {
  const events=['pipe'];
  let next=0,index=0,cancelled=false,copy;
  const heartbeat=Promise.withResolvers();
  const stream=new ReadableStream({
    async pull(controller){
      if(input.heartbeat) await heartbeat.promise; else await tick();
      if(cancelled) return;
      if(next<input.chunks.length) controller.enqueue(input.chunks[next++]);
      else if('failure' in input) controller.error(input.failure);
      else controller.close();
    },
    cancel(reason){ cancelled=true; events.push(['cancel',describeError(reason)]); },
  },{highWaterMark:0});
  const response=Object.assign(new EventEmitter(),{
    destroyed:!!input.destroyed,
    setHeaders(headers){
      events.push(['headers',headerFields(headers)]);
    },
    writeHead(...args){events.push(['head',args]);},
    write(bytes){
      const value=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);
      events.push(['write',value]);
      if(value===': keep-alive\n\n') heartbeat.resolve();
      if(input.rejectWrite) throw 'write failed';
      if(input.disconnect===index++){ setImmediate(()=>{this.destroyed=true; this.emit('close');}); return false; }
      if(!input.stall) return true;
      setImmediate(()=>{events.push(['drain',null]); this.emit('drain');});
      return false;
    },
    flush(){events.push(['flush',null]);},
    end(){events.push(['end',null]); this.writableFinished=true; this.emit('close');},
  });
  if(input.noFlush) delete response.flush;
  async function observeCopy(branch){
    try { for await(const frame of branch){ events.push(['copy',frame]); if(input.dropCopy) return; } events.push(['copyEnd',null]); }
    catch(error){ events.push(['copyError',describeError(error)]); }
  }
  const run=input.plain?ai.pipeTextStreamToResponse:ai.pipeUIMessageStreamToResponse;
  try {
    await run({response,stream,status:input.status,statusText:input.statusText,headers:input.headers,
      keepAliveMs:input.keepAliveMs,consumeSseStream:input.copy?({stream})=>{copy=observeCopy(stream)}:undefined});
  } catch(error){ events.push(['failure',describeError(error)]); }
  await copy; await tick();
  assert.equal(response.listenerCount('close'),0);
  return events;
}
function describeError(error){ return error instanceof Error ? {name:error.name,message:error.message} : error; }
function pipeBranches(events){ const copy=e=>e[0].startsWith('copy'); return [events.filter(e=>!copy(e)),events.filter(copy)]; }

function pipeCases() {
  const data=[{type:'start'},{type:'text-delta',id:'t',delta:'hi'},{type:'finish'}];
  const text=['hi','','🌷'];
  const cases=[];
  const headerSets=[{'X':'a','x':'b'},{'Content-Type':'text/custom','content-type':'text/other'},
    {'x':null},{'x':''},{'x':42},{'x':true},{'__proto__':'hidden','X-Present':'yes'},
    JSON.parse('{"__proto__":"hidden","X-Present":"yes"}'),[['set-cookie','a=1'],['set-cookie','b=2']],
    {'Set-Cookie':'a=1','set-cookie':'b=2; Path=/','X':'1'},[['Set-Cookie',' a=1, x '],['Y','2'],['set-cookie','']],{'set-cookie':'a=1'},
    [['__proto__','pair'],['X','1']],{'content-type':'  text/plain  '},{'connection':'close'}];
  for(const plain of [true,false]) {
    const chunks=plain?text:data;
    for(const headers of headerSets) for(const status of [200,204,205,300,599,0,600])
      for(const statusText of ['','OK','a\tb','a\nb','a\u0100'])
        cases.push({pipe:true,plain,chunks,headers,status,statusText});
    for(const extra of [{stall:true,copy:true},{failure:null},{failure:false},{failure:0},{failure:''},
      {failure:{code:'x'}},{disconnect:2},{disconnect:0,copy:true},{stall:true,copy:true,dropCopy:true}])
      cases.push({pipe:true,plain,chunks,...extra});
  }
  for(const copy of [true,false]) {
    cases.push({pipe:true,plain:false,chunks:data,keepAliveMs:5,heartbeat:true,copy});
    cases.push({pipe:true,plain:false,chunks:data,keepAliveMs:5,heartbeat:true,copy,stall:true});
  }
  return cases;
}

// ---------- Group 4: chat state, resume, tools, and queue ----------
async function stateExpected(sdk,steps) {
  const state={status:'ready',messages:[],pushMessage(m){this.messages.push(m)},popMessage(){this.messages.pop()},
    replaceMessage(i,m){this.messages[i]=m},snapshot:x=>structuredClone(x)};
  let index=0;
  const trace=[];
  const transport={sendMessages:async ({trigger,messageId,messages,chatId})=>{
    trace.push(structuredClone({trigger,messageId,messages,id:chatId}));
    return ReadableStream.from(steps[index++].chunks);
  }};
  const chat=new sdk.AbstractChat({id:'c',state,transport,generateId:()=>'fallback'});
  for(const {message,edit,id,regenerate} of steps) {
    if(regenerate) await chat.regenerate({messageId:id});
    else await chat.sendMessage(edit?{...message,messageId:message.id}:message);
    trace.push(structuredClone(chat.messages));
  }
  return trace;
}

function stateCases() {
  const part=(id,text,extra={})=>({id,role:'user',parts:[{type:'text',text}],...extra});
  const simple=[{type:'start',messageId:'r'},{type:'start-step'},{type:'text-start',id:'t'},
    {type:'text-delta',id:'t',delta:'x'},{type:'text-end',id:'t'},{type:'finish'}];
  const chunkSets=[
    simple,
    [{type:'start'},{type:'start-step'},{type:'text-start',id:'t'},{type:'text-delta',id:'t',delta:'x'},{type:'finish'}],
    [{type:'start',messageId:'r'}],
    [{type:'start',messageId:'r'},{type:'start-step'}],
    [{type:'start',messageId:'r'},{type:'start-step'},{type:'finish-step'},{type:'finish'}],
    [{type:'start',messageId:'r'},{type:'start-step'},{type:'text-start',id:'a'},{type:'text-delta',id:'a',delta:'1'},
      {type:'text-end',id:'a'},{type:'finish-step'},{type:'start-step'},{type:'text-start',id:'b'},
      {type:'text-delta',id:'b',delta:'2'},{type:'finish-step'},{type:'finish'}],
    [{type:'start',messageId:'r'},{type:'start-step'},{type:'text-start',id:'a'},{type:'text-delta',id:'a',delta:'1'},
      {type:'reset-step'},{type:'text-start',id:'b'},{type:'text-delta',id:'b',delta:'2'},{type:'finish'}],
    [{type:'start',messageId:'r',messageMetadata:{model:'m'}},{type:'message-metadata',messageMetadata:{id:2}},
      {type:'text-start',id:'t'},{type:'text-delta',id:'t',delta:'x'},{type:'finish',messageMetadata:{end:true}}],
    [{type:'start',messageId:'r'},{type:'data-progress',id:'k',data:1},{type:'data-progress',id:'k',data:2},{type:'finish'}],
    [{type:'start',messageId:'r'},{type:'start-step'},{type:'tool-input-start',toolCallId:'c',toolName:'run'},
      {type:'tool-input-delta',toolCallId:'c',inputTextDelta:'{"a":'},{type:'tool-input-delta',toolCallId:'c',inputTextDelta:'1}'},
      {type:'tool-input-available',toolCallId:'c',toolName:'run',input:{a:1}},{type:'finish'}],
    [{type:'start',messageId:'r'},{type:'reasoning-start',id:'q'},{type:'reasoning-delta',id:'q',delta:'hmm'},
      {type:'reasoning-end',id:'q'},{type:'text-start',id:'t'},{type:'text-delta',id:'t',delta:'ans'},{type:'finish'}],
    [{type:'start',messageId:'r'},{type:'text-start',id:'a'},{type:'text-delta',id:'a',delta:'old'},
      {type:'start',messageId:'s'},{type:'text-start',id:'b'},{type:'text-delta',id:'b',delta:'new'},{type:'finish'}],
    [{type:'start',messageId:'r'},{type:'text-start',id:'a'},{type:'text-delta',id:'a',delta:'old'},
      {type:'start'},{type:'text-start',id:'b'},{type:'text-delta',id:'b',delta:'new'},{type:'finish'}],
  ];
  const cases=[];
  for(const chunks of chunkSets) {
    const a=part('a','one');
    cases.push([{message:a,chunks},{regenerate:true,chunks}]);
    cases.push([{message:a,chunks},{regenerate:true,id:'a',chunks}]);
    cases.push([{message:a,chunks},{message:part('b','two'),chunks},{regenerate:true,chunks}]);
  }
  for(const chunks of [simple,chunkSets[5],chunkSets[7],chunkSets[6]]) {
    const a=part('a','one'),b=part('b','two');
    cases.push([{message:a,chunks},{message:b,chunks},{message:part('a','edited'),edit:true,chunks}]);
    cases.push([{message:a,chunks},{message:b,chunks},{regenerate:true,id:'r',chunks}]);
    cases.push([{message:a,chunks},{message:b,chunks},{regenerate:true,id:'a',chunks}]);
    cases.push([{message:a,chunks},{message:b,chunks},{regenerate:true,id:'b',chunks}]);
  }
  return cases;
}

async function resumeExpected(sdk,{messages=[],prefix,replay,chunks,answer}) {
  const trace=[];
  let observing=false;
  const state={status:'ready',messages:structuredClone(messages),snapshot:x=>structuredClone(x),
    pushMessage(m){this.messages.push(m);if(observing)trace.push(this.status,structuredClone(this.messages));},
    popMessage(){this.messages.pop();},
    replaceMessage(i,m){this.messages[i]=m;if(observing)trace.push(this.status,structuredClone(this.messages));}};
  const transport={resumeStreamIsReplay:replay,
    sendMessages:async()=>ReadableStream.from((async function*(){
      yield* prefix;
      throw new TypeError('network disconnected');
    })()),
    reconnectToStream:async()=>chunks===null?null:ReadableStream.from(chunks)};
  const chat=new sdk.AbstractChat({id:'chat',state,transport,generateId:()=>'fallback'});
  if(prefix) await chat.sendMessage(uiUser);
  if(answer) await ('approved' in answer?chat.addToolApprovalResponse(answer):chat.addToolOutput(answer));
  observing=true;
  await chat.resumeStream();
  trace.push(state.status,structuredClone(state.messages));
  return trace;
}

function resumeCases() {
  const text={type:'text',text:'Earlier',state:'done'};
  const tool={type:'tool-run',toolCallId:'c',input:{x:1}};
  const start=messageId=>({type:'start',messageId});
  const beginning={type:'text-start',id:'t'}, end={type:'text-end',id:'t'};
  const delta=delta=>({type:'text-delta',id:'t',delta});
  const body=[beginning,delta('fresh'),end];
  const messages=part=>[uiUser,{id:'a',role:'assistant',metadata:{prior:true},parts:part?[text,part]:[text]}];
  const chunkSets=[
    null,[],[{type:'error',errorText:'boom'}],[start('a'),{type:'error',errorText:'boom'}],
    [start('a'),...body,{type:'finish',finishReason:'interrupted'}],
    [start('a'),...body,{type:'finish'}],
    [start('a'),{type:'start-step'},{type:'tool-input-start',toolCallId:'c',toolName:'run'},
      {type:'text-start',id:'t'},delta('x'),end],
    [start('a'),{type:'start-step'},{type:'tool-input-start',toolCallId:'c',toolName:'run'},
      {type:'tool-output-available',toolCallId:'c',output:1}],
    [{type:'tool-input-available',toolCallId:'c',toolName:'run',input:{}},{type:'tool-output-available',toolCallId:'c',output:1}],
    [start('b'),...body],[{type:'reset-step'},...body],
    [{type:'message-metadata',messageMetadata:{x:1}},...body],
    [{type:'start-step'}],[{type:'finish-step'}],[{type:'abort'}],
    [start('a'),{type:'start-step'},{type:'reset-step'},{type:'finish'}],
  ];
  const savedSets=[[],[uiUser],messages(),messages({...tool,state:'input-available'}),
    messages({...tool,state:'input-available',providerExecuted:true}),
    messages({...tool,state:'approval-responded',approval:{id:'app',approved:true}}),
    messages({...tool,state:'input-streaming',input:{},rawInput:'{"x":'}),
    [uiUser,{id:'a',role:'assistant',parts:[text,{...tool,state:'input-available'},{type:'text',text:'later',state:'done'}]}],
    [uiUser,{id:'a',role:'assistant',parts:[text]},{id:'later',role:'assistant',parts:[text]}]];
  const cases=[];
  for(const replay of [true,false]) {
    for(const saved of savedSets) for(const chunks of chunkSets) cases.push({messages:saved,chunks,replay});
    const prefix=[start('a'),beginning,delta('earlier ')];
    for(const chunks of chunkSets) {
      if(chunks===null || chunks.length===0 || chunks[0]?.type==='error') {} // still valid
      cases.push({user:uiUser,prefix,chunks,replay});
    }
  }
  // An answer replaces the history message, so later step boundaries wait for a write.
  const call=[start('a'),{type:'start-step'},{type:'tool-input-available',toolCallId:'c',toolName:'run',input:{}}];
  const request=[...call,{type:'tool-approval-request',toolCallId:'c',approvalId:'p'}];
  for(const replay of [true,false]) for(const chunks of [[{type:'start-step'}],[{type:'finish-step'},{type:'start-step'}],
    [{type:'start-step'},...body],[start('a'),{type:'start-step'}]]) {
    cases.push({user:uiUser,prefix:call,chunks,replay});
    for(const answer of [{tool:'run',toolCallId:'c',output:1},{tool:'run',toolCallId:'other',output:1}])
      cases.push({user:uiUser,prefix:call,chunks,replay,answer});
    cases.push({user:uiUser,prefix:request,chunks,replay,answer:{id:'p',approved:true}});
  }
  // Missing replay defaults to false in both the transport property and runner.
  cases.push({messages:[],chunks:[start('a'),...body]});
  cases.push({user:uiUser,prefix:[start('a'),beginning,delta('earlier ')],chunks:[{type:'start-step'}]});
  return cases;
}

async function toolsExpected(sdk,{messages,actions,chunks}) {
  const trace=[];
  const state={status:'ready',messages:structuredClone(messages),snapshot:x=>structuredClone(x),
    pushMessage(m){this.messages.push(m);},popMessage(){this.messages.pop();},
    replaceMessage(i,m){this.messages[i]=m;}};
  const transport={sendMessages:async({messages,id,chatId,trigger,messageId})=>{
    trace.push(structuredClone({messages,id:chatId,trigger,messageId}));
    return ReadableStream.from(chunks);
  }};
  const chat=new sdk.AbstractChat({id:'chat',state,transport,generateId:()=>'fallback'});
  for(const action of actions) {
    if('approved' in action) await chat.addToolApprovalResponse(action);
    else await chat.addToolOutput(action);
    trace.push(structuredClone(state.messages));
  }
  if(chunks) {
    await chat.sendMessage();
    trace.push(state.status,structuredClone(state.messages));
  }
  return trace;
}

function toolsCases() {
  const base={type:'tool-run',toolCallId:'c',input:{arg:'a'},title:'test',toolMetadata:{a:42}};
  const approval={id:'a',signature:'s',requestReason:'please',descriptor:{test:true}};
  const submitted={...base,state:'approval-requested',approval};
  const answer=approved=>({...base,state:'approval-responded',approval:{...approval,approved}});
  const state=part=>({id:'m',role:'assistant',metadata:{test:1},parts:[{type:'step-start'},part]});
  const granted={id:'a',approved:true,reason:'yes'},denied={id:'a',approved:false};
  const output={tool:'run',toolCallId:'c',output:{value:2}};
  const failure={tool:'run',toolCallId:'c',state:'output-error',errorText:'could not run'};
  const text=[{type:'text-start',id:'t'},{type:'text-delta',id:'t',delta:'next'},{type:'text-end',id:'t'}];
  const chunkSets=[text,[{type:'error',errorText:'boom'}],[{type:'start',messageId:'other-id'},...text],
    [{type:'start',messageId:'m'},...text],
    [{type:'start-step'},{type:'tool-input-start',toolCallId:'c',toolName:'run'},
      {type:'tool-input-delta',toolCallId:'c',inputTextDelta:'{'},
      {type:'tool-input-available',toolCallId:'c',toolName:'run',input:{arg:'z'}},
      {type:'tool-output-available',toolCallId:'c',output:5}],
    [{type:'tool-output-available',toolCallId:'c',output:'done'},...text],
    [{type:'tool-output-denied',toolCallId:'c'}],[{type:'reset-step'},...text],
    [{type:'message-metadata',messageMetadata:{x:1}},...text],
    [{type:'start'},{type:'start-step'},{type:'text-start',id:'t'},{type:'text-delta',id:'t',delta:'a'},
      {type:'text-end',id:'t'},{type:'finish',finishReason:'stop'}],
    [{type:'text-delta',id:'missing',delta:'x'}],[{type:'start-step'}],
  ];
  const messageSets=[[state(submitted)],[uiUser,state(submitted),uiUser],
    [state(submitted),state({...submitted,approval:{...approval,id:'a'}},'other')],
    [state(answer(true)),uiUser,state(answer(false),'other')],
    [state({...base,state:'input-available'})],[{id:'empty',role:'assistant',parts:[]},uiUser],
    [state({...base,state:'output-available',output:'before',preliminary:true})]];
  const actionSets=[[],[granted],[denied],[{...granted,reason:''}],[{...denied,reason:''}],
    [granted,granted],[granted,denied],[output],[granted,output],[failure,output],
    [output,{...output,output:null}],[{...output,toolCallId:'unknown'}],[failure,failure]];
  const cases=[];
  for(const messages of messageSets) for(const actions of actionSets)
    for(const chunks of chunkSets) cases.push({messages,actions,chunks});
  return cases;
}

async function queueExpected(sdk,{actions,auto}) {
  const state={status:'ready',messages:[],snapshot:x=>structuredClone(x),
    pushMessage(m){this.messages.push(m);},popMessage(){this.messages.pop();},
    replaceMessage(i,m){this.messages[i]=m;}};
  let controller,dispatched;
  const transport={sendMessages:async({messages,trigger,chatId,messageId,metadata,headers,body})=>{
    assert.equal(dispatched,undefined);
    dispatched=structuredClone({request:{...body,id:chatId,messages,trigger,messageId},headers:headers??null,metadata});
    return new ReadableStream({start(c){controller=c;}});
  }};
  const chat=new sdk.AbstractChat({id:'chat',state,transport,generateId:()=>'fallback',experimental_queue:true,
    sendAutomaticallyWhen:auto==='tool'?sdk.lastAssistantMessageIsCompleteWithToolCalls:
      auto==='approval'?sdk.lastAssistantMessageIsCompleteWithApprovalResponses:undefined});
  const trace=[],operations=[];
  try {
    for(const action of actions) {
      const {kind,id,message,body,headers,metadata}=action;
      const opts={body,headers,metadata};
      switch(kind) {
        case 'send': operations.push(chat.sendMessage(structuredClone(message),opts)); break;
        case 'edit': operations.push(chat.sendMessage({...message,messageId:message.id},opts)); break;
        case 'now': operations.push(chat.experimental_sendQueuedMessageNow(id)); break;
        case 'remove': chat.experimental_removeQueuedMessage(id); break;
        case 'regenerate': operations.push(chat.regenerate({messageId:id,...opts})); break;
        case 'stop': await chat.stop(); break;
        case 'answer': {
          const args={...action.action,options:opts};
          if('approved' in args) await chat.addToolApprovalResponse(args);
          else await chat.addToolOutput(args);
          break;
        }
        case 'chunks': for(const chunk of action.chunks) controller.enqueue(structuredClone(chunk)); break;
        case 'close': controller.close(); break;
        case 'error': controller.error(new Error('fixture')); break;
        default: assert.fail(kind);
      }
      await new Promise(resolve=>setImmediate(resolve));
      trace.push(structuredClone({...dispatched,status:state.status,messages:state.messages,queued:chat.experimental_queuedMessages}));
      dispatched=undefined;
    }
  } finally { await chat.stop(); await Promise.all(operations); }
  return trace;
}

function queueCases() {
  const send=(id,kind='send')=>({kind,body:{channel:id},headers:{'x-test':id},metadata:{id},
    message:{id,role:'user',parts:[{type:'text',text:kind+' '+id}]}});
  const now=id=>({kind:'now',id}), remove=id=>({kind:'remove',id});
  const close={kind:'close'},stop={kind:'stop'},error={kind:'error'};
  const chunks=(...chunks)=>({kind:'chunks',chunks});
  const start=id=>({type:'start',messageId:id});
  const input={type:'tool-input-available',toolName:'run',toolCallId:'c',input:{}};
  const approval={type:'tool-approval-request',toolCallId:'c',approvalId:'approval'};
  const result={type:'tool-output-available',toolCallId:'c',output:'done'};
  const text=id=>chunks(start(id),{type:'start-step'},{type:'text-start',id:'t'},
    {type:'text-delta',id:'t',delta:'Answer '+id},{type:'text-end',id:'t'});
  const answer=action=>({kind:'answer',body:{channel:'local'},headers:{'x-test':'local'},metadata:{id:'local'},action});
  const output=answer({tool:'run',toolCallId:'c',output:42});
  const pending=chunks(start('r'),{type:'start-step'},input,approval);
  const waiting=chunks(start('r'),{type:'start-step'},input);
  const interrupted=chunks({type:'finish',finishReason:'interrupted'});
  const first=send('a'),second=send('b'),third=send('c'),fourth=send('d');
  const cases=[]; const add=(actions,auto)=>cases.push({actions,auto});
  for(const auto of [undefined,'approval','tool']) {
    for(const approved of [true,false]) {
      const reply=answer({id:'approval',approved,reason:''});
      add([first,pending,second,close,reply],auto);
      add([first,pending,reply,second,close],auto);
      add([first,pending,second,reply,close],auto);
      add([first,pending,second,close,stop,reply,third],auto);
      add([first,pending,second,close,now('b')],auto);
      add([first,pending,second,interrupted,close,reply,third],auto);
      add([first,pending,second,close,reply,error,third],auto);
      add([first,pending,second,close,reply,third],auto);
      add([first,pending,second,close,answer({id:'approval',approved,reason:''}),third],auto);
    }
    add([first,waiting,second,third,close,output],auto);
    add([first,waiting,second,close,remove('b'),output],auto);
    add([first,waiting,second,close,now('c'),output],auto);
    add([first,waiting,second,close,stop,third],auto);
    add([first,waiting,second,close,answer({tool:'run',toolCallId:'c',state:'output-error',errorText:'bad'})],auto);
    add([first,waiting,second,close,answer({tool:'run',toolCallId:'c',state:'output-error',errorText:'bad'}),third],auto);
    for(const next of [chunks({type:'start-step'}),chunks({type:'finish-step'},{type:'start-step'}),
      chunks({type:'start-step'},{type:'text-start',id:'n'},{type:'start-step'})]) {
      add([first,waiting,next,output,close],auto);
      add([first,waiting,output,next,close],auto);
      add([first,pending,answer({id:'approval',approved:true}),next,close],auto);
      add([first,waiting,answer({tool:'run',toolCallId:'other',output:1}),next,close],auto);
    }
    add([first,chunks(start('r'),{type:'start-step'},{...input,providerExecuted:true}),second,close],auto);
    add([first,chunks(start('r'),{type:'start-step'},{...input,providerExecuted:true}),second,close,third],auto);
  }
  // Same-id queue entries keep one option slot; history changes clear the queue.
  for(const auto of ['tool','approval']) {
    const dup={...send('b'),body:{channel:'dup'},metadata:{id:'dup'}};
    add([first,waiting,second,dup,close,output,third],auto);
    add([first,pending,second,dup,close,answer({id:'approval',approved:true}),third],auto);
    add([first,waiting,second,third,close,output,remove('b'),remove('b'),now('c')],auto);
    add([first,waiting,second,third,close,output,{...send('a','edit')}],auto);
    add([first,waiting,second,third,close,output,{kind:'regenerate',id:'a',body:{channel:'regen'},headers:{'x-test':'regen'},metadata:{id:'regen'}}],auto);
    add([first,pending,second,interrupted,close,answer({id:'approval',approved:true,reason:'retry'}),third],auto);
  }
  return cases;
}

export async function testChatGaps(compareAsync) {
  // Group 1
  for(const sdk of [ai,ui]) {
    await compareAsync('chat-fetch',fetchCases(),input=>fetchExpected(sdk,input));
    await compareAsync('chat-decoder',decoderCases(),input=>decoderExpected(sdk,input));
  }
  // Group 2
  for(const sdk of [ai,ui]) {
    await compareAsync('ws',wsRequestCases(),input=>wsExpected(sdk,input));
    await compareAsync('ws-valid',wsValidCases(),async value=>(await sdk.safeValidateWebSocketChatTransportRequest({value})).success);
  }
  // Group 3
  await compareAsync('http-body',httpBodyCases(),input=>httpBodyExpected(ai,input));
  await compareAsync('pipe-live',pipeCases(),pipeRun,pipeBranches);
  // Group 4
  for(const sdk of [ai,ui]) {
    await compareAsync('chat-state',stateCases(),steps=>stateExpected(sdk,steps));
    await compareAsync('chat-resume',resumeCases(),input=>resumeExpected(sdk,input));
    await compareAsync('chat-tools',toolsCases(),input=>toolsExpected(sdk,input));
    await compareAsync('chat-queue',queueCases(),input=>queueExpected(sdk,input));
  }
}
