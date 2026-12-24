import {compareRequests} from './provider-options.mjs';

const cache=(name='cacheControl',value={type:'ephemeral'})=>({providerOptions:{anthropic:{[name]:value}}});
const text=(text,options)=>({type:'text',text,...options}),user=(content,options)=>({role:'user',content,...options});
const say=(content,options)=>({role:'assistant',content,...options}),system=(content,anthropic)=>({role:'system',content,...(anthropic!==undefined&&{providerOptions:{anthropic}})});
const call=(toolCallId,options)=>({type:'tool-call',toolCallId,toolName:'lookup',input:{city:'Rome'},...options});
const result=(toolCallId,options,output={type:'text',value:'ok'})=>({type:'tool-result',toolCallId,toolName:'lookup',output,...options});
const tool=(content,options)=>({role:'tool',content,...options}),pdf=options=>({type:'file',mediaType:'application/pdf',data:'JVBERi0=',...options});
const image=options=>({type:'image',image:'aGk=',mediaType:'image/png',...options}),brief=new URL('https://example.com/a.pdf');
const think=anthropic=>({type:'reasoning',text:'plan',providerOptions:{anthropic}});
const search=(callOptions,resultOptions)=>[{type:'tool-call',toolCallId:'ws',toolName:'web_search',input:{query:'x'},providerExecuted:true,...callOptions},
  {type:'tool-result',toolCallId:'ws',toolName:'web_search',output:{type:'json',value:[{type:'web_search_result',url:'https://example.com',title:'t',pageAge:null,encryptedContent:'e'}]},...resultOptions}];
const odd=options=>({type:'tool-call',toolCallId:'odd',toolName:'odd',input:{},providerExecuted:true,...options});

/** Claude cache breakpoints on instructions, messages, parts, tool results and tool outputs. */
export async function testClaudeCache(compare){
  const rows=[],add=(messages,extra={})=>rows.push({provider:'anthropic',messages,...extra});
  const five=Array.from({length:6},(_,i)=>text('t'+i,cache()));
  for(const options of [cache(),cache('cache_control'),cache('cacheControl',{type:'ephemeral',ttl:'1h'}),cache('cacheControl',null),cache('cacheControl',false),
    cache('cacheControl','x'),{providerOptions:{anthropic:{cacheControl:{type:'ephemeral'},cache_control:{type:'other'}}}},{providerOptions:{openai:{cacheControl:1}}},{providerOptions:{}}]){
    for(const content of ['Hi',[text('a'),text('b')],[text('a',options),text('b')],[text('a',options),text('b',options)],[],[pdf()],[pdf(options),text('b')],[image(options)],[image(),text('a')],
      [{...pdf({providerOptions:{anthropic:{...options.providerOptions.anthropic,title:'T',citations:{enabled:true}}}})}],[pdf({data:brief,...options})]]){
      add([user(content)]);
      add([user(content,options)]);
      add([user(content,options),say('Hello',options),user('Again',options)]);
    }
    for(const content of ['Hello',[text('a',options),text('b')],[text('a'),text('',options)],[text('',options)],[call('a',options)],[text('x'),call('a')],[call('a',options),call('b',options),text('y',options)],
      [think({signature:'s',...options.providerOptions.anthropic}),text('x')],[think({redactedData:'s'})],[think({...options.providerOptions.anthropic}),text('x')],search(options,options),[...search({},{}),text('x')],[odd(options),text('x')],[text('x'),odd()],
      [text('x',{providerOptions:{anthropic:{type:'compaction',signature:'s',...options.providerOptions.anthropic}}})]]){
      const ids=(Array.isArray(content)?content:[]).filter(part=>part.type==='tool-call'&&!part.providerExecuted).map(part=>part.toolCallId);
      for(const sendReasoning of [undefined,false]){
        const extra={tools:true,providerOptions:{anthropic:{sendReasoning}}};
        add([user('Hi'),say(content,options),...(ids.length?[tool(ids.map(id=>result(id)))]:[]),user('Again')],extra);
        if(!ids.length)add([user('Hi'),say(content,options)],extra);
        else add([user('Hi'),say(content),tool(ids.map(id=>result(id,options)),options)],extra);
      }
    }
    for(const output of [{type:'text',value:'ok',...options},{type:'json',value:{a:1},...options},{type:'error-text',value:'no',...options},{type:'execution-denied',reason:'no',...options},
      {type:'content',value:[{type:'text',text:'a'},{type:'text',text:'b',...options}]},{type:'content',value:[{type:'text',text:'a',providerOptions:{openai:{}}},{type:'text',text:'b',...options}]}])
      for(const part of [{},options])for(const last of [undefined,{},options])add([user('Hi'),say([call('a'),call('b')]),tool([result('a',part,output),result('b',{},output)],last)],{tools:true});
    add([user('Hi'),say([call('a'),call('b')]),tool([result('a')],options),tool([result('b')],options),user('Again')],{tools:true});
    add([user('Hi',options),user('Again',options),say('One',options),say('Two',options),user('More')]);
    for(const instructions of [{role:'system',content:'Be brief',...options},[{role:'system',content:'One',...options},{role:'system',content:'Two',...options}],{role:'system',content:'',...options}])
      for(const messages of [undefined,[user('Hi',options)]])rows.push({provider:'anthropic',instructions,messages});
  }
  // Only four breakpoints are sent. The rest are reported.
  add([user(five)]);add([user(five,cache())]);add([user(five),say([text('x',cache()),call('a',cache())],cache()),tool([result('a',cache(),{type:'text',value:'ok',...cache()})],cache())],{tools:true});
  add([user(five.slice(0,3)),say([think({signature:'s',cacheControl:{type:'ephemeral'}}),odd(cache()),text('x',cache())])]);
  for(const cacheControl of [undefined,{type:'ephemeral'}])for(const thread of [undefined,{type:'create'},{type:'continue',previousMessageId:'m'}])
    add([user(five.slice(0,4))],{instructions:{role:'system',content:'Be brief',...cache()},providerOptions:{anthropic:{cacheControl,thread}}});
  await compareRequests(compare,rows);
}

/** System messages after the first turn, with Claude's controls for effort, clearing and tools. */
export async function testSystemMessages(compare){
  const rows=[],lookup={type:'function',name:'extra',description:'d',inputSchema:{type:'object',properties:{q:{type:'string'}}}};
  const orders=[[system('Be kind'),user('Hi')],[user('Hi'),system('Be kind')],[user('Hi'),system('Be kind'),user('Again')],[user('Hi'),say('Hello'),system('Be kind'),system('Be brief'),user('Again')],
    [user('Hi'),system('One'),say('Hello'),system('Two'),user('Again')],[user('Hi'),system('')],[user('Hi'),system('One'),user('More'),system('Two'),say('Hello')],
    [user('Hi'),say([call('a')]),tool([result('a')]),system('Be kind')],[user('Hi'),say([call('a')]),system('Be kind'),tool([result('a')])],[system('Be kind')]];
  for(const provider of ['chat','responses','compatible','anthropic','gemini'])for(const messages of orders)for(const instructions of [undefined,'Be brief'])
    for(const trusted of [true,false])rows.push({provider,messages,instructions,trusted,tools:true});
  for(const id of ['o3','gpt-5.5'])for(const provider of ['chat','responses'])for(const systemMessageMode of [undefined,'system','developer','remove'])
    rows.push({provider,id,messages:orders[3],instructions:'Be brief',trusted:true,providerOptions:{openai:{systemMessageMode}}});
  const add=(messages,extra={})=>{for(const midConversationSystemMessages of [undefined,true])rows.push({provider:'anthropic',trusted:true,tools:true,messages,...extra,
    providerOptions:{anthropic:{midConversationSystemMessages,...extra.anthropic}}})};
  for(const instructions of [undefined,'Be brief'])for(const messages of orders)add(messages,{instructions});
  const byName=type=>({type,toolName:'lookup'}),byValue={type:'tool_addition',tool:lookup};
  for(const options of [{clearAt:'next_user_message'},{clearAt:'x'},{effort:'low'},{effort:'x'},{effort:'max',clearAt:'next_user_message'},{toolChanges:[]},{toolChanges:[byName('tool_addition')]},
    {toolChanges:[byName('tool_removal')]},{toolChanges:[byValue]},{toolChanges:[byValue,byName('tool_removal')],effort:'high'},{toolChanges:[byValue],cacheControl:{type:'ephemeral'}},
    {toolChanges:[byName('tool_removal')],cacheControl:{type:'ephemeral'}},{toolChanges:[{type:'tool_addition',tool:{...lookup,strict:true,providerOptions:{anthropic:{cacheControl:{type:'ephemeral'}}}}}],cacheControl:{type:'ephemeral'}},
    {toolChanges:[{type:'tool_addition',tool:{...lookup,providerOptions:{anthropic:{deferLoading:true}},inputExamples:[{input:{q:'x'}}]}}]},{toolChanges:[{type:'tool_removal'}]},{toolChanges:[{type:'x',toolName:'a'}]},
    {toolChanges:[{type:'tool_addition',tool:{type:'function',name:'a'}}]},{toolChanges:null},{extra:1},{cacheControl:{type:'ephemeral'}}])
    for(const content of ['Be kind',''])for(const at of [0,1,2])for(const instructions of [undefined,'Be brief']){
      const messages=[user('Hi'),say('Hello'),user('Again')];messages.splice(at,0,system(content,options));
      add(messages,{instructions});
    }
  add([user('Hi'),system('',{effort:'low'}),system('Be kind',{clearAt:'next_user_message'}),system('',{toolChanges:[byValue]}),say('Hello')]);
  add([system('',{effort:'low'}),system('Be kind'),system('Loud',{effort:'high'}),user('Hi')]);
  add([user('Hi'),system('Be kind',{effort:'low'})],{anthropic:{thread:{type:'create'}}});
  add([user('Hi'),system('Be kind',{effort:'low'})],{anthropic:{thread:{type:'continue',previousMessageId:'m'}}});
  await compareRequests(compare,rows);
}

/** Claude server tool history: accepted results, warnings for the rest, and callers whose code run is gone. */
export async function testClaudeHistory(compare){
  const rows=[],add=(...messages)=>rows.push({provider:'anthropic',tools:true,messages:[user('Hi'),...messages]});
  const hosted=(toolName,input={},anthropic)=>({type:'tool-call',toolCallId:'s1',toolName,input,providerExecuted:true,...(anthropic&&{providerOptions:{anthropic}})});
  const answer=(toolName,output,anthropic)=>({type:'tool-result',toolCallId:'s1',toolName,output,...(anthropic&&{providerOptions:{anthropic}})});
  const page={type:'web_fetch_result',url:'https://example.com',retrievedAt:null,content:{type:'document',title:null,source:{type:'text',mediaType:'text/plain',data:'x'}}};
  const hit={type:'web_search_result',url:'https://example.com',title:null,pageAge:null,encryptedContent:'e'},ran={stdout:'1',stderr:'',return_code:0};
  const values={web_search:[[hit],[],[{...hit,title:'t',pageAge:'1 day',extra:1}]],web_fetch:[page,{...page,content:{...page.content,citations:{enabled:true}}}],
    code_execution:[{type:'code_execution_result',...ran},{type:'code_execution_result',...ran,content:[{type:'code_execution_output',file_id:'f'}]},{type:'encrypted_code_execution_result',encrypted_stdout:'x',stderr:'',return_code:0,content:[]},
      {type:'bash_code_execution_result',...ran,content:[]},{type:'bash_code_execution_tool_result_error',error_code:'e'},{type:'text_editor_code_execution_tool_result_error',error_code:'e'},
      {type:'text_editor_code_execution_create_result',is_file_update:false},{type:'text_editor_code_execution_view_result',content:'x',file_type:'text',num_lines:1,start_line:1,total_lines:1},null,'x',{},{type:1}],
    tool_search_tool_regex:[[{type:'tool_reference',toolName:'a'}],[],{type:'tool_search_tool_result_error',errorCode:'e'}],tool_search_tool_bm25:[[]],
    advisor:[{type:'advisor_result',text:'x'},{type:'advisor_result',text:'x',stopReason:'end'},{type:'advisor_redacted_result',encryptedContent:'e'}],odd:[{a:1}]};
  const failures=[{errorCode:'e'},{},'x','{"errorCode":"e"}',{type:'code_execution_tool_result_error',errorCode:'e'}];
  const callers=[undefined,{caller:{type:'direct'}},{caller:{type:'code_execution_20260120',toolId:'run'}},{caller:{type:'x'}}];
  for(const [name,list] of Object.entries(values)){
    const outputs=[...list.map(value=>({type:'json',value})),...failures.map(value=>({type:'error-json',value})),{type:'text',value:'x'},{type:'error-text',value:'x'},
      {type:'error-text',value:'{"type":"code_execution_tool_result_error"}'},{type:'execution-denied',reason:'no'},{type:'content',value:[{type:'text',text:'x'}]}];
    // The SDK validates the advisor's error as a result, which needs its own shape.
    for(const output of outputs)if(name!=='advisor'||output.type!=='error-json')add(say([hosted(name),answer(name,output)]));
    for(const caller of callers)add(say([hosted(name,{},caller),answer(name,outputs[0],caller)]),user('Again'));
  }
  for(const input of [{code:'1'},{type:'programmatic-tool-call',code:'1'},{type:'bash_code_execution',command:'ls'},{type:'text_editor_code_execution',path:'a'},{type:'x'},null,'x'])add(say([hosted('code_execution',input)]));
  for(const anthropic of [{type:'mcp-tool-use',serverName:'s'},{type:'mcp-tool-use'},{type:'mcp-tool-use',serverName:1}])
    for(const output of [{type:'json',value:[{type:'text',text:'x'}]},{type:'error-json',value:'x'},{type:'text',value:'x'},{type:'error-text',value:'x'}])add(say([hosted('find',{q:1},anthropic),answer('find',output,anthropic),text('x')]));
  // A code run that calls local tools, before and after it is pruned from history.
  const run=input=>({type:'tool-call',toolCallId:'run',toolName:'code_execution',input:input??{type:'programmatic-tool-call',code:'1'},providerExecuted:true});
  const nested=(id,toolId='run',type='code_execution_20260120')=>call(id,{providerOptions:{anthropic:{caller:{type,toolId}}}});
  const web=(toolId='run')=>search({providerOptions:{anthropic:{caller:{type:'code_execution_20260120',toolId}}}},{providerOptions:{anthropic:{caller:{type:'code_execution_20260120',toolId}}}});
  for(const first of [[run()],[],[run({type:'bash_code_execution',command:'ls'})],[text('x')]])for(const rest of [[nested('a')],[nested('a'),nested('b','other')],[nested('a','run','code_execution_20250825'),call('b')],[...web(),nested('a')],[nested('a'),...web('gone')],
    [think({signature:'s'}),nested('a')]]){
    const locals=rest.filter(part=>part.type==='tool-call'&&!part.providerExecuted).map(part=>result(part.toolCallId));
    for(const after of [[],[say('Done')],[user('Again')],[say('Done'),user('Again')],[user('Again'),say([nested('z'),nested('z2','none')]),tool([result('z'),result('z2')])],[system('Be kind'),user([])],[user('')]])
      rows.push({provider:'anthropic',tools:true,trusted:true,messages:[user('Hi'),say([...first,...rest]),tool(locals),...after]});
  }
  await compareRequests(compare,rows);
}
