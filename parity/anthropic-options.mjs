import {readFileSync} from 'node:fs';
import {compareRequests} from './provider-options.mjs';

const source=readFileSync(new URL('./node_modules/@ai-sdk/anthropic/src/anthropic-model-catalog.ts',import.meta.url),'utf8');
const listed=[...source.slice(source.indexOf('const languageModelDefinitions')).matchAll(/^  '(claude-[^']+)': \{/gm)].map(match=>match[1]);
const models=[...new Set([...listed,'claude-future-9','claude-opus-5-9','claude-sonnet-5-7','claude-haiku-5-6','claude-fable-6',
  'us.anthropic.claude-sonnet-4-5-20250929-v1:0','anthropic.claude-opus-5-6-v1','claude-sonnet-4@20250514','claude-opus-4@20250514',
  'claude-sonnet-4','claude-3-5-sonnet-20241022','claude-3-opus','claude-2.1','claude-v2:1','claude-instant-1.2','claude-instant','minimax-m2'])];
const schema=(properties,extra={})=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false,...extra});
const city={kind:'object',schema:schema({city:{type:'string',minLength:2}})};
const open={kind:'object',schema:schema({data:{type:'object',additionalProperties:{type:'string'}}})};
const efforts=['low','medium','high','xhigh','max'];
const levels=['provider-default','none','minimal','low','medium','high','xhigh'];

export async function testAnthropicModels(compare){
  const rows=[];
  for(const id of models){
    const add=(options,settings={},extra={})=>rows.push({provider:'anthropic',id,settings,
      ...(options&&{providerOptions:{anthropic:options}}),...extra});
    for(const settings of [{},{temperature:.5},{topP:.5},{topK:3},{temperature:.5,topP:.5,topK:3},{maxOutputTokens:100},
      {maxOutputTokens:1000000},{temperature:1.5},{temperature:-1},{stopSequences:['x']},{stopSequences:[]},{seed:1,frequencyPenalty:.1,presencePenalty:.1}])add(null,settings);
    for(const reasoning of levels){
      add(null,{reasoning});
      add(null,{reasoning,temperature:.5,topP:.5,topK:3,maxOutputTokens:5000});
      add({effort:'medium'},{reasoning});
      add({thinking:{type:'disabled'}},{reasoning});
    }
    for(const thinking of [{type:'adaptive'},{type:'adaptive',display:'titles'},{type:'enabled'},{type:'enabled',budgetTokens:2000},
      {type:'disabled'},{type:'between_tools'},{blockBinding:{prefixMismatchBehavior:'error'}}]){
      add({thinking});
      add({thinking},{temperature:.5,topP:.5,topK:3,maxOutputTokens:200},{tools:true,toolChoice:'required'});
      for(const effort of efforts)add({thinking,effort});
    }
    for(const structuredOutputMode of [undefined,'auto','outputFormat','jsonTool'])for(const output of [city,open]){
      add({structuredOutputMode},{},{output});
      add({structuredOutputMode,disableParallelToolUse:false},{},{output,tools:true});
    }
    for(const strict of [true,false])for(const toolChoice of [undefined,'none','required',{type:'tool',toolName:'lookup'}]){
      add(null,{},{tools:true,strict,toolChoice});
      add({disableParallelToolUse:true},{},{tools:true,strict,toolChoice,output:city});
    }
  }
  await compareRequests(compare,rows);
}

export async function testAnthropicOptions(compare){
  const rows=[];
  const add=(options,extra={})=>rows.push({provider:'anthropic',providerOptions:{anthropic:options},...extra});
  const skill={type:'anthropic',skillId:'pdf'};
  const custom={type:'custom',providerReference:{anthropic:'skill_1',openai:'x'},version:'latest'};
  const server={type:'url',name:'docs',url:'https://example.invalid/mcp'};
  const values={
    thread:[{type:'create'},{type:'continue',previousMessageId:'msg'},{type:'continue',previousMessageId:''},{type:'continue'},{type:'other'}],
    sendReasoning:[true,false,'x'],structuredOutputMode:['auto','x'],includePings:[true,false,1],midConversationSystemMessages:[true,false,1],
    thinking:[{type:'adaptive',display:'omitted'},{type:'adaptive',display:'updates'},{type:'adaptive',display:'x'},{type:'x'},{},'adaptive',
      {type:'adaptive',blockBinding:{prefixMismatchBehavior:'drop_block'}},{type:'enabled',blockBinding:{prefixMismatchBehavior:'error'}},
      {type:'enabled',budgetTokens:'1'},{type:'enabled',budgetTokens:0},{type:'enabled',budgetTokens:1.5},{blockBinding:{}},{type:'adaptive',extra:1}],
    disableParallelToolUse:[true,false,0],
    cacheControl:[{type:'ephemeral'},{type:'ephemeral',ttl:'1h'},{type:'ephemeral',ttl:'2h'},{type:'ephemeral',extra:1},{}],
    metadata:[{userId:'u'},{userId:''},{},{userId:1},{userId:'u',extra:1}],
    mcpServers:[[],[server],[{...server,authorizationToken:'t',toolConfiguration:{enabled:true,allowedTools:['a']}},server],
      [{...server,authorizationToken:null,toolConfiguration:null}],[{...server,toolConfiguration:{}}],
      [{...server,toolConfiguration:{enabled:null,allowedTools:null}}],[{...server,type:'x'}],[{type:'url',name:'a'}],{},[{...server,extra:1}]],
    container:[{},{id:'c'},{id:''},{id:'c',skills:[]},{skills:[skill]},{id:'c',skills:[{...skill,version:'1'},custom]},
      {skills:[{type:'custom',providerReference:{openai:'x'}}]},{skills:[{type:'anthropic'}]},{id:1},{skills:[{...skill,extra:1}],extra:1}],
    toolStreaming:[true,false,1],effort:[...efforts,'x',''],
    taskBudget:[{type:'tokens',total:20000},{type:'tokens',total:50000,remaining:0},{type:'tokens',total:19999},{type:'tokens',total:20000.5},
      {type:'tokens',total:30000,remaining:-1},{total:30000},{type:'tokens',total:30000,extra:1}],
    speed:['fast','standard','x'],serviceTier:['auto','standard_only','standard','priority','x'],inferenceGeo:['us','global','eu'],
    fallbacks:['default',[],[{model:'a'}],[{model:'a',max_tokens:5,thinking:{type:'x'},output_config:{a:1},speed:'fast',extra:1}],
      [{model:'a',max_tokens:1.5}],[{}],'x'],
    anthropicBeta:[[],['b1','b2'],['b1','b1','structured-outputs-2025-11-13'],[1],'b'],
    safeguards:[[],[{type:'dangerous_tool_use'}],[{type:'dangerous_tool_use',classifierContext:{a:1}}],[{type:'x'}],
      [{type:'dangerous_tool_use',classifierContext:{}}]],
    compaction:[{type:'summarize'},{type:'summarize',instructions:'Short'},{type:'summarize',instructions:''},{type:'x'},{}],
    contextManagement:[{edits:[]},{edits:[{type:'clear_tool_uses_20250919'}]},{edits:[{type:'clear_tool_uses_20250919',
      trigger:{type:'input_tokens',value:5},keep:{type:'tool_uses',value:1},clearAtLeast:{type:'input_tokens',value:2},clearToolInputs:true,
      excludeTools:['a']}]},{edits:[{type:'clear_tool_uses_20250919',trigger:{type:'tool_uses',value:5},clearToolInputs:false,excludeTools:[]}]},
      {edits:[{type:'clear_thinking_20251015'},{type:'clear_thinking_20251015',keep:'all'},
        {type:'clear_thinking_20251015',keep:{type:'thinking_turns',value:2}}]},
      {edits:[{type:'compact_20260112'},{type:'compact_20260112',trigger:{type:'input_tokens',value:9},pauseAfterCompaction:true,instructions:'x'}]},
      {edits:[{type:'x'}]},{edits:[{type:'clear_thinking_20251015',keep:'some'}]},{}],
  };
  for(const [key,list] of Object.entries(values))for(const value of [...list,null]){
    add({[key]:value});
    add({[key]:value},{tools:true,instructions:'Be brief'});
  }
  for(const options of [null,1,'x',[],{},{unknown:1},{compaction:{type:'summarize'},contextManagement:{edits:[]}},
    {thread:{type:'create'},compaction:{type:'summarize'}},{thread:{type:'create'},cacheControl:{type:'ephemeral'}},
    {thread:{type:'create'},contextManagement:{edits:[{type:'clear_thinking_20251015',keep:'all'}]}},
    {thread:{type:'create'},contextManagement:{edits:[{type:'clear_thinking_20251015'}]}},
    {thread:{type:'continue',previousMessageId:'m'},anthropicBeta:['b'],toolStreaming:false},
    {speed:'fast',taskBudget:{type:'tokens',total:20000},effort:'low',thinking:{type:'adaptive',display:'updates'},fallbacks:'default',
      mcpServers:[server],container:{skills:[skill]},safeguards:[{type:'dangerous_tool_use'}],compaction:{type:'summarize'},anthropicBeta:['z']}]){
    add(options);
    for(const output of [city,open,{kind:'json'}])add(options,{output,tools:true});
    for(const toolChoice of ['none','required',{type:'tool',toolName:'lookup'}])add(options,{tools:true,toolChoice});
  }
  for(const toolChoice of ['none',{type:'tool',toolName:'lookup'},'required'])for(const thinking of [undefined,{type:'enabled'}])
    for(const output of [undefined,open])add({mcpServers:[server,{...server,toolConfiguration:{enabled:true,allowedTools:['a']}}],thinking},
      {tools:true,toolChoice,output});
  // Reasoning in the history is left out on request.
  const thought=(text,anthropic)=>({type:'reasoning',text,...(anthropic&&{providerOptions:{anthropic}})});
  const signed=thought('plan',{signature:'s'}),user=content=>({role:'user',content});
  const call={type:'tool-call',toolCallId:'c1',toolName:'lookup',input:{city:'Oslo'}};
  const result={role:'tool',content:[{type:'tool-result',toolCallId:'c1',toolName:'lookup',output:{type:'text',value:'ok'}}]};
  for(const sendReasoning of [undefined,true,false])for(const content of [[signed],[signed,{type:'text',text:'Hello'}],
    [thought('',{redactedData:'d'}),{type:'text',text:'Hello'},signed],[thought('plain')],[thought('plain'),{type:'text',text:'Hello'}],
    [{type:'text',text:'Hello'}]])add({sendReasoning},{messages:[user('Hi'),{role:'assistant',content},user('Again')]});
  for(const sendReasoning of [true,false])for(const content of [[signed,call],[signed,{type:'text',text:'Look'},signed,call],[thought('plain'),call]])
    add({sendReasoning},{tools:true,messages:[user('Hi'),{role:'assistant',content},result]});
  // Schema keywords that Claude's decoder does not accept become descriptions.
  const text={type:'string',minLength:1,maxLength:5,pattern:'^a',format:'email',description:'Mail'};
  for(const properties of [{a:text},{a:{type:'string',format:'color'}},{a:{type:'number',minimum:0,maximum:2,exclusiveMinimum:-1,multipleOf:.5}},
    {a:{type:'array',items:{type:'string',maxLength:3},minItems:1,uniqueItems:true}},{a:{oneOf:[{type:'string'},{type:'null'}]}},
    {a:{anyOf:[{type:'string'}],oneOf:[{type:'null'}]}},{a:{allOf:[{type:'string'}],title:'A',default:'x',$comment:'c'}},
    {a:{enum:['x','y'],const:'x'}},{a:{type:'array',items:[{type:'string'}]}},{a:{type:'object',properties:{b:{type:'number',not:{const:1}}}}},
    {a:{$ref:'#/$defs/item',description:'gone'}}]){
    const output={kind:'object',schema:schema(properties,{$defs:{item:{type:'string',maxLength:3}},$id:'x'})};
    for(const id of ['claude-sonnet-4-5','claude-opus-5-6'])rows.push({provider:'anthropic',id,output});
  }
  await compareRequests(compare,rows);
}
