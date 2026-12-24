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

// Hosts, paths and prefixes combined the way `new URL` receives them. Hosts that
// need IDNA mapping and long-form IPv6 addresses are outside the Blood normalizer.
const hosts=['example.com','EXAMPLE.com:443','exa mple.com','a<b.com','a%41.com','a%zz.com','%2e%2e','127.1',
  '0x7f.1','2130706433','1.2.3.256','[::1]','[bad','a:b@h.com','a b:c d@h.com','@h.com','h.com:','h.com:99999',
  'h.com:0','h.com:080','a..b','.','a^b.com','a|b.com','a\\b.com','','user@','h.com.'];
const tails=['','/','/a b','/a/../../b','/%2e%2e/x','/%2E/y','/a//b','/é?q=é#é',"/?q='a'",'/a|b^c`d{e}','?x','#y',
  '/a\\b','/a/.','/..'];
const urls=[...new Set([
  ...['https://','HTTP://','https:','https:/','https:///','ws://','ftp://'].flatMap(start=>hosts.map(host=>start+host+'/p')),
  ...['https://h.com','file:///c:','file://host','foo://H.com','data:text/plain,','mailto:a@b'].flatMap(start=>tails.map(tail=>start+tail)),
  '','a','//h.com','javascript:alert(1)','JavaScript:alert(1)',' https://h.com ','ht\ntps://h.com','1http://h',
  'blob:https://h.com/x','data:text/plain;base64,QQ== ','foo:','foo:bar/../baz','file:c:/x','file:/a/../b',
  'file://LOCALHOST/x','file:///C|/x'])];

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
  const withAck=(acks)=>assistant([{...step,runningToolResults:acks},final]);
  const extraHistories=[
    [{role:'assistant',id:'m',parts:[{type:'reasoning',text:'r',providerMetadata:null}]}],
    [{role:'assistant',id:'m',parts:[{type:'reasoning-file',url:'https://example.com',mediaType:'text/plain',providerMetadata:null}]}],
    [{role:'user',id:'m',parts:[{type:'file',url:'https://example.com',mediaType:'text/plain',providerMetadata:null}]}],
    [{role:'assistant',id:'m',parts:[{type:'file',url:'https://example.com/a/../b',mediaType:'text/plain',filename:null}]}],
    [{role:'user',id:'m',parts:[{type:'file',url:'https://example.com',mediaType:'text/plain',providerReference:null}]}],
    [{role:'assistant',id:'m',parts:[{type:'file',url:'HTTPS://EXAMPLE.COM:443/a b',mediaType:'text/plain'}]}],
    [assistant([{...part,state:'approval-requested',approval:{id:null,isAutomatic:null,requestReason:null,signature:null,inputSchemaInput:null}}])],
    [assistant([{...part,state:'approval-requested',approval:{id:'a',isAutomatic:true,requestReason:'why',signature:'sig',inputSchemaInput:{x:1}}}])],
    [assistant([{...part,state:'approval-responded',approval:{id:null,approved:true,reason:null}}])],
    [assistant([{...part,state:'approval-responded',approval:{id:'a',approved:null}}])],
    [assistant([{...part,state:'output-error',errorText:null}])],
    [assistant([{...part,state:'output-error',errorText:5}])],
    [assistant([{...part,state:'output-error',errorText:{a:1}}])],
    [assistant([{...part,state:'output-error'}])],
    [assistant([{...part,state:'output-error',input:null,rawInput:null}])],
    [assistant([{...part,state:'output-error',input:null,rawInput:'raw'}])],
    [assistant([{...part,state:'output-denied',approval:{id:'a',approved:false,reason:null}}])],
    [withAck([ack])],
    [withAck([{...ack,output:{type:'text',value:'first'}},{...ack,output:{type:'text',value:'last'}}])],
    [withAck([{...ack,output:{type:'text',value:'first'}},{...ack,toolName:'other',output:{type:'text',value:'other'}}])],
    [withAck([{...ack,toolName:'other'},{...ack,output:{type:'text',value:'last'}}])],
    [assistant([{...step,runningToolResults:[{...ack,output:{type:'text',value:'first'}},{...ack,output:{type:'text',value:'last'}}]},final,{...step,lateToolCallIds:['c']}])],
    [assistant([{...step,runningToolResults:[{...ack,toolName:'other'},ack]},final,{...step,lateToolCallIds:['c']}])],
    [assistant([{...step,runningToolResults:[{...ack,output:{type:'text',value:'first'}},{...ack,output:{type:'text',value:'last'}}]},final])],
    [assistant([{...step,runningToolResults:[ack]},final,{...step,lateToolCallIds:['c']}])],
    [assistant([{...step,runningToolResults:[ack]},final,{...step}, {...step,runningToolResults:[ack]},{...final,output:2},{...step,lateToolCallIds:['c']}])],
    ...['true',1,'x',{},[]].map((preliminary,index)=>[assistant([{...step,runningToolResults:[ack]},final,{...final,state:'output-available',output:index+10,preliminary}])]),
    [{role:'system',id:'m',parts:[{type:'text',text:'Hi',providerMetadata:'xy'},{type:'text',text:' there',providerMetadata:['a','b']}]}],
    [{role:'system',id:'m',parts:[{type:'text',text:null},{type:'text'}]}],
    [{role:'system',id:'m',parts:[{type:'text',text:5}]}],
    [assistant([final,{type:'steering-message',id:'s',parts:[{type:'file',url:'https://example.com',mediaType:'text/plain',filename:null,providerReference:null}]},text])],
    [assistant([{type:'steering-message',id:'s',parts:[{type:'file',url:'https://example.com/a/../b',mediaType:'text/plain'}]}])],
    [{role:'assistant',id:'m',parts:[{type:'file',url:'https://example.com',mediaType:'text/plain','providerReference':{openai:'f'}}]}],
    [{role:null,id:'m',parts:[]}],[{id:'m',parts:[]}],[{role:1,id:'m',parts:[]}],
  ];
  histories.push(...extraHistories);
  const cases=histories.flatMap(messages=>[true,false].flatMap(ignore=>[true,false].map(format=>[messages,ignore,format])));
  cases.push(...urls.map(url=>[[{role:'user',parts:[{type:'file',url,mediaType:'text/plain'}]}],false,false]));
  await compareAsync('convert-ui',cases,async ([messages,ignoreIncompleteToolCalls,format])=>{
    const options={ignoreIncompleteToolCalls};
    if(format) {
      options.convertDataPart=()=>({type:'text',text:'converted'});
      options.tools={run:{toModelOutput:()=>({type:'text',value:'formatted'})}};
    }
    try {return await convertToModelMessages(messages,options)}
    catch(error) {return {...error,name:error.name,message:error.message}}
  });
}
