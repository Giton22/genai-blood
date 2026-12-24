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
}
