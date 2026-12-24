import {generateText,streamText} from 'ai';
import {outputModel} from './output-wire.mjs';

async function capture(input){
  let request;
  const model=outputModel(input,async(_,init)=>{
    request={body:JSON.parse(init.body),beta:init.headers['anthropic-beta']};
    return Response.json({},{status:400});
  });
  const options={model,...input.source,maxRetries:0,onError:()=>{},
    experimental_download:async requests=>requests.map(()=>null)};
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
  }
}
