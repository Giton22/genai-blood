import { addToolInputExamplesMiddleware, generateText, jsonSchema, tool, wrapLanguageModel } from 'ai';
import { createOpenAI } from '@ai-sdk/openai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createAnthropic } from '@ai-sdk/anthropic';

const ids = { chat:'gpt-4.1-mini', responses:'gpt-4.1-mini', compatible:'demo', anthropic:'claude-sonnet-4-5', gemini:'gemini-2.5-flash', google3:'gemini-3-pro-preview' };
const schema = { type:'object', properties:{ city:{ type:'string' } }, required:['city'], additionalProperties:false };
const args = {city:'Rome'};

function middleware({custom,prefix,remove}) {
  const format = custom ? ({input},index)=>'#'+index+' '+JSON.stringify(input) : undefined;
  return addToolInputExamplesMiddleware({prefix,remove,format});
}
const formats = [{},...['','Examples 🌺','Try\n'].flatMap(prefix=>[false,true].flatMap(remove=>
  [false,true].map(custom=>({prefix,remove,custom}))))];

export async function testExamples(compareAsync,params) {
  const inputs = [params,{}, {tools:[]}, {tools:[
    {type:'function',name:'demo',inputExamples:[{input:{a:true}},{input:{nested:['a','b']}}]},
    {type:'provider',name:'host',inputExamples:[{input:{ignore:42}}]},
    {type:'function',name:'empty',description:'',inputExamples:[{input:{}}]},
    {type:'function',name:'none',description:'no examples'}],other:42}];
  await compareAsync('examples',inputs.flatMap(params=>formats.map(options=>[params,options])),
    ([params,options])=>middleware(options).transformParams({params}));
}

async function capture([key,choice,description,text,output,id,strict,signature,extra={},format,repeats=1,multipart=false]) {
  let request;
  const config = { apiKey:'synthetic',fetch:async (_url,init)=>{
    request = {body:JSON.parse(init.body),beta:init.headers['anthropic-beta']??null};
    return Response.json({}, {status:400});
  }};
  const openai = createOpenAI(config);
  const google = createGoogleGenerativeAI(config);
  const providers = { chat:openai.chat, responses:openai, gemini:google, google3:google, anthropic:createAnthropic(config),
    compatible:createOpenAICompatible({...config,name:'demo',supportsMultiPartToolContent:multipart,baseURL:'https://example.com/v1'}) };

  const call = { type:'tool-call', toolName:'lookup', toolCallId:'c', input:args };
  if (signature) call.providerOptions = {google:{thoughtSignature:signature}};
  const messages = [{ role:'user', content:'Hello' }];
  if (output) messages.push({ role:'assistant', content:[...(text ? [{ type:'text', text }] : []),call] },
    { role:'tool', content:[{ type:'tool-result', toolCallId:'c',toolName:'lookup',output }] });
  try {
    const selected = providers[key](id);
    const model = format ? wrapLanguageModel({model:selected,middleware:middleware(format)}) : selected;
    await generateText({ model, messages, experimental_download:async requests=>requests.map(()=>null), maxRetries:0, maxOutputTokens:1024,
      tools:Object.fromEntries(Array.from({length:repeats},(_,i)=>[i?'lookup'+i:'lookup',
        tool({description,strict,inputSchema:jsonSchema(schema),...extra})])),
      toolChoice: choice === 'named' ? { type:'tool', toolName:'lookup' } : choice });
  } catch (error) {
    if (!request && multipart && ['AI_UnsupportedFunctionalityError','AI_NoSuchProviderReferenceError'].includes(error.name)) {
      return {...error,message:error.message};
    }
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
  const cache = {type:'ephemeral',ttl:'1h'};
  const cached = {type:'text',text:'Hi',providerOptions:{anthropic:{cacheControl:cache}}};
  const examples = [{input:args},{input:{city:'Montréal'}}];
  const options = [{},{inputExamples:examples},{inputExamples:[]},
    ...[{cacheControl:cache},{deferLoading:true},{eagerInputStreaming:true},
      {deferLoading:false,eagerInputStreaming:false},{allowedCallers:['direct','code_execution_20260120']},
      {allowedCallers:['direct'],cache_control:cache,deferLoading:true,eagerInputStreaming:true}]
      .map(anthropic=>({inputExamples:examples,providerOptions:{anthropic}}))];
  for (const id of ['demo','claude-3-5-sonnet-20241022','claude-opus-4-1','claude-sonnet-4-5','claude-sonnet-4-6']) {
    for (const extra of options) for (const output of [
      {type:'text',value:'cached',providerOptions:{anthropic:{cache_control:cache}}},
      {type:'content',value:[label,cached,pdf,image,file('image/png',ref),pdf]},
      {type:'content',value:[file('application/pdf',ref),pdf,cached]},
      {type:'content',value:[image,cached]},
    ]) content.push(['anthropic','auto','Weather','Check',output,id,undefined,undefined,extra]);
  }
  for (const [key,id] of Object.entries(ids)) for (const format of formats) for (const description of [undefined,'Weather']) {
    content.push([key,'auto',description,'',null,id,undefined,undefined,{inputExamples:examples},format]);
  }
  for (const repeats of [3,4,5,6]) for (const output of [null,{type:'content',value:[cached]}]) {
    const extra = {providerOptions:{anthropic:{cacheControl:cache}}};
    content.push(['anthropic','auto','Weather','Check',output,ids.anthropic,undefined,undefined,extra,null,repeats]);
  }
  const multipartCases = [...groups,...legacy,[file('text/plain',inline('SGVsbG8='))],
    [file('audio/mpeg',inline()),file('audio/mp3',inline()),file('audio/wav',inline())],
    [file('image/png',{type:'reference',reference:{other:'id'}})],
    [file('text/plain',{type:'url',url:'https://example.invalid/a'})],
    [file('audio/wav',{type:'url',url:'https://example.invalid/song.wav'})],
    [file('video/webm',{type:'url',url:'https://example.invalid/movie.webm'})],
    [file('audio/ogg',inline())],[file('image',inline())],[file('application/zip',inline())],
    [file('model/mesh',inline())],[file('image/png',{type:'text',text:'bad'})],
    [{...label,providerOptions:{openaiCompatible:{tag:'demo'}}},
      file('image/jpeg',inline(),'name',{openaiCompatible:{field:42}})],
  ];
  for (const value of multipartCases) for (const choice of ['auto','named']) {
    content.push(['compatible',choice,'Weather','Check',{type:'content',value},ids.compatible,
      undefined,undefined,{},null,1,true]);
  }
  const logging = globalThis.AI_SDK_LOG_WARNINGS;
  globalThis.AI_SDK_LOG_WARNINGS = false;
  try { await compareAsync('tool-wire',content,capture); }
  finally {
    if (logging === undefined) delete globalThis.AI_SDK_LOG_WARNINGS;
    else globalThis.AI_SDK_LOG_WARNINGS = logging;
  }
}
