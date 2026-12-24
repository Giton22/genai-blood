import * as ai from 'ai';
import {MockLanguageModelV4} from 'ai/test';
import {createOpenAI} from '@ai-sdk/openai';
import {z} from 'zod';
import {EventEmitter} from 'node:events';
import {setImmediate as tick} from 'node:timers/promises';
import assert from 'node:assert/strict';

const userUI = {id:'u',role:'user',parts:[{type:'text',text:'Hi'}]};
const textSse = ['data: {"choices":[{"index":0,"delta":{"content":"hi"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'];

function parseHeaderText(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    if (!line) continue;
    const index = line.indexOf(':');
    if (index < 1) continue;
    out[line.slice(0,index).trim().toLowerCase()] = line.slice(index+1).trim();
  }
  return out;
}

function parseSseText(body) {
  const out = [];
  for (const part of body.split('\n\n')) {
    if (!part) continue;
    if (part === 'data: [DONE]') { out.push('[DONE]'); continue; }
    assert.ok(part.startsWith('data: '), part);
    out.push(JSON.parse(part.slice(6)));
  }
  return out;
}

function textModel(id='0') {
  return new MockLanguageModelV4({doStream:async()=>({stream:ReadableStream.from([
    {type:'stream-start',warnings:[]},
    {type:'text-start',id},
    {type:'text-delta',id,delta:'hi'},
    {type:'text-end',id},
    {type:'finish',finishReason:{unified:'stop'},usage:{inputTokens:{},outputTokens:{}}},
  ])})});
}

function fakeNodeResponse() {
  const response = new EventEmitter();
  let headers = null, head = null, body = '', ended = false;
  response.destroyed = false;
  response.setHeaders = value => { headers = Object.fromEntries(value); };
  response.writeHead = (...args) => { head = args; };
  response.write = value => {
    body += typeof value === 'string' ? value : new TextDecoder().decode(value);
    return true;
  };
  response.end = () => { ended = true; response.writableFinished = true; };
  return {response,state:()=>({headers,status:head?.[0],statusText:head?.[1],body,ended})};
}

async function sdkAgentChunks(input) {
  const model = textModel('0');
  const agent = new ai.ToolLoopAgent({model,maxRetries:0,...(input.concurrency!==undefined?{toolCallConcurrency:input.concurrency}:{})});
  try {
    const stream = await ai.createAgentUIStream({agent,uiMessages:[userUI],generateMessageId:()=>input.id});
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    return {ok:true,chunks};
  } catch { return {ok:false}; }
}

function projectAgentChunks(value) {
  if (!value.ok) return {ok:false};
  const chunks = value.chunks ?? parseSseText(value.frames.join('')).filter(frame=>frame!=='[DONE]');
  return {ok:true,chunks};
}

async function sdkAgentResponse(input, pipe) {
  const model = textModel('0');
  const agent = new ai.ToolLoopAgent({model,maxRetries:0});
  if (pipe) {
    const {response,state} = fakeNodeResponse();
    await ai.pipeAgentUIStreamToResponse({response,agent,uiMessages:[userUI],generateMessageId:()=>input.id});
    return {ok:true,headers:state().headers,body:state().body};
  }
  const response = await ai.createAgentUIStreamResponse({agent,uiMessages:[userUI],generateMessageId:()=>input.id});
  return {ok:true,headers:Object.fromEntries(response.headers),body:await response.text()};
}

function projectAgentResponse(value) {
  if (!value.ok) return {ok:false};
  const headers = typeof value.headers === 'string' ? parseHeaderText(value.headers) : value.headers;
  const frames = value.frames ? parseSseText(value.frames.join('')) : parseSseText(value.body);
  return {ok:true,headers,frames};
}

async function sdkDirectAcceptance(input) {
  const model = new MockLanguageModelV4({doStream:async()=>({stream:ReadableStream.from([])})});
  const outputSchema = input.outputSchema === undefined ? undefined : JSON.parse(input.outputSchema).type === 'string' ? z.string() : z.object({});
  const tools = input.registered ? {work: ai.tool({inputSchema:z.object({name:z.string()}),outputSchema,execute:async()=>({weather:'sunny'})})} : {};
  const agent = new ai.ToolLoopAgent({model,tools,maxRetries:0});
  const client = new ai.DirectChatTransport({agent,generateMessageId:()=>input.responseId ?? 'reply'});
  try {
    const stream = await client.sendMessages({messages:input.messages});
    await stream.cancel().catch(()=>{});
    return {ok:true};
  } catch (error) {
    return {ok:false,errorName:error.name};
  }
}

function projectDirectAcceptance(value) {
  if (value.ok) return {ok:true};
  return {ok:false,errorName:value.error?.name ?? value.errorName ?? null};
}

async function sdkDirectRequest(input) {
  const captured = [];
  const fetch = async (_url, init) => {
    captured.push(JSON.parse(init.body));
    return new Response(textSse.join(''),{status:200,headers:{'content-type':'text/event-stream'}});
  };
  const openai = createOpenAI({apiKey:'test',fetch});
  const model = openai.chat('gpt-4.1-mini');
  const outputSchema = input.outputSchema === undefined ? undefined : JSON.parse(input.outputSchema).type === 'string' ? z.string() : z.object({});
  const tools = input.registered ? {work: ai.tool({inputSchema:z.object({name:z.string()}),outputSchema,execute:async()=>({weather:'sunny'})})} : {};
  const agent = new ai.ToolLoopAgent({model,tools,maxRetries:0});
  const client = new ai.DirectChatTransport({agent,generateMessageId:()=>input.responseId ?? 'reply'});
  try {
    const stream = await client.sendMessages({messages:input.messages});
    for await (const _chunk of stream) {}
    return {ok:true,request:captured[0] ?? null};
  } catch {
    return {ok:false};
  }
}

function projectDirectRequest(value) {
  if (!value.ok) return {ok:false};
  return {ok:true,request:value.request ?? value.requests?.[0] ?? null};
}

async function sdkDirectFrames(input) {
  const model = textModel('0');
  const agent = new ai.ToolLoopAgent({model,maxRetries:0});
  const client = new ai.DirectChatTransport({agent,generateMessageId:()=>input.responseId ?? 'reply'});
  try {
    const stream = await client.sendMessages({messages:input.messages});
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    return {ok:true,chunks,reconnect:await client.reconnectToStream({})};
  } catch {
    return {ok:false};
  }
}

function projectDirectFrames(value) {
  if (!value.ok) return {ok:false};
  const chunks = value.chunks ?? parseSseText(value.frames.join('')).filter(frame=>frame!=='[DONE]');
  return {ok:true,chunks,reconnect:value.reconnect ?? null};
}

async function expectedUI(input) {
  const {parts,settings} = input;
  const result = {chunks:[],steps:[],warning:false};
  const previous = globalThis.AI_SDK_LOG_WARNINGS;
  globalThis.AI_SDK_LOG_WARNINGS = ({warnings}) => {
    if (warnings.some(warning=>warning.message?.includes('error text sent to the UI'))) result.warning = true;
  };
  try {
    const converted = ai.toUIMessageStream({
      ...settings,
      stream: new ReadableStream({start(controller){ for (const part of parts) controller.enqueue(part); controller.close(); }}),
      messageMetadata: settings.metadata ? ({part})=>({part:part.type}) : undefined,
      generateMessageId: settings.responseMessageId !== undefined ? ()=>settings.responseMessageId : undefined,
      onError: settings.custom ? (()=>'masked') : undefined,
      onStepEnd: settings.track ? event=>{ result.steps.push(event); } : undefined,
      onEnd: settings.track ? event=>{ result.end = event; } : undefined,
    });
    for await (const chunk of converted) result.chunks.push(chunk);
  } finally { globalThis.AI_SDK_LOG_WARNINGS = previous; }
  return JSON.parse(JSON.stringify(result));
}

function uiStreamChunks(events) {
  const chunks = [
    {type:'start'},{type:'start-step'},{type:'text-start',id:'t0'},
  ];
  const reasons = {'content-filter':'content-filter','tool-calls':'tool-calls'};
  for (const event of events) {
    if (event.kind === 'text') chunks.push({type:'text-delta',id:'t0',delta:event.delta});
    else if (event.kind === 'metadata') chunks.push({type:'message-metadata',messageMetadata:JSON.parse(event.json)});
    else if (event.kind === 'data') chunks.push({type:'data-'+event.name,data:JSON.parse(event.json)});
    else if (event.kind === 'tool-input') chunks.push({type:'tool-input-available',toolCallId:event.id,toolName:event.name,input:JSON.parse(event.json)});
    else if (event.kind === 'tool-output') chunks.push({type:'tool-output-available',toolCallId:event.id,output:JSON.parse(event.json)});
    else if (event.kind === 'approval') chunks.push({type:'tool-approval-request',toolCallId:event.id,approvalId:event.approvalId});
    else if (event.kind === 'error') chunks.push({type:'error',errorText:event.message});
    else if (event.kind === 'abort') chunks.push({type:'abort'});
    else if (event.kind === 'finish') {
      chunks.push({type:'text-end',id:'t0'},{type:'finish-step'},
        {type:'finish',finishReason:reasons[event.reason] ?? event.reason});
    }
  }
  return chunks;
}

async function sdkUIMessageResponse(input) {
  const stream = ai.createUIMessageStream({
    generateId:()=>input.id ?? 'assistant-1',
    execute:({writer})=>{ for (const chunk of uiStreamChunks(input.events)) writer.write(chunk); },
  });
  const response = ai.createUIMessageStreamResponse({stream});
  return {ok:true,headers:Object.fromEntries(response.headers),body:await response.text()};
}

function projectUIStream(value) {
  if (!value.ok) return {ok:false};
  const headers = typeof value.headers === 'string' ? parseHeaderText(value.headers) : value.headers;
  const frames = value.frames ? parseSseText(value.frames.join('')) : parseSseText(value.body);
  return {ok:true,headers,frames};
}

async function sdkResponse(input) {
  try {
    const response = ai.createUIMessageStreamResponse({
      stream: ai.createUIMessageStream({execute(){}}),
      status: input.status, statusText: input.statusText, headers: input.headers,
    });
    return {failed:false,headers:Object.fromEntries(response.headers)};
  } catch {
    return {failed:true};
  }
}

function projectResponse(value) {
  if (value.failed) return {failed:true};
  if (value.headerError) return {failed:true};
  return {failed:false,headers:value.headers};
}

// The SDK has no server for this protocol, so these frames are written by hand.
function expectedFramesForEvents(input) {
  const chunks = uiStreamChunks(input.events);
  chunks[0] = {type:'start',messageId:input.id ?? 'assistant-1'};
  const request = input.request;
  if (request.type === 'abort') return {ok:true,frames:[]};
  const closed = input.events.some(event=>event.kind==='finish'||event.kind==='abort'||event.kind==='error');
  const start = request.type === 'resume' && request.lastSequence !== undefined ? request.lastSequence + 1 : 0;
  const frames = [{type:'start',requestId:request.requestId}];
  for (let i=start;i<chunks.length;i++) {
    frames.push({type:'chunk',requestId:request.requestId,sequence:i,chunk:chunks[i]});
  }
  if (closed) frames.push({type:'end',requestId:request.requestId});
  return {ok:true,frames};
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

async function sdkWsChat(input) {
  const transport = new ai.WebSocketChatTransport({url:'ws://127.0.0.1:1/socket',webSocket:FakeWebSocket});
  const stream = await transport.sendMessages({
    chatId:'chat',trigger:'submit-message',messages:[userUI],
  });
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
    await tick();
  }
  await Promise.race([consumer,new Promise(resolve=>setTimeout(resolve,100))]);
  return {failed,snapshots};
}

function projectWsChat(value) {
  if (value.events) {
    return {failed:value.ok===false,last:value.events.filter(event=>event.snapshot!=null).map(event=>event.snapshot).at(-1) ?? null};
  }
  return {failed:value.failed,last:value.snapshots.at(-1) ?? null};
}

async function sdkWsResume() {
  const transport = new ai.WebSocketChatTransport({url:'ws://127.0.0.1:1/socket',webSocket:FakeWebSocket});
  const promise = transport.reconnectToStream({chatId:'chat'});
  await tick();
  const socket = FakeWebSocket.last;
  const frame = socket.sent[0];
  socket.onmessage?.({data:JSON.stringify({type:'no-active',requestId:frame.requestId})});
  await promise;
  return {...frame,requestId:'r'};
}

function projectWsResume(value) {
  if (value.resume) return value.resume;
  return value;
}

function wsRequestCases() {
  const base = {type:'send',requestId:'r',id:'chat',trigger:'submit-message',headers:{},body:{},messages:[userUI]};
  const cases = [];
  for (const extra of [{extra:1},{lastSequence:3},{metadata:{a:1}},{metadata:null}]) cases.push({...base,...extra});
  for (const messages of [[userUI],[{...userUI,id:'u2'}],[]]) cases.push({...base,messages});
  for (const variants of [
    {id:null},{id:1},{headers:null},{headers:[]},{headers:{x:1}},{body:null},{body:[]},{body:{a:1}},
    {trigger:'invalid'},{trigger:null},{messageId:null},{messageId:1},{messageId:'m'},{requestId:null},
  ]) cases.push({...base,...variants});
  for (const frame of [
    {type:'abort',requestId:'r'},{type:'abort',requestId:'r',extra:1},{type:'abort',requestId:null},
    {type:'resume',requestId:'r',id:'chat',headers:{},body:{}},
    {type:'resume',requestId:'r',id:'chat',headers:{},body:{},lastSequence:0},
    {type:'resume',requestId:'r',id:'chat',headers:{},body:{},lastSequence:7},
    {type:'resume',requestId:'r',id:'chat',headers:{},body:{},lastSequence:-1},
    {type:'resume',requestId:'r',id:'chat',headers:{},body:{},lastSequence:1.5},
    {type:'resume',requestId:'r',id:'chat',headers:{},body:{},lastSequence:9007199254740991},
    {type:'resume',requestId:'r',id:'chat',headers:{},body:{},lastSequence:9007199254740992},
    {type:'resume',requestId:'r',id:'chat',headers:{},body:{},lastSequence:null},
    {type:'resume',requestId:'r',id:'chat',headers:{},body:{},lastSequence:'1'},
    {type:'resume',requestId:'r',id:'chat',headers:{a:'b'},body:{a:1},metadata:null},
    {type:'think',requestId:'r'},{type:null,requestId:'r'},null,{},
  ]) cases.push(frame);
  const badParts = [
    [{type:'text',text:null}],[{type:'reasoning',text:'r',id:null}],
    [{type:'file',url:'u',mediaType:'m',providerReference:{a:1}}],
    [{type:'tool-run',state:'input-available',toolCallId:'c',input:null}],
    [{type:'tool-run',state:'approval-responded',toolCallId:'c',input:{},approval:{id:'a',approved:true,inputSchemaInput:null}}],
    [{type:'data-',data:1}],[{type:'steering-message',id:'s',parts:[{type:'text',text:'hi'}]}],
    [{type:'unknown'}],
  ];
  for (const parts of badParts) cases.push({...base,messages:[{id:'u',role:'user',parts}]});
  return cases;
}

function uiStreamCases() {
  const sequences = [
    [{kind:'text',delta:'hi'},{kind:'finish',reason:'stop'}],
    [{kind:'text',delta:'line\n\u2028\u{1f30d}'},{kind:'finish',reason:'length'}],
    [{kind:'metadata',json:'{"model":"demo","n":1}'},{kind:'finish',reason:'stop'}],
    [{kind:'data',name:'progress',json:'42'},{kind:'finish',reason:'stop'}],
    [{kind:'tool-input',id:'c',name:'run',json:'{"a":1}'},{kind:'tool-output',id:'c',json:'{"ok":true}'},
      {kind:'finish',reason:'tool-calls'}],
    [{kind:'approval',id:'c',approvalId:'a'},{kind:'finish',reason:'content-filter'}],
    [{kind:'error',message:'safe'}],
    [{kind:'abort'}],
    [{kind:'text',delta:'a'},{kind:'error',message:'safe'}],
    [{kind:'text',delta:'a'},{kind:'abort'}],
  ];
  const cases = [];
  for (const events of sequences) for (const id of ['msg','quote " id']) {
    cases.push({what:'ui-stream',id,events});
  }
  return cases;
}

function uiConversionCases() {
  const cases = [];
  const add = (parts, settings={}) => cases.push({what:'ui-conversion',parts,settings});
  const start = {type:'start'};
  const step = {type:'start-step'};
  const finishStep = {type:'finish-step'};
  const finish = {type:'finish',finishReason:'stop'};
  const text = [{type:'text-start',id:'t'},{type:'text-delta',id:'t',text:'hi'},{type:'text-end',id:'t'}];
  for (const originalMessages of [undefined,[],[userUI],
    [{id:'a',role:'assistant',parts:[{type:'text',text:'old'}]}],
    [{id:'',role:'assistant',parts:[]}],
    [{id:null,role:'assistant',parts:[]}],
    [{role:'assistant',parts:[]}]]) {
    for (const responseMessageId of [undefined,'reply','']) {
      for (const track of [false,true]) {
        const settings = {track};
        if (originalMessages !== undefined) settings.originalMessages = originalMessages;
        if (responseMessageId !== undefined) settings.responseMessageId = responseMessageId;
        add([start,step,...text,finishStep,finish],settings);
        add([step,finishStep,finish],settings);
      }
    }
  }
  for (const metadata of [false,true]) for (const sendReasoning of [true,false]) {
    add([start,step,{type:'reasoning-start',id:'r'},{type:'reasoning-delta',id:'r',text:'why'},
      {type:'reasoning-end',id:'r'},...text,finishStep,finish],
      {track:true,metadata,sendReasoning});
  }
  add([start,step,...text,{type:'error',error:'boom'},finishStep,finish],{track:true});
  add([start,step,...text,{type:'error',error:'boom'},finish,{type:'abort'}],{track:true});
  add([start,step,...text,{type:'finish',finishReason:'stop'},{type:'finish',finishReason:'length'}],{track:true});
  const invalid = {type:'tool-call',toolCallId:'c',toolName:'run',input:{},invalid:true,error:'bad'};
  add([start,step,invalid,{...invalid,type:'tool-error'},finishStep,finish],{track:true,metadata:true});
  add([start,step,invalid,{...invalid,type:'tool-error'},finishStep,step,{type:'reasoning-start',id:'r'},finishStep,finish],
    {track:true,redactToolErrors:true});
  add([start,step,invalid,{...invalid,type:'tool-error'},step,{type:'reasoning-start',id:'r'},finish],{custom:true});
  add([start,step,...text,{type:'source',sourceType:'url',id:'s',url:'https://example.com'},finishStep,finish],
    {track:true,sendSources:true});
  add([start,step,...text,finishStep,finish],{track:true,sendStart:false,sendFinish:false});
  return cases;
}

export async function testAgentUIGaps(compare, compareAsync) {
  const op = 'agent-ui-gaps';

  // Group 1: createAgentUIStream, createAgentUIStreamResponse, pipeAgentUIStreamToResponse.
  const agentChunkInputs = [
    {what:'agent-ui',id:'r',chunks:textSse},
    {what:'agent-ui',id:'',chunks:textSse},
    {what:'agent-ui',id:'r',chunks:textSse,concurrency:0},
  ];
  await compareAsync(op,agentChunkInputs,sdkAgentChunks,projectAgentChunks);

  const agentResponseInputs = [
    {what:'agent-ui',id:'r',chunks:textSse},
    {what:'agent-ui',id:'',chunks:textSse},
  ];
  await compareAsync(op,agentResponseInputs,input=>sdkAgentResponse(input,false),projectAgentResponse);
  await compareAsync(op,agentResponseInputs,input=>sdkAgentResponse(input,true),projectAgentResponse);

  // Group 2: DirectChatTransport conversion, validation and send.
  const schema = '{"$schema":"http://json-schema.org/draft-07/schema#","type":"object","properties":{"name":{"type":"string"}},"required":["name"],"additionalProperties":false}';
  const directMessages = [
    [],
    [userUI],
    [userUI,{id:'a',role:'assistant',parts:[{type:'text',text:'old'}]}],
    [{id:'u',role:'user',parts:[]}],
    [userUI,{id:'m',role:'assistant',parts:[{type:'tool-work',toolCallId:'c',state:'input-available',input:{name:1}}]}],
    [userUI,{id:'m',role:'assistant',parts:[{type:'tool-work',toolCallId:'c',state:'approval-responded',input:{name:'Hi'},
      approval:{id:'a',approved:true,inputSchemaInput:null}}]}],
    [userUI,{id:'m',role:'assistant',parts:[{type:'tool-work',toolCallId:'c',state:'approval-responded',input:{name:'Hi'},
      approval:{id:'a',approved:true,inputSchemaInput:{name:'No'}}}]}],
    [userUI,{id:'m',role:'assistant',parts:[{type:'tool-work',toolCallId:'c',state:'output-available',input:{name:'Hi'},output:1}]}],
    [userUI,{id:'m',role:'assistant',parts:[{type:'dynamic-tool',toolName:'work',toolCallId:'c',dynamic:false,
      state:'output-available',input:{name:'Hi'},output:1}]}],
    [userUI,{id:'m',role:'assistant',parts:[{type:'tool-old',toolCallId:'c',state:'output-available',input:{},output:'secret'}]}],
  ];
  const directAcceptance = [];
  for (const messages of directMessages) for (const registered of [true,false]) {
    directAcceptance.push({what:'direct',op:'model-messages',messages,registered,schema});
  }
  directAcceptance.push({what:'direct',op:'model-messages',messages:[
    userUI,{id:'m',role:'assistant',parts:[{type:'tool-work',toolCallId:'c',state:'output-available',
      input:{name:'Hi'},output:'text'}]}],registered:true,schema,
    outputSchema:'{"type":"string"}'});
  directAcceptance.push({what:'direct',op:'model-messages',messages:[
    userUI,{id:'m',role:'assistant',parts:[{type:'tool-work',toolCallId:'c',state:'output-available',
      input:{name:'Hi'},output:1}]}],registered:true,schema,
    outputSchema:'{"type":"string"}'});
  await compareAsync(op,directAcceptance,sdkDirectAcceptance,projectDirectAcceptance);

  const directRequestInputs = [
    {what:'direct',op:'send-checked',messages:[userUI],registered:true,schema,responseId:'reply',chunks:textSse},
    {what:'direct',op:'send-checked',messages:[userUI,{id:'prev',role:'assistant',parts:[{type:'text',text:'old'}]}],
      registered:true,schema,responseId:'reply',chunks:textSse},
    {what:'direct',op:'send-checked',messages:[
      userUI,{id:'prev',role:'assistant',parts:[{type:'dynamic-tool',toolName:'work',toolCallId:'c',dynamic:false,
        state:'output-available',input:{name:'Hi'},output:1}]}],
      registered:true,schema,chunks:textSse},
    {what:'direct',op:'send-checked',messages:[
      userUI,{id:'prev',role:'assistant',parts:[{type:'dynamic-tool',toolName:'work',toolCallId:'c',dynamic:false,
        state:'output-available',input:{name:'Hi'},output:1}]}],
      registered:false,schema,chunks:textSse},
    {what:'direct',op:'send-checked',messages:[
      userUI,{id:'prev',role:'assistant',parts:[{type:'tool-work',toolCallId:'c',state:'approval-responded',
        input:{name:'Hi'},approval:{id:'a',approved:true}}]}],
      registered:true,schema,chunks:textSse,executeApprovals:true},
  ];
  await compareAsync(op,directRequestInputs,sdkDirectRequest,projectDirectRequest);

  const directFrameInputs = [
    {what:'direct',op:'send-checked',messages:[userUI],registered:true,schema,responseId:'reply',chunks:textSse},
    {what:'direct',op:'send-checked',messages:[userUI,{id:'prev',role:'assistant',parts:[{type:'text',text:'old'}]}],
      registered:true,schema,responseId:'reply',chunks:textSse},
  ];
  await compareAsync(op,directFrameInputs,sdkDirectFrames,projectDirectFrames);

  // Group 3: toUIMessageStream, createUIMessageStream and response, headers.
  await compareAsync(op,uiConversionCases(),expectedUI);
  await compareAsync(op,uiStreamCases(),sdkUIMessageResponse,projectUIStream);
  const responseCases = [
    {what:'response',headers:{x:{a:1}}},
    {what:'response',headers:{x:[1,2]}},
    {what:'response',headers:{x:['a','b']}},
    {what:'response',headers:{x:[]}},
    {what:'response',headers:{x:null}},
    {what:'response',headers:{x:false}},
    {what:'response',headers:{x:1.5}},
    {what:'response',headers:[['x',{a:1}]]},
    {what:'response',headers:[['x',[1,2]]]},
    {what:'response',headers:{__proto__:'hidden',x:'1'}},
    {what:'response',headers:[['__proto__','pair'],['x','1']]},
    {what:'response',headers:{X:' a ',x:'b'},status:200,statusText:'OK'},
    {what:'response',headers:{x:'a'},status:204},
    {what:'response',headers:{x:'a'},status:199},
    {what:'response',headers:{x:'a'},statusText:'bad\n'},
    {what:'response',headers:[]},
    {what:'response',headers:null,status:200,statusText:'OK'},
  ];
  await compareAsync(op,responseCases,sdkResponse,projectResponse);

  // Group 4: safeValidateWebSocketChatTransportRequest, WebSocketChatTransport frames/state.
  await compareAsync(op,wsRequestCases().map(value=>({what:'validate',value})),
    async input=>(await ai.safeValidateWebSocketChatTransportRequest({value:input.value})).success);

  const wsChatInputs = [
    {what:'ws-chat',requestId:'r',frames:[
      {type:'start',requestId:'r'},{type:'start-step',requestId:'r'},
      {type:'chunk',requestId:'r',sequence:0,chunk:{type:'start',messageId:'m'}},
      {type:'chunk',requestId:'r',sequence:1,chunk:{type:'start-step'}},
      {type:'chunk',requestId:'r',sequence:2,chunk:{type:'text-start',id:'t'}},
      {type:'chunk',requestId:'r',sequence:3,chunk:{type:'text-delta',id:'t',delta:'hi'}},
      {type:'chunk',requestId:'r',sequence:4,chunk:{type:'text-end',id:'t'}},
      {type:'chunk',requestId:'r',sequence:5,chunk:{type:'finish-step'}},
      {type:'chunk',requestId:'r',sequence:6,chunk:{type:'finish',finishReason:'stop'}},
      {type:'end',requestId:'r'},
    ]},
    {what:'ws-chat',requestId:'r',frames:[
      {type:'start',requestId:'r'},
      {type:'chunk',requestId:'r',sequence:0,chunk:{type:'start',messageId:'m'}},
      {type:'chunk',requestId:'r',sequence:1,chunk:{type:'text-start',id:'t'}},
      {type:'chunk',requestId:'r',sequence:1,chunk:{type:'text-start',id:'t'}},
      {type:'chunk',requestId:'r',sequence:2,chunk:{type:'text-delta',id:'t',delta:'hi'}},
      {type:'end',requestId:'r'},
    ]},
    {what:'ws-chat',requestId:'r',frames:[
      {type:'start',requestId:'r'},
      {type:'chunk',requestId:'r',sequence:0,chunk:{type:'start',messageId:'m'}},
      {type:'chunk',requestId:'r',sequence:1,chunk:{type:'text-start',id:'t'}},
      {type:'chunk',requestId:'r',sequence:3,chunk:{type:'text-delta',id:'t',delta:'hi'}},
      {type:'end',requestId:'r'},
    ]},
    {what:'ws-chat',requestId:'r',frames:[
      {type:'start',requestId:'r'},
      {type:'chunk',requestId:'r',sequence:0,chunk:{type:'start',messageId:'m'}},
      {type:'chunk',requestId:'r',sequence:1,chunk:{type:'text-start',id:'t'}},
      {type:'error',requestId:'r',errorText:'boom'},
    ]},
  ];
  await compareAsync(op,wsChatInputs,sdkWsChat,projectWsChat);
  await compareAsync(op,[{what:'ws-chat',requestId:'r',frames:[]}],sdkWsResume,projectWsResume);

  const frameCases = [
    {what:'websocket-frames',id:'native-ws',events:[{kind:'text',delta:'hello'},{kind:'text',delta:' \u{1f30d}'},
      {kind:'finish',reason:'stop'}],request:{type:'send',requestId:'r',id:'chat',trigger:'submit-message',
      headers:{},body:{},messages:[userUI]}},
    {what:'websocket-frames',id:'native-ws',events:[{kind:'metadata',json:'{"model":"demo"}'},
      {kind:'data',name:'progress',json:'42'},{kind:'tool-input',id:'c',name:'run',json:'{}'},
      {kind:'tool-output',id:'c',json:'true'},{kind:'finish',reason:'tool-calls'}],
      request:{type:'resume',requestId:'r',id:'chat',headers:{},body:{},lastSequence:1}},
    {what:'websocket-frames',id:'native-ws',events:[{kind:'text',delta:'hello'},{kind:'finish',reason:'stop'}],
      request:{type:'resume',requestId:'r',id:'chat',headers:{},body:{}}},
    {what:'websocket-frames',id:'native-ws',events:[{kind:'finish',reason:'stop'}],
      request:{type:'abort',requestId:'r'}},
  ];
  await compareAsync(op,frameCases,async input=>expectedFramesForEvents(input));
}
