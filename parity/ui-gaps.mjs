import * as ai from 'ai';
import {setImmediate as tick} from 'node:timers/promises';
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

function projectResponseBody(value) {
  if (!value.ok) return {ok:false};
  const headers = typeof value.headers === 'string' ? parseHeaderText(value.headers) : value.headers;
  const body = value.body ?? (value.frames ?? []).join('');
  return {ok:true,headers,body};
}

function parseHeaderText(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const index = line.indexOf(':');
    if (index < 1) continue;
    out[line.slice(0,index).trim().toLowerCase()] = line.slice(index+1).trim();
  }
  return out;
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

async function sdkChatSession(input) {
  const state = {
    status:'ready',
    messages: structuredClone(input.messages ?? []),
    pushMessage(m){ this.messages.push(m); },
    popMessage(){ this.messages.pop(); },
    replaceMessage(i,m){ this.messages[i]=m; },
    snapshot:x=>structuredClone(x),
  };
  let controller;
  const operations = [];
  const transport = {
    sendMessages: async () => new ReadableStream({start(c){ controller = c; }}),
  };
  const chat = new ai.AbstractChat({id:'chat',state,transport,generateId:()=>'fallback'});
  const rows = [];
  const settle = async () => { await new Promise(resolve=>setImmediate(resolve)); };
  const record = () => rows.push({
    status:state.status,
    messages:structuredClone(state.messages),
    hasError:state.error != null,
  });
  for (const action of input.actions ?? []) {
    const kind = action.kind;
    if (kind === 'send') {
      operations.push(chat.sendMessage(structuredClone(action.message)));
      await settle();
    } else if (kind === 'edit') {
      const message = structuredClone(action.message);
      operations.push(chat.sendMessage(message));
      await settle();
    } else if (kind === 'regen') {
      const opts = {};
      if (Object.prototype.hasOwnProperty.call(action,'id')) opts.messageId = action.id;
      operations.push(chat.regenerate(opts));
      await settle();
    } else if (kind === 'chunk') {
      controller.enqueue(structuredClone(action.chunk));
      await settle();
    } else if (kind === 'chunks') {
      for (const chunk of action.chunks) controller.enqueue(structuredClone(chunk));
      await settle();
    } else if (kind === 'stop') {
      await chat.stop();
      await settle();
    } else if (kind === 'finish') {
      controller.close();
      await settle();
      await settle();
    } else if (kind === 'clear') {
      chat.clearError();
    }
    record();
  }
  return rows;
}

function projectChatSession(rows) {
  if (!Array.isArray(rows)) return rows;
  return rows.map(row=>({status:row.status,messages:row.messages,hasError:Boolean(row.hasError)}));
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
      {status:200,headers:[['Set-Cookie','a=1'],['Set-Cookie','b=2']]},
      {status:200,keepAliveMs:60000}]) {
      responseCases.push({what:'response-body',chunks,...init});
    }
  }
  await compareAsync('ui-gaps',responseCases,sdkResponseBody,projectResponseBody);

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
  const sessionCases = [];
  const session = (actions,messages=[]) => sessionCases.push({what:'chat-session',messages,actions});
  session([{kind:'send',message:user},{kind:'chunk',chunk:{type:'future-chunk',x:1}},
    {kind:'chunk',chunk:startChunk},{kind:'chunk',chunk:{type:'text-start',id:'t'}},
    {kind:'chunk',chunk:{type:'text-delta',id:'t',delta:'x'}},{kind:'finish'}]);
  session([{kind:'send',message:user},{kind:'chunk',chunk:{type:'future-chunk'}},
    {kind:'finish'}]);
  session([{kind:'send',message:user},{kind:'chunk',chunk:startChunk},
    {kind:'chunk',chunk:{type:'start-step'}},
    {kind:'chunk',chunk:{type:'tool-input-available',toolCallId:'c',toolName:'run',input:{},
      providerExecuted:'yes'}},
    {kind:'chunk',chunk:{type:'finish'}},{kind:'finish'}]);
  session([{kind:'send',message:user},{kind:'chunk',chunk:startChunk},
    {kind:'chunk',chunk:{type:'error',errorText:'boom'}},{kind:'stop'},{kind:'clear'}]);
  session([{kind:'send',message:user},{kind:'chunk',chunk:startChunk},
    {kind:'chunk',chunk:{type:'abort',reason:'stopped'}},{kind:'finish'}]);
  session([{kind:'send',message:user},{kind:'chunk',chunk:startChunk},
    {kind:'chunk',chunk:{type:'message-metadata',messageMetadata:{a:1}}},
    {kind:'chunk',chunk:{type:'message-metadata',messageMetadata:{b:2}}},{kind:'finish'}]);
  session([{kind:'send',message:user},...textChunks.map(chunk=>({kind:'chunk',chunk})),
    {kind:'finish'},{kind:'regen',id:'r'},{kind:'finish'}]);
  session([{kind:'send',message:user},{kind:'finish'},
    {kind:'edit',message:{id:'u',messageId:'u',role:'user',parts:[{type:'text',text:'Edited'}]}}]);
  session([{kind:'send',message:user},{kind:'stop'}],[user,assistant]);
  await compareAsync('ui-gaps',sessionCases,sdkChatSession,projectChatSession);

}
