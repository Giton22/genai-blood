import { generateText, jsonSchema, tool } from 'ai';
import { createOpenAI } from '@ai-sdk/openai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createAnthropic } from '@ai-sdk/anthropic';

const ids = { chat:'gpt-4.1-mini', responses:'gpt-4.1-mini', compatible:'demo', anthropic:'claude-sonnet-4-5', gemini:'gemini-2.5-flash', google3:'gemini-3-pro-preview' };
const schema = { type:'object', properties:{ city:{ type:'string' } }, required:['city'], additionalProperties:false };
const args = {city:'Rome'};

async function capture([key,choice,description,text,output,id,strict,signature]) {
  let request;
  const config = { apiKey:'synthetic',fetch:async (_url,init)=>{
    request = JSON.parse(init.body);
    return Response.json({}, {status:400});
  }};
  const openai = createOpenAI(config);
  const google = createGoogleGenerativeAI(config);
  const providers = { chat:openai.chat, responses:openai, gemini:google, google3:google, anthropic:createAnthropic(config),
    compatible:createOpenAICompatible({...config,name:'demo',baseURL:'https://example.com/v1'}) };

  const call = { type:'tool-call', toolName:'lookup', toolCallId:'c', input:args };
  if (signature) call.providerOptions = {google:{thoughtSignature:signature}};
  const messages = [{ role:'user', content:'Hello' }];
  if (output) messages.push({ role:'assistant', content:[...(text ? [{ type:'text', text }] : []),call] },
    { role:'tool', content:[{ type:'tool-result', toolCallId:'c',toolName:'lookup',output }] });
  try {
    await generateText({ model:providers[key](id), messages, experimental_download:async requests=>requests.map(()=>null), maxRetries:0, maxOutputTokens:1024,
      tools:{ lookup:tool({ description, strict, inputSchema:jsonSchema(schema) }) },
      toolChoice: choice === 'named' ? { type:'tool', toolName:'lookup' } : choice });
  } catch (error) {
    if (!request || error.statusCode !== 400) throw error;
  }
  return request;
}

export async function testToolWire(compareAsync) {
  const cases = [];
  for (const [key,id] of Object.entries(ids)) for (const choice of ['auto','none','required','named']) {
    cases.push([key,choice,undefined,'',null,id]);
    for (const strict of [false,true]) {
      cases.push([key,choice,'Read weather','',{ type:'json',value:42 },id,strict,
        key==='gemini' || key==='google3' ? 'opaque' : undefined]);
    }
    for (const output of [
      {type:'json',value:{weather:'sunny'}}, {type:'text',value:'sunny'},
      {type:'json',value:'sunny'}, {type:'json',value:null}, {type:'json',value:[{schema:{$ref:'#/$defs/x'}}]},
      {type:'error-json',value:{code:42}}, {type:'error-text',value:'failed'},
      {type:'execution-denied'}, {type:'execution-denied',reason:'No “lookup” today.'},
      {type:'execution-denied',reason:''},
    ]) cases.push([key,choice,'Weather','Check',output,id],[key,choice,undefined,'',output,id]);
  }
  await compareAsync('tool-wire',cases,capture);
  const reference = {google:'gs-ref',anthropic:'anthropic-ref',openai:'openai-ref',demo:'demo-ref'};
  const file = (mediaType,data,filename,providerOptions)=>({type:'file',data,mediaType,filename,providerOptions});
  const inline = (data='AQI=')=>({type:'data',data});
  const image = file('image/png',inline(),'picture.png',{openai:{imageDetail:'low'},google:{mediaProcessing:'STATIC'}});
  const pdf = file('application/pdf',inline('JVBERg=='),'a.pdf');
  const label = {type:'text',text:'Seen 🌺'};
  const ref = {type:'reference',reference};
  const custom = {type:'custom',providerOptions:{anthropic:{type:'tool-reference',toolName:'run'}}};
  const groups = [
    [],[label],[label,{type:'text',text:'second'}],[{type:'text',text:''}],
    [image],[pdf],[image,pdf],[label,pdf,image,label],[file('image/png',ref),file('application/pdf',ref)],
    [file('image/jpeg',inline('iVBORw=='))],[file('application',inline('JVBERg=='))],
    [file('audio/wav',inline()),file('video/webm',inline())],[file('text/plain',{type:'text',text:'hi'})],
    [file('image/png',{type:'url',url:'https://example.invalid/a.png'})],
    [file('application/pdf',{type:'url',url:'https://generativelanguage.googleapis.com/v1beta/files/f'})],
    [custom],[custom,image,label],[{type:'custom'}],
    [{type:'file-data',mediaType:'application/pdf',data:'AA==',filename:'legacy.pdf'}],
    [{type:'image-data',mediaType:'image/png',data:'iVBORw=='}],
    [{type:'image-url',url:'data:image/png;base64,iVBORw=='}],
    [{type:'file-url',url:'https://example.invalid/a.PDF?q=1'}],
    [{type:'image-url',url:'https://example.invalid/image.png'}],
    [{type:'file-url',mediaType:'application/pdf',url:'https://example.invalid/a'}],
    [{type:'file-url',url:'https://example.invalid/unknown'}],
  ];
  const legacy = [
    [{type:'file-id',fileId:'fid'}],[{type:'image-file-id',fileId:'img'}],
    [{type:'file-reference',providerReference:reference}],[{type:'image-file-reference',providerReference:reference}],
    [{type:'file-id',fileId:reference},{type:'image-file-id',fileId:reference}],
  ];
  const content = [];
  for (const [key,id] of Object.entries(ids)) for (const choice of ['auto','named']) {
    // Gemini 3 requires a full MIME subtype on file references.
    for (const value of key==='google3' ? groups : [...groups,...legacy]) {
      content.push([key,choice,'Weather','Check',{type:'content',value},id]);
    }
  }
  const logging = globalThis.AI_SDK_LOG_WARNINGS;
  globalThis.AI_SDK_LOG_WARNINGS = false;
  try { await compareAsync('tool-wire',content,capture); }
  finally {
    if (logging === undefined) delete globalThis.AI_SDK_LOG_WARNINGS;
    else globalThis.AI_SDK_LOG_WARNINGS = logging;
  }
}
