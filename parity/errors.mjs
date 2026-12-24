import * as ai from 'ai';
import {MockVideoModelV4,MockLanguageModelV4} from 'ai/test';

function diagnostic(error) {
  const view={...error,message:error.message};
  if(error.errors) {
    view.errors=error.errors.map(diagnostic);
    view.lastError=diagnostic(error.lastError);
  }
  return view;
}

export async function testErrors(compareAsync) {
  const statuses=[400,401,408,409,429,500,502,504];
  const fields=statusCode=>({statusCode,url:'https://example.invalid',requestBodyValues:{},responseHeaders:{'Retry-After-Ms':'0'}});
  const cases=[
    ...[200,204,205].flatMap(status=>[true,false].map(reconnect=>['http',status,reconnect,false])),
    ['http',200,false,true],['http',200,true,true],
    ['video',[],{modelId:'a'}],['video',[{type:'uploaded'}],{modelId:'b'}],
    ...statuses.flatMap(status=>[0,1,2].flatMap(limit=>[
      ['retry',limit,fields(status),fields(502),fields(409)],
      ['retry',limit,fields(429),fields(status),fields(401)],
    ])),
    ['retry',2,{...fields(500),isRetryable:false}],
    ['retry',1,{...fields(400),isRetryable:true},fields(400)],
  ];
  await compareAsync('sdk-error',cases,async ([kind,value,...rest])=>{
    try {
      if(kind==='http') {
        const [reconnect,present]=rest;
        const client=new ai.DefaultChatTransport({fetch:async()=>new Response(present?'':null,{status:value})});
        const options={chatId:'test',trigger:'submit-message',messages:[]};
        return !!await (reconnect?client.reconnectToStream(options):client.sendMessages(options));
      }
      if(kind==='video') {
        const model=new MockVideoModelV4({doGenerate:async()=>({videos:value,response:rest[0],warnings:[]})});
        return (await ai.experimental_generateVideo({model,prompt:'fixture'})).video;
      }
      let i=0;
      const model=new MockLanguageModelV4({doGenerate:async()=>{
        throw new ai.APICallError({message:'failed '+(i+2),...rest[i++]});
      }});
      await ai.generateText({model,prompt:'fixture',maxRetries:value});
    } catch (error) {return diagnostic(error)}
    throw new Error('expected failure');
  });
}
