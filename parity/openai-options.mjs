import {readFileSync} from 'node:fs';
import {compareRequests} from './provider-options.mjs';

const source=readFileSync(new URL('./node_modules/@ai-sdk/openai/src/openai-model-catalog.ts',import.meta.url),'utf8');
const listed=[...source.slice(source.indexOf('export const openaiModelDefinitions'),source.indexOf('const openaiLanguageModelRows'))
  .matchAll(/^  '([^']+)': \{/gm)].map(match=>match[1]);
const models=[...new Set([...listed,'o5','o5-mini','o10-pro','o1x','gpt-7','gpt-7-pro','gpt-5.9','gpt-5.9-chat','gpt-5-chat','gpt-5-chat-2026-01-01',
  'gpt-5-2026-01-01','gpt-6.3-astra-2026-12-01','gpt-6-luna-2026-01-01','gpt-5.','gpt-5-','gpt-4.1-2030-01-01','gpt-4.5','gpt-10','gpt-05','GPT-5',
  'openai.gpt-5.5','us.openai.gpt-6-sol','us-gov.openai.o3','eu.gpt-5','ft:gpt-4.1:x','gpt-4o-search-preview-2026-01-01','custom'])];
const schema=(properties,extra={})=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false,...extra});
const city={kind:'object',schema:schema({city:{type:'string'}})};
const levels=['provider-default','none','minimal','low','medium','high','xhigh'];
const efforts=['none','minimal','low','medium','high','xhigh','max'];

function modelRows(provider){
  const rows=[];
  for(const id of models){
    const add=(options,settings={},extra={})=>rows.push({provider,id,settings,...(options&&{providerOptions:{openai:options}}),...extra});
    for(const settings of [{},{temperature:.5},{topP:.5},{topK:3},{temperature:0,topP:1,seed:1,frequencyPenalty:.1,presencePenalty:.1,
      stopSequences:['x']},{maxOutputTokens:100}])for(const options of [null,{reasoningEffort:'none'},{forceReasoning:true},{forceReasoning:false}])
      add(options,settings,{instructions:'Be brief'});
    for(const reasoning of levels)for(const tools of [false,true]){
      add(null,{reasoning},{tools});
      add({reasoningEffort:'low'},{reasoning,temperature:.5},{tools});
    }
    for(const reasoningEffort of efforts)add({reasoningEffort},{temperature:.5,topP:.5},{tools:true});
    for(const serviceTier of ['auto','flex','priority','fast','ultrafast','default'])add({serviceTier});
    for(const logprobs of [true,false,3])for(const reasoningEffort of [undefined,'none'])add({logprobs,reasoningEffort});
    add({promptCacheRetention:'24h',promptCacheOptions:{mode:'explicit'}});
    add({logitBias:{50256:-100},maxCompletionTokens:20},{maxOutputTokens:10});
    add({maxCompletionTokens:20});
    add(null,{},{output:city});
  }
  return rows;
}

/** Schema keywords OpenAI rejects are rewritten or removed with a warning. */
function schemaRows(provider){
  const rows=[],ref={$ref:'#/$defs/item'},item={type:'object',properties:{a:{type:'string'}}};
  for(const keywords of [{propertyNames:{type:'string',pattern:'^a'}},{propertyNames:{minLength:1}},{propertyNames:true},{propertyNames:{type:'number'}},
    {pattern:'^a'},{pattern:'(?=a)b'},{pattern:'(?!a)b'},{pattern:'(?<=a)b'},{pattern:'(?<!a)b'},{pattern:'(?:a)b'},{pattern:'(?<n>a)'},
    {pattern:'[(?=a)]'},{pattern:'\\(?=a'},{pattern:'\\\\(?=a)'},{allOf:[ref]},{allOf:[ref],description:'d'},{allOf:[ref,ref]},
    {allOf:[{...ref,title:'t'}]},{anyOf:[{propertyNames:{type:'string'}},{type:'null'}]},{items:[{allOf:[ref]},{pattern:'(?=x)'}]},
    {additionalProperties:{allOf:[ref]}},{not:{allOf:[ref]}},{if:{allOf:[ref]},then:{pattern:'(?=x)'},else:true},
    {dependencies:{a:['b'],c:{allOf:[ref]}}},{patternProperties:{'(?=a)':{allOf:[ref]}}},{contains:{allOf:[ref]},additionalItems:{allOf:[ref]}}])
    rows.push({provider,output:{kind:'object',schema:schema({a:keywords},{$defs:{item}})}});
  for(const root of [{allOf:[{$ref:'#/$defs/item'}],$defs:{item}},{allOf:[{$ref:'#/definitions/a~1b'}],definitions:{'a/b':item},title:'T'},
    {allOf:[{$ref:'#/$defs/none'}],$defs:{item}},{allOf:[{$ref:'other'}]},{type:'object',properties:{},propertyNames:{type:'string'}}])
    rows.push({provider,output:{kind:'object',schema:root}});
  return rows;
}

const common={
  logprobs:[true,false,1,20,21,0,1.5,'x'],parallelToolCalls:[true,false,0],user:['u','',1],store:[true,false,'x'],
  metadata:[{},{a:'b'},{a:1},{['k'.repeat(65)]:'v'},{a:'v'.repeat(513)},{a:'v'.repeat(512)},'x'],
  serviceTier:['x'],strictJsonSchema:[true,false,1],textVerbosity:['low','x'],promptCacheKey:['k','',1],
  promptCacheOptions:[{},{mode:'implicit'},{mode:'explicit',ttl:'30m'},{ttl:'12h'},{mode:'x'},{prewarm:true},{comparisonResponseId:'r'},{extra:1},'x'],
  promptCacheRetention:['in_memory','24h','x'],safetyIdentifier:['s',1],systemMessageMode:['system','developer','remove','x'],forceReasoning:[1],
  reasoningEffort:['low','x','',1],reasoningSummary:['auto','detailed',1],
};
function optionRows(provider,values,combined){
  const rows=[];
  const add=(options,extra={})=>rows.push({provider,providerOptions:{openai:options},...extra});
  for(const [key,list] of Object.entries(values))for(const value of [...list,null])for(const id of ['gpt-4.1-mini','gpt-5.5']){
    add({[key]:value},{id});
    add({[key]:value},{id,tools:true,instructions:'Be brief',output:city});
  }
  for(const options of [null,1,'x',[],{},{unknown:1},...combined])for(const toolChoice of [undefined,'none','required',{type:'tool',toolName:'lookup'}])
    for(const strict of [undefined,true,false])add(options,{tools:true,toolChoice,strict});
  for(const strictJsonSchema of [undefined,true,false])for(const output of [city,{kind:'json'},{kind:'array',schema:{type:'string'}},
    {kind:'choice',options:['a','b']}])add({strictJsonSchema},{output});
  return rows;
}

export async function testOpenAIChatModels(compare){await compareRequests(compare,modelRows('chat'))}

export async function testOpenAIChatOptions(compare){
  await compareRequests(compare,[...schemaRows('chat'),...optionRows('chat',{...common,
    logitBias:[{},{50256:-100},{'1.5':1},{abc:1},{1:'x'},[]],maxCompletionTokens:[0,5,1.5,'x'],prediction:[{type:'content',content:'x'},{},'x',[]],
  },[{user:'u',store:true,metadata:{a:'b'},parallelToolCalls:false,textVerbosity:'low',promptCacheKey:'k',safetyIdentifier:'s',serviceTier:'auto'}])]);
}
