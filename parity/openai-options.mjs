import {readFileSync} from 'node:fs';
import {compareRequests} from './provider-options.mjs';
import {project,run} from './replay-agent.mjs';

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
      stopSequences:['x']},{stopSequences:[]},{maxOutputTokens:100}])for(const options of [null,{reasoningEffort:'none'},{forceReasoning:true},{forceReasoning:false}])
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

export async function testOpenAIResponsesModels(compare){await compareRequests(compare,modelRows('responses'))}

export async function testOpenAIResponsesOptions(compare){
  const text={type:'json_schema',name:'answer',schema:schema({city:{type:'string',pattern:'(?=a)b'}})};
  const compaction=[{type:'compaction',compactThreshold:1000}];
  await compareRequests(compare,[...schemaRows('responses'),...optionRows('responses',{...common,
    conversation:['c','',1],include:[[],['reasoning.encrypted_content'],['file_search_call.results','message.output_text.logprobs'],
      ['web_search_call.action.sources'],'x'],includeWebSearchSources:[true,false,1],instructions:['Be kind','',1],maxToolCalls:[0,3,1.5,'x'],
    metadata:[{a:1},'x',[],1],previousResponseId:['r','',1],reasoningEffort:['low','none','anything','',1],
    reasoningEffortUpdate:['none','low','minimal','max','x'],reasoningMode:['standard','pro','x'],reasoningContext:['auto','all_turns','x'],
    promptCacheOptions:[{},{mode:'implicit'},{ttl:'12h',prewarm:true,comparisonResponseId:'r'},{ttl:'1h'},{prewarm:1},{extra:1},'x'],
    passThroughUnsupportedFiles:[true,false,1],truncation:['auto','disabled','x'],
    textFormat:[{type:'text'},text,{...text,strict:false,description:'d'},{...text,name:''},{...text,name:'a b'},{...text,name:'n'.repeat(65)},
      {type:'json_schema',name:'a'},{type:'x'},{...text,extra:1}],
    contextManagement:[[],compaction,[{type:'x',compactThreshold:1}],[{type:'compaction'}],{}],compactionTrigger:[true,false,1],
    allowedTools:[{toolNames:['lookup']},{toolNames:['lookup','other'],mode:'required'},{toolNames:['other']},{toolNames:[]},{toolNames:['lookup'],mode:'x'},{}],
  },[{conversation:'c',previousResponseId:'r'},{store:false,previousResponseId:'r',include:['reasoning.encrypted_content']},
    {allowedTools:{toolNames:['lookup']}},{user:'u',store:true,metadata:{a:'b'},parallelToolCalls:false,textVerbosity:'low',serviceTier:'auto'}])]);
  // Rules that depend on several settings.
  const rows=[];
  for(const id of ['gpt-5.5','gpt-5.4-2026-03-05','gpt-6-sol','gpt-6-astra','gpt-4.1'])for(const reasoningEffortUpdate of ['none','low','max'])
    for(const extra of [{},{reasoningMode:'pro'},{contextManagement:[]},{contextManagement:compaction},{truncation:'auto'},{truncation:'disabled'},
      {reasoningEffort:'none'},{reasoningEffort:'low',logprobs:3},{logprobs:true,include:['file_search_call.results']},{compactionTrigger:true}])
      rows.push({provider:'responses',id,settings:{temperature:.5,topP:.5},providerOptions:{openai:{reasoningEffortUpdate,...extra}},instructions:'Be brief'});
  for(const id of ['gpt-5.5','gpt-4.1'])for(const reasoningSummary of [undefined,null,'auto'])for(const reasoning of [undefined,'none','high'])
    for(const store of [undefined,true,false])rows.push({provider:'responses',id,settings:{reasoning},providerOptions:{openai:{reasoningSummary,store}}});
  for(const textFormat of [{type:'text'},text])for(const textVerbosity of [undefined,'high'])for(const output of [undefined,city])
    rows.push({provider:'responses',providerOptions:{openai:{textFormat,textVerbosity}},output});
  await compareRequests(compare,rows);
}

/** History already held by a conversation or an earlier response is not sent again. */
export async function testOpenAIStoredHistory(compare){
  const mark=itemId=>({providerOptions:{openai:{itemId}}}),user=content=>({role:'user',content}),rows=[];
  const say={type:'text',text:'Hello'},call={type:'tool-call',toolCallId:'c1',toolName:'lookup',input:{city:'Rome'}};
  const result={role:'tool',content:[{type:'tool-result',toolCallId:'c1',toolName:'lookup',output:{type:'text',value:'ok'}}]};
  const think={type:'reasoning',text:'plan',providerOptions:{openai:{itemId:'rs',reasoningEncryptedContent:'e'}}};
  const loose={type:'reasoning',text:'plan',providerOptions:{openai:{reasoningEncryptedContent:'e'}}};
  const search=[{type:'tool-call',toolCallId:'ws',toolName:'web_search',input:{},providerExecuted:true,...mark('ws')},
    {type:'tool-result',toolCallId:'ws',toolName:'web_search',output:{type:'json',value:{action:{type:'search',query:'x'},sources:[]}},...mark('ws')}];
  const code=[{type:'tool-call',toolCallId:'ci',toolName:'code_interpreter',input:{code:'1',containerId:'k'},providerExecuted:true,...mark('ci')},
    {type:'tool-result',toolCallId:'ci',toolName:'code_interpreter',output:{type:'json',value:{outputs:[]}},...mark('ci')}];
  const program=[{type:'tool-call',toolCallId:'p',toolName:'programmatic_tool_calling',input:{code:'1',fingerprint:'f'},providerExecuted:true,...mark('pc')},
    {type:'tool-result',toolCallId:'p',toolName:'programmatic_tool_calling',output:{type:'json',value:{result:'r',status:'completed'}},...mark('po')}];
  const files=[{type:'tool-call',toolCallId:'fs',toolName:'file_search',input:{},providerExecuted:true,...mark('fs')},
    {type:'tool-result',toolCallId:'fs',toolName:'file_search',output:{type:'json',value:{queries:[],results:null}},...mark('fs')}];
  const denied=[search[0],{...search[1],output:{type:'execution-denied',reason:'no'}}];
  const compacted={type:'custom',kind:'openai.compaction',providerOptions:{openai:{itemId:'cmp',encryptedContent:'e'}}};
  const turns=[[say],[{...say,...mark('msg')}],[think,{...say,...mark('msg')}],[loose,say],[call],[{...call,...mark('fc')}],[think,{...call,...mark('fc')}],
    [{...say,...mark('msg')},{...call,...mark('fc')}],[say,{...call,...mark('fc')}],[...search,{...say,...mark('msg')}],[...code,say],[compacted,say],[think],program,files,denied,
    [code[0],search[0],code[1],search[1]],[code[0],say],[code[1],say],[{...code[0],input:{}},code[1]]];
  for(const id of ['gpt-4.1-mini','gpt-5.5'])for(const options of [{},{store:false},{conversation:'c'},{conversation:'c',store:false},{conversation:''},
    {previousResponseId:'r'},{previousResponseId:'r',store:false},{conversation:'c',previousResponseId:'r'},{forceReasoning:true},{forceReasoning:false}])
    for(const content of turns)rows.push({provider:'responses',id,tools:true,providerOptions:{openai:options},
      messages:[user('Hi'),{role:'assistant',content},...(content.some(part=>part.toolName==='lookup')?[result]:[]),user('Again')]});
  for(const passThroughUnsupportedFiles of [undefined,true,false])for(const mediaType of ['text/csv','application/pdf','image/png'])
    // The SDK downloads a URL that OpenAI cannot read itself.
    for(const data of ['YQ==',...(mediaType==='text/csv'?[]:[new URL('https://example.com/a')])])for(const filename of ['a.csv',undefined])rows.push({provider:'responses',providerOptions:{openai:{passThroughUnsupportedFiles}},
      messages:[user([{type:'file',mediaType,data,filename}])]});
  await compareRequests(compare,rows);
}

/** Token scores reach the step's provider metadata only when the call asked for them. */
export async function testOpenAILogprobs(compare){
  const cases=[],usage={input_tokens:3,output_tokens:1,total_tokens:4};
  const scores=token=>[{token,logprob:-.5,bytes:[1],top_logprobs:[{token,logprob:-.5,bytes:[1]},{token:'x',logprob:-2}]}];
  const sse=(...frames)=>({status:200,headers:{'content-type':'text/event-stream'},body:frames.map(frame=>'data: '+JSON.stringify(frame)+'\n\n').join('')});
  const json=body=>({status:200,headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  const part=(text,logprobs)=>({type:'output_text',text,annotations:[],...(logprobs!==undefined&&{logprobs})});
  const response=content=>({id:'resp',created_at:1700000000,model:'gpt-4.1-mini',status:'completed',service_tier:'default',usage,output:[
    {type:'message',role:'assistant',id:'msg',content}]});
  for(const logprobs of [undefined,true,false,3])for(const lists of [[undefined],[null],[[]],[scores('a')],[scores('a'),scores('b')],[undefined,scores('b')]]){
    const texts=['a','b'].slice(0,lists.length),providerOptions={openai:{logprobs}};
    const done=response(texts.map((text,i)=>part(text,lists[i])));
    for(const terminal of ['response.completed','response.incomplete','response.failed']){
      const reply=sse({type:'response.created',response:{id:'resp',created_at:1700000000,model:'gpt-4.1-mini'}},
        {type:'response.output_item.added',output_index:0,item:{type:'message',id:'msg'}},
        ...texts.map((delta,i)=>({type:'response.output_text.delta',item_id:'msg',output_index:0,content_index:0,delta,...(lists[i]!==undefined&&{logprobs:lists[i]})})),
        {type:'response.output_item.done',output_index:0,item:done.output[0]},
        {type:terminal,response:{...done,...(terminal==='response.failed'&&{error:{code:'server_error',message:'failed'}})}});
      // A failed response is requested again.
      cases.push({provider:'responses',id:'gpt-4.1-mini',providerOptions,first:{attempts:[reply,reply]},second:{attempts:[]}});
    }
    cases.push({provider:'responses',id:'gpt-4.1-mini',providerOptions,buffered:true,first:{attempts:[json(done)]},second:{attempts:[]}});
    const wrap=list=>list===undefined?{}:{logprobs:list&&{content:list,refusal:null}};
    cases.push({provider:'chat',id:'gpt-4.1-mini',providerOptions,buffered:true,second:{attempts:[]},first:{attempts:[json({id:'r',created:1700000000,model:'m',
      choices:[{index:0,message:{role:'assistant',content:'a'},finish_reason:'stop',...wrap(lists.at(-1))}],usage:{prompt_tokens:3,completion_tokens:1,total_tokens:4}})]}});
    cases.push({provider:'chat',id:'gpt-4.1-mini',providerOptions,second:{attempts:[]},first:{attempts:[sse(
      ...texts.map((content,i)=>({id:'r',choices:[{index:0,delta:{content},...wrap(lists[i])}]})),{choices:[{index:0,delta:{},finish_reason:'stop'}]})]}});
  }
  await compare('replay-agent',cases,run,project);
}
