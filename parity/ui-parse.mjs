import * as ai from 'ai';
import * as ui from 'ai/ui';
import {z} from 'zod';
import assert from 'node:assert/strict';

const granted={id:'a',approved:true},denied={id:'a',approved:false};
const payload={name:'Hi',unknown:1};
const base={type:'tool-run',toolCallId:'c',input:{name:'Hi'}};
const states=[
  {state:'input-streaming',inputEncoding:'text'},
  {state:'input-available'},
  {state:'approval-requested',approval:{id:'a',signature:'signature',descriptor:1}},
  {state:'approval-responded',approval:granted},
  {state:'output-available',output:true},
  {state:'output-error',errorText:'oops'},
  {state:'output-denied',approval:denied},
];
const parts=[
  {type:'text',text:'Hi'},{type:'reasoning',text:'r'},{type:'step-start'},
  {type:'source-url',sourceId:'src',url:'test'},{type:'source-document',mediaType:'text/plain',sourceId:'src',title:'Doc'},
  {type:'steering-message',id:'s',parts:[{type:'text',text:'Hi'}]},
  {type:'data-test',id:'d',data:payload},{type:'custom',kind:'x'},
  {type:'file',url:'test',mediaType:'image/png'},{type:'reasoning-file',url:'test',mediaType:'image/png'},
  ...states.flatMap(state=>[{...base,...state},{...base,...state,type:'dynamic-tool',toolName:'run'}]),
];
const message=(part,role='assistant')=>[{id:'m',role,parts:part?[part]:[],extra:true,metadata:payload}];
export async function testMessages(compareAsync) {
  const cases=[null,[],message(null),message(null,'user'),message(null,'system')];
  for(const part of parts) {
    cases.push(message(part));
    for(const key of new Set([...Object.keys(part),'title','state','id','output','inputEncoding','providerMetadata',
      'callProviderMetadata','resultProviderMetadata','toolMetadata','providerReference','dynamic','providerExecuted',
      'preliminary','errorText','approval','citations','runningToolResults','lateToolCallIds'])) {
      for(const value of [null,false,1,'test',{},[]]) cases.push(message({...part,[key]:value}));
      const missing={...part};delete missing[key];cases.push(message(missing));
    }
  }
  const normalized=[[false,null],[false,message(null)],...[...parts].map(part=>[false,message({...part,unknown:1})])];
  const {nestedCases}=await import('./chat-decoder.mjs');
  for(const fields of nestedCases) {
    const part=fields.type==='text-end' ? {...fields,type:'text',text:'Hi'} : {...fields,type:'step-start'};
    normalized.push([false,message(part)],[true,message(part)]);
  }
  for(const part of parts) normalized.push([true,message(part)]);
  for(const state of states) for(const type of ['tool-run','tool-gone']) for(const input of [null,{},'x',{name:'Hi'}]) {
    normalized.push([true,message({...base,...state,type,input})]);
  }
  for(const data of [null,payload,{},'x']) for(const type of ['data-missing','data-test']) {
    normalized.push([true,message({type,id:'d',data})]);
  }
  for(const inputSchemaInput of [null,payload,{name:'Hi'},{name:'Changed'}]) {
    normalized.push([true,message({...base,state:'approval-responded',approval:{...granted,inputSchemaInput}})]);
  }
  for(const text of [
    '[{"id":"m","role":"assistant","parts":[{"type":"text","text":"Hi","providerMetadata":{"__proto__":{"x":1},"a":{"b":1}}}],"extra":1}]',
    '[{"id":"m","role":"assistant","metadata":{"name":"Hi"},"parts":[{"type":"text","text":"Hi","providerMetadata":{"__proto__":{"x":1},"a":{"b":1}}}]}]',
    '[{"id":"m","role":"assistant","parts":[{"type":"file","url":"u","mediaType":"m","providerReference":{"__proto__":"x","a":"b"},"providerMetadata":{"__proto__":{"a":1},"a":{"b":1}}}]}]',
    '[{"id":"m","role":"assistant","metadata":{"name":"Hi"},"parts":[{"type":"text","text":"Hi","citations":[{"source":{"type":"source","sourceType":"url","id":"s","url":"u","providerMetadata":{"__proto__":{"a":1},"a":{"b":1}},"extra":2},"extra":3}]}]}]',
    '[{"id":"m","role":"assistant","parts":[{"type":"tool-run","toolCallId":"c","state":"output-available","input":{"name":"Hi"},"output":true,"toolMetadata":{"__proto__":1,"a":2},"callProviderMetadata":{"__proto__":{"x":1},"x":{"a":1}}}]}]',
    '[{"id":"m","role":"assistant","metadata":{"name":"Hi"},"parts":[{"type":"tool-run","toolCallId":"c","state":"output-available","input":{"name":"Hi"},"output":true,"toolMetadata":{"__proto__":1,"a":2},"callProviderMetadata":{"__proto__":{"x":1},"x":{"a":1}}}]}]',
  ]) normalized.push([false,JSON.parse(text)]);
  normalized.push([true,JSON.parse('[{"id":"m","role":"assistant","metadata":{"name":"Hi"},"parts":[{"type":"text","text":"Hi","providerMetadata":{"__proto__":{"x":1},"a":{"b":1}}},{"type":"file","url":"u","mediaType":"m","providerReference":{"__proto__":"x","a":"b"}}]}]')]);
  for(const part of [
    {type:'tool-run',state:'input-available',toolCallId:'c'},
    {type:'tool-run',state:'output-available',toolCallId:'c',input:{name:'Hi'}},
    {type:'tool-run',state:'output-error',toolCallId:'c'},
    {type:'data-test'}, {type:'data-missing',data:1}, {type:'data-',data:null},
  ]) normalized.push([false,message(part)],[true,message(part)]);
  for(const metadata of [null,[],{name:'Hi'}]) {
    normalized.push([false,[{id:'m',role:'user',parts:[{type:'text',text:'Hi'}],metadata}]],
      [true,[{id:'m',role:'user',parts:[{type:'text',text:'Hi'}],metadata}]]);
  }
  const shape=z.object({name:z.string()});
  const options={metadataSchema:shape,dataSchemas:{test:shape},tools:{run:{inputSchema:shape,outputSchema:z.boolean()}}};
  for(const sdk of [ai,ui]) {
    await compareAsync('ui-valid',cases,async messages=>(await sdk.safeValidateUIMessages({messages})).success);
    await compareAsync('ui-parse',normalized,async ([strict,messages])=>{
      const args={messages,...(strict?options:{})};
      const out=await sdk.safeValidateUIMessages(args);
      if(out.success) {
        assert.deepEqual(out.data,await sdk.validateUIMessages(args));
        return out.data;
      }
      const error=out.error;
      if(error.name==='AI_InvalidArgumentError') return {...error,message:error.message};
      return [error.name,error.context];
    });
  }
}
