import {convertToModelMessages} from 'ai';

const toolCallId='c';
const metadata={x:{cache:true}};
const part={type:'tool-run',toolCallId,input:{name:'one'},callProviderMetadata:metadata,resultProviderMetadata:{y:{n:2}}};
const final={...part,state:'output-available',output:{name:'result'}};
const text={type:'text',text:'Hi',providerMetadata:metadata};
const step={type:'step-start'};
const ack={type:'tool-result',toolCallId,toolName:'run',output:{type:'text',value:'waiting'}};
const running={...step,runningToolResults:[ack]};
const late={...step,lateToolCallIds:[toolCallId]};
const ask={id:'a',signature:'signed',requestReason:'why',descriptor:1,inputSchemaInput:null};
const grant={...ask,approved:true,reason:'yes'};
const deny={...ask,approved:false,reason:'no'};
const request={...part,state:'approval-requested',approval:ask};
const file={type:'file',filename:'f',mediaType:'text/plain',url:'data:text/plain;base64,QQ=='};
const mixed=[text,{...text,text:' again',providerMetadata:{x:{y:2}}},file,
  {...file,providerReference:{openai:'file_1'}},{...file,type:'reasoning-file'},
  {...text,type:'reasoning'},{type:'custom',kind:'a.b'},{type:'data-x',data:42},
  {type:'source-url',sourceId:'s',url:'https://example.invalid/'}];
const assistant=parts=>({role:'assistant',parts});
const user={role:'user',parts:[text]};

export async function testConversion(compareAsync) {
  const histories=[[],[user],[{role:'unknown',parts:[text]}],[assistant([request]),user],
    [assistant([step,text,{type:'steering-message',parts:[file,text]},step,text])],
    [assistant([running,final,late,text])],[assistant([running,final,step,text])],[assistant([running,final])],
    [assistant([running,{...part,state:'input-available'},step,text])],
    [assistant([{...final,type:'dynamic-tool',toolName:'gone',dynamic:false}])],
    ...['system','assistant','user'].map(role=>[{role,parts:mixed}])];
  for(const providerExecuted of [undefined,true,false]) for(const state of [
    {state:'input-streaming'},{state:'input-available'},request,
    {state:'approval-responded',approval:grant},{state:'approval-responded',approval:deny},
    {state:'output-error',errorText:'oops'},{state:'output-denied',approval:deny},
    {state:'output-available',output:42,approval:grant},{state:'output-available',output:'test'},
    {state:'output-available',output:false,preliminary:true},
  ]) histories.push([assistant([step,text,{...part,...state,providerExecuted},step,text])]);
  const cases=histories.flatMap(messages=>[true,false].flatMap(ignore=>[true,false].map(format=>[messages,ignore,format])));
  await compareAsync('convert-ui',cases,async ([messages,ignoreIncompleteToolCalls,format])=>{
    const options={ignoreIncompleteToolCalls};
    if(format) {
      options.convertDataPart=()=>({type:'text',text:'converted'});
      options.tools={run:{toModelOutput:()=>({type:'text',value:'formatted'})}};
    }
    try {return await convertToModelMessages(messages,options)}
    catch(error) {return {...error,message:error.message}}
  });
}
