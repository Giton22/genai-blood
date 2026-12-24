import {createDownload,generateText,streamText} from 'ai';
import {outputModel} from './output-wire.mjs';

async function capture(input,download=async requests=>requests.map(()=>null)){
  let request;
  const model=outputModel(input,async(_,init)=>{
    request={body:JSON.parse(init.body),beta:init.headers['anthropic-beta']};
    return Response.json({},{status:400});
  });
  const options={model,...input.source,maxRetries:0,onError:()=>{},
    experimental_download:download};
  try{
    if(input.stream){
      for await(const part of streamText(options).fullStream)if(part.type==='error')throw part.error;
    }else await generateText(options);
  }catch(error){
    if(!request)return {...error,message:error.message};
  }
  if(!request)throw new Error('SDK did not send the fixture request');
  return request;
}

const file=(mediaType,data='AAEC',extra={})=>({type:'file',mediaType,data,...extra});
const ref={openai:'file-123',anthropic:'abc',demo:'demo-id',google:'https://generativelanguage.googleapis.com/v1beta/files/xyz'};
const text={type:'text',text:'Inspect this.'};
const pdf=file('application/pdf','JVBERi0xLjQ=');
const examples=[
  [pdf],[text,pdf],[text,pdf,text,pdf],
  [file('application/pdf','file-123')],[file('image/png','file-abc')],
  [file('application/pdf','AAEC',{filename:'report.pdf'})],
  [file('application/pdf','AAEC',{filename:'a',providerOptions:{anthropic:{title:'Title',context:'Context',citations:{enabled:true}}}})],
  [file('image/png','AAEC',{providerOptions:{openai:{imageDetail:'low'},anthropic:{cacheControl:{type:'ephemeral'}}}})],
  [file('application/pdf',ref),text,pdf,file('image/png',ref)],
  [file('text/plain',{type:'text',text:'Hello 🌎'})],
  [file('text/plain','SGVsbG8=',{filename:'note.txt'})],
  [file('image/png',{type:'data',data:'data:image/png;base64,AAEC'})],
  [file('application/pdf',{type:'reference',reference:{other:'missing'}})],
  [file('application/pdf',ref,{providerOptions:{anthropic:{containerUpload:true}}})],
  [file('image/png','iVBORw0KGgo='),text,pdf,text,file('image/png','AAEC')],
  [file('image/png','data:image/png;base64,iVBORw0KGgo=')],
  [file('text/plain','iVBORw0KGgo=')],
  [file('image/png',ref,{providerOptions:{openai:{imageDetail:'high'}}})],
  [file('image/png',{type:'reference',reference:ref})],
  [file('video/mp4',ref,{providerOptions:{openai:{execution:'client'}}})],
  ...['audio/wave','audio/x-wav','audio/m4a','audio/x-m4a','audio/webm','audio/ogg','audio/pcm'].map(type=>[file(type)]),
  ...['audio/wav','audio/pcm'].map(type=>[file(type,'AAEC',{providerOptions:{openai:{audioFormat:{type:'audio/pcm',sampleRate:24000}}}})]),
];
for(const media of ['image/png','image','application/pdf','application/json','text/plain','audio/wav','audio/mpeg',
  'audio/mp3','audio/flac','video/mp4','application/octet-stream']){
  for(const data of ['AAEC',ref,'https://cdn.example.com/file?version=1',{type:'text',text:'Hi'}]){
    examples.push([file(media,data)]);
  }
}
export async function testPromptFiles(compare){
  for(const [key,id] of [['chat','gpt-4.1-mini'],['compatible','demo'],['responses','gpt-4.1-mini'],['responses','gpt-6.3-astra'],
    ['anthropic','claude-sonnet-4-5'],['google','gemini-2.5-flash']]){
    const cases=examples.flatMap(content=>[false,true].map(stream=>({
      key,id,stream,source:{messages:[{role:'user',content}]},
    })));
    await compare('prompt-file',cases,capture);
    await compare('prompt-file',downloadCases(key,id),captureDownload);
  }
}
async function captureDownload(input){
  const plan=[];
  const download=createDownload({maxBytes:input.max??32,fetch:async()=>{
    const bytes=Uint8Array.from(input.png?[137,80,78,71,13,10,26,10]:[0,1,2]);
    const headers={};
    if(input.mime)headers['content-type']=input.mime;
    if(input.length!=null)headers['content-length']=String(input.length);
    return new Response(bytes,{headers,status:input.status??200,statusText:'status'});
  }});
  const result=await capture(input,async requests=>{
    for(const entry of requests)plan.push([String(entry.url),entry.isUrlSupportedByModel]);
    return download(requests);
  });
  return {plan,result};
}

function downloadCases(key,id){
  const rows=[];
  const host='https://cdn.example.com';
  const user=content=>({role:'user',content});
  const add=(content,params={})=>rows.push({source:{messages:[user(content)]},...params});
  for(const media of ['image/png','image','image/gif','application/pdf','text/plain','audio/wav','video/mp4']){
    for(const url of [host+'/file.png','http://cdn.example.com/a.png','https://youtu.be/abcd?time=1',
      'https://www.youtube.com/watch?v=abcd&time=1','https://generativelanguage.googleapis.com/v1beta/files/xyz']){
      add([text,file(media,url)],{mime:'image/jpeg'});
    }
    add([file(media,host+'/blob')],{png:true,mime:'application/octet-stream'});
  }
  add([file('image/png',host+'/slot'),file('application/pdf',host+'/slot')]);
  add([file('image/png',host+'/a'),file('image/png',host+'/a'),file('application/pdf',host+'/b')]);
  add([file('image/png','data:image/png;base64,AAEC'),file('application/pdf',ref)]);
  for(const config of [{max:2},{max:2,length:3},{status:403},{status:404}]){
    add([file('audio/mpeg',host+'/a')],config);
  }
  const url=host+'/asset.png';
  for(const item of [{type:'file-url',url},{type:'image-url',url},file('image/png',{type:'url',url})]){
    const call={type:'tool-call',toolName:'lookup',toolCallId:'a',input:{}};
    const output={type:'content',value:[text,item]};
    const result={type:'tool-result',toolName:'lookup',toolCallId:'a',output};
    rows.push({source:{messages:[user([text]),{role:'assistant',content:[call]},{role:'tool',content:[result]}]},
      mime:'image/png',png:true});
  }
  return rows.flatMap(input=>[false,true].map(stream=>({...input,key,id,stream,download:true})));
}
