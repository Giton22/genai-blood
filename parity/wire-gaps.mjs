import {anthropic} from '@ai-sdk/anthropic';
import {ToolLoopAgent,generateText,jsonSchema,stepCountIs,streamText,tool} from 'ai';
import {run,project} from './replay-agent.mjs';
import {compareRequests} from './provider-options.mjs';
import {fixtureModel} from './provider-http.mjs';
import {capture,project as partsOnly} from './agent-parts.mjs';
import {testUIStreamOptions} from './ui-stream-options.mjs';

const user=content=>({role:'user',content}),assistant=content=>({role:'assistant',content}),toolTurn=content=>({role:'tool',content});
const text=(value,openai)=>({type:'text',text:value,...(openai&&{providerOptions:{openai}})});
const json=body=>({status:200,headers:{'content-type':'application/json'},body:JSON.stringify(body)});
const sse=frames=>({status:200,headers:{'content-type':'text/event-stream'},body:frames.map(frame=>'data: '+JSON.stringify(frame)+'\n\n').join('')});
const settings=[undefined,{store:false},{conversation:'c'},{previousResponseId:'r'},{previousResponseId:'r',store:false}];

async function inPages(compare,operation,rows,view=project,size=200){
  for(let start=0;start<rows.length;start+=size)await compare(operation,rows.slice(start,start+size),run,view);
}

/** OpenAI Responses: saved approval IDs, MCP names, and items whose ID is empty. */
export async function testResponsesGaps(compare){
  const usage={input_tokens:3,output_tokens:2,total_tokens:5};
  const say={type:'message',id:'msg_1',role:'assistant',content:[{type:'output_text',text:'ok',annotations:[]}]};
  const reply=output=>json({id:'r',created_at:1700000000,model:'gpt-5',output,usage});
  const stream=(items,{added=true}={})=>sse([...items.flatMap((item,output_index)=>[
    ...(added||item.type!=='mcp_call'?[{type:'response.output_item.added',output_index,item:item.type==='message'?{type:'message',id:item.id}:item}]:[]),
    ...(item.type==='message'?[{type:'response.output_text.delta',output_index,item_id:item.id,delta:'ok'}]:[]),
    {type:'response.output_item.done',output_index,item}]),{type:'response.completed',response:{usage}}]);
  const rows=[],row=(items,more)=>{
    const base={provider:'responses',id:'gpt-5',wide:true,...more};
    rows.push({...base,buffered:true,first:{attempts:[reply(items)]},second:{attempts:[reply([say])]}});
    for(const added of [true,false])for(const noReplay of [true,undefined])
      rows.push({...base,noReplay,first:{attempts:[stream(items,{added})]},second:{attempts:[stream([say])]}});
  };
  const mcp=(fields={})=>({type:'mcp_call',id:'mc_1',status:'completed',arguments:'{"a":1}',name:'foo',server_label:'srv',output:'OUT',...fields});
  const asked=(id,openai,fields={})=>({type:'tool-call',toolCallId:id,toolName:'mcp.foo',input:{a:1},providerExecuted:true,...(openai!==undefined&&{providerOptions:{openai}}),...fields});
  const answer=(id,approved=true)=>({type:'tool-approval-response',approvalId:id,approved,providerExecuted:true});
  const pending=id=>({type:'tool-approval-request',approvalId:id,toolCallId:'call_'+id});
  // The saved call, the request in the reply, and the settings.
  const saved=[[asked('call_req_1',{approvalRequestId:'req_1'})],[asked('call_req_1',{approvalRequestId:'req_1',itemId:'ar_1'})],
    [asked('call_req_1',{approvalRequestId:'req_2'})],[asked('call_req_1',{approvalRequestId:null})],[asked('call_req_1',{approvalRequestId:''})],
    [asked('call_req_1',{approvalRequestId:5})],[asked('call_req_1',{})],[asked('call_req_1')],
    [asked('call_req_1',{approvalRequestId:'req_1'}),asked('call_two',{approvalRequestId:'req_1'})],
    [asked('call_two',{approvalRequestId:'req_1'}),text('x'),asked('call_req_1',{approvalRequestId:'req_1'})]];
  for(const content of saved)for(const approval_request_id of ['req_1','req_3','','5',null,undefined])for(const openai of [undefined,{store:false}])
    row([mcp({approval_request_id}),say],{prompt:[user('Hi'),assistant([...content,pending('req_1')]),toolTurn([answer('req_1')])],providerOptions:openai&&{openai}});
  // The mapping covers earlier turns, client calls, and the last of several turns wins.
  const local={type:'tool-call',toolCallId:'c',toolName:'lookup',input:{city:'Rome'},providerOptions:{openai:{approvalRequestId:'req_1'}}};
  const done=toolTurn([{type:'tool-result',toolCallId:'c',toolName:'lookup',output:{type:'text',value:'x'}}]);
  row([mcp({approval_request_id:'req_1'})],{prompt:[user('Hi'),assistant([local]),done,user('More')]});
  row([mcp({approval_request_id:'req_1'})],{prompt:[user('Hi'),assistant([local]),done,assistant([asked('late',{approvalRequestId:'req_1'})]),user('More')]});
  row([mcp({approval_request_id:'req_1'})],{prompt:[user('Hi'),assistant([asked('early',{approvalRequestId:'req_1'})]),user('More'),assistant([local]),done,user('More')]});
  row([mcp({approval_request_id:'req_1'}),mcp({id:'mc_2',name:'bar',approval_request_id:'req_2'})],{prompt:[user('Hi'),
    assistant([asked('one',{approvalRequestId:'req_1'}),asked('two',{approvalRequestId:'req_2'})]),user('More')]});
  // Two answers to one request share its call ID. A buffered SDK reply shows the first call twice, so only streams are compared.
  for(const names of [['foo','foo'],['foo','bar']])rows.push({provider:'responses',id:'gpt-5',wide:true,noReplay:true,prompt:[user('Hi'),assistant([asked('one',{approvalRequestId:'req_1'})]),user('More')],
    first:{attempts:[stream(names.map((name,i)=>mcp({id:'mc_'+i,name,arguments:JSON.stringify({n:i}),approval_request_id:'req_1'})))]},second:{attempts:[stream([say])]}});
  // MCP tools that are named like OpenAI's own tools, alone and beside a declared one.
  const call={type:'function_call',status:'completed',id:'fc_1',call_id:'a',name:'lookup',arguments:'{"city":"Rome"}'};
  const names=['web_search','file_search','code_interpreter','image_generation','computer','computer_use','shell','local_shell','apply_patch','tool_search','mcp','programmatic_tool_calling','lookup',''];
  for(const name of names)for(const openai of settings.slice(0,3))for(const error of [undefined,'no'])
    row([mcp({name,error,...(error&&{output:null})}),call],{providerOptions:openai&&{openai}});
  const hosted={'mcp.web_search':{id:'openai.web_search',args:{}},'mcp.shell':{id:'openai.shell',args:{environment:{type:'containerAuto'}}},finder:{id:'openai.file_search',args:{vectorStoreIds:['v']}}};
  for(const name of ['web_search','shell','finder'])for(const openai of settings.slice(name==='shell'?2:0,3))row([mcp({name}),call],{hosted,providerOptions:openai&&{openai}});
  await inPages(compare,'replay-agent',rows);

  // Empty and missing item IDs in replies.
  const items=[],item=(output,openai)=>{for(const id of ['gpt-5','gpt-4.1-mini'])items.push([output,id,openai]);};
  for(const openai of [undefined,{store:false}])for(const encrypted_content of [undefined,'enc']){
    for(const texts of [[],['think'],['one','two']])item([{type:'reasoning',id:'',encrypted_content,summary:texts.map(value=>({type:'summary_text',text:value}))},call],openai);
    item([{type:'reasoning',id:'rs_1',encrypted_content,summary:[]},{...say,id:''},call],openai);
    item([{type:'compaction',id:'',encrypted_content:encrypted_content??''},{...say,id:''},call],openai);
    item([mcp(),{...call,id:''}],openai);
  }
  const live=output=>sse([...output.flatMap((item,output_index)=>{
    if(item.type!=='reasoning')return [{type:'response.output_item.added',output_index,item:item.type==='message'?{type:'message',id:item.id}:item.type==='function_call'?{...item,arguments:''}:item},
      ...(item.type==='message'?[{type:'response.output_text.delta',output_index,item_id:item.id,delta:'ok'}]:[]),{type:'response.output_item.done',output_index,item}];
    return [{type:'response.output_item.added',output_index,item:{type:'reasoning',id:item.id,encrypted_content:item.encrypted_content}},
      ...item.summary.flatMap((part,summary_index)=>[{type:'response.reasoning_summary_part.added',output_index,item_id:item.id,summary_index},
        {type:'response.reasoning_summary_text.delta',output_index,item_id:item.id,summary_index,delta:part.text},
        {type:'response.reasoning_summary_part.done',output_index,item_id:item.id,summary_index}]),
      {type:'response.output_item.done',output_index,item}];
  }),{type:'response.completed',response:{usage}}]);
  await inPages(compare,'replay-agent',items.flatMap(([output,id,openai])=>{
    const base={provider:'responses',id,wide:true,providerOptions:openai&&{openai},inspectReasoning:true};
    return [{...base,buffered:true,first:{attempts:[reply(output)]},second:{attempts:[reply([say])]}},
      {...base,noReplay:true,first:{attempts:[live(output)]},second:{attempts:[stream([say])]}}];
  }));

  // The same in saved history.
  const requests=[],request=(content,openai)=>{for(const id of ['gpt-5','gpt-4.1-mini'])requests.push({provider:'responses',id,tools:true,providerOptions:openai&&{openai},messages:[user('Hi'),assistant(content),user('More')]});};
  const think=(value,openai)=>({type:'reasoning',text:value,...(openai&&{providerOptions:{openai}})});
  for(const openai of settings)for(const itemId of ['','rs_1',null,undefined])for(const reasoningEncryptedContent of ['enc','',null,undefined]){
    const mark={itemId,reasoningEncryptedContent};
    request([think('think',mark),text('ok',{itemId:'msg_1'})],openai);request([think('',mark),text('ok')],openai);
    request([think('a',mark),think('b',mark),think('',mark),text('ok',{itemId})],openai);
    request([think('a',{...mark,reasoningEncryptedContent:undefined}),think('b',mark)],openai);
  }
  for(const openai of settings)for(const itemId of ['','x',null,undefined]){
    request([text('ok',{itemId})],openai);request([text('a',{itemId}),text('b',{itemId})],openai);request([text('a',{itemId,phase:'commentary'})],openai);
    for(const encryptedContent of ['enc','',undefined])request([{type:'custom',kind:'openai.compaction',providerOptions:{openai:{itemId,encryptedContent}}},text('b')],openai);
    for(const toolName of ['web_search','mcp.web_search','mcp.foo','code_interpreter','mcp.shell','mcp.lookup'])for(const value of [{type:'call',serverLabel:'s',name:'web_search',arguments:'{}',output:'x'},{type:'execution-denied'},{action:{type:'search',query:'q'}}])
      request([asked('p',{itemId},{toolName}),{type:'tool-result',toolCallId:'p',toolName,output:{type:'json',value},providerOptions:{openai:{itemId}}},text('b')],openai);
    requests.push({provider:'responses',tools:true,providerOptions:openai&&{openai},messages:[user('Hi'),assistant([{...local,providerOptions:{openai:{itemId}}}]),done]});
  }
  // A saved MCP result under the name of a declared tool is read as that tool's result.
  for(const openai of settings)for(const [toolName,tool] of Object.entries(hosted))for(const name of [toolName,'mcp.other'])for(const value of [{type:'call',serverLabel:'s',name:'shell',arguments:'{}',output:'x'},{output:[]},{action:{type:'search',query:'q'}}])
    requests.push({provider:'responses',tools:{[name]:tool},providerOptions:openai&&{openai},messages:[user('Hi'),assistant([asked('p',{itemId:'mc_1'},{toolName}),
      {type:'tool-result',toolCallId:'p',toolName,output:{type:'json',value},providerOptions:{openai:{itemId:'mc_1'}}}]),user('More')]});
  await compareRequests(compare,requests);
}

/** Anthropic: events after message_stop, late text, toolset inputs and breakpoints on approvals. */
// An unusable toolset call breaks the SDK's stream, while a native run reports
// the error as its last part. parity/anthropic-tools.mjs compares the errors.
const brokenStream=trace=>trace.stream.some(event=>event[0]==='failed'||event[0]==='ui'&&event[1].type==='error')?{requests:trace.requests,broken:true}:trace;

export async function testClaudeGaps(compare){
  const head={type:'message_start',message:{id:'m1',type:'message',role:'assistant',model:'claude',content:[],stop_reason:null,stop_sequence:null,usage:{input_tokens:3,output_tokens:1}}};
  const end=(stop_reason='end_turn',output_tokens=2)=>[{type:'message_delta',delta:{stop_reason,stop_sequence:null},usage:{output_tokens}},{type:'message_stop'}];
  const start=(index,content_block)=>({type:'content_block_start',index,content_block}),stop=index=>({type:'content_block_stop',index});
  const delta=(index,text)=>({type:'content_block_delta',index,delta:{type:'text_delta',text}}),input=(index,partial_json)=>({type:'content_block_delta',index,delta:{type:'input_json_delta',partial_json}});
  const says=(index,...parts)=>[start(index,{type:'text',text:''}),...parts.map(part=>delta(index,part)),stop(index)];
  const thinks=index=>[start(index,{type:'thinking',thinking:''}),{type:'content_block_delta',index,delta:{type:'thinking_delta',thinking:'plan'}},stop(index)];
  const uses=(index,id='a')=>[start(index,{type:'tool_use',id,name:'lookup',input:{}}),input(index,'{"city":"Rome"}'),stop(index)];
  const failure={type:'error',error:{type:'overloaded_error',message:'Overloaded'}},ping={type:'ping'},next={...head,message:{...head.message,id:'m2',usage:{input_tokens:7,output_tokens:0}}};
  const second={attempts:[sse([head,...says(0,'ok'),...end()]),sse([head,...says(0,'ok'),...end()])]};
  const base={provider:'anthropic',id:'claude-opus-4-6'};
  const first=[[head,...says(0,'Hi'),...end()],[head,...uses(0),...end('tool_use')],[head,...thinks(0),...says(1,'Hi'),...end()],[head,...end()]];
  const tails={ping:[ping],error:[failure],stop:[{type:'message_stop'}],delta:end('max_tokens',9).slice(0,1),again:end('max_tokens',9),text:says(5,'late'),open:[start(5,{type:'text',text:''}),delta(5,'late')],
    stray:[delta(0,'late')],tool:uses(5,'b'),think:thinks(5),message:[next,...says(0,'more'),...end('end_turn',4)],reopened:[next,...says(0,'more')],begun:[next],calls:[next,...uses(0,'b'),...end('tool_use',4)],
    same:[head,...says(0,'more'),...end()],failed:[next,failure],unknown:[{type:'future'}]};
  const rows=[];
  for(const body of first)for(const tail of Object.values(tails))for(const noReplay of body===first[1]?[true]:[true,undefined])rows.push({...base,noReplay,first:{attempts:[sse([...body,...tail]),sse([head,...says(0,'ok'),...end()])]},second});
  for(const body of first)for(const extra of ['data: {bad\n\n','data: [DONE]\n\n',': note\n\n']){const reply=sse(body);rows.push({...base,noReplay:true,first:{attempts:[{...reply,body:reply.body+extra}]},second});}
  // Metadata that a stream reports in pieces and a buffered reply reports at once.
  const until={id:'c',expires_at:'2030-01-01T00:00:00Z'},edits=[{type:'clear_tool_uses_20250919',cleared_tool_uses:1,cleared_input_tokens:2,x:1},{type:'clear_thinking_20251015',cleared_thinking_turns:1,cleared_input_tokens:2},{type:'compact_20260112'}];
  const guard=[{type:'g',status:{type:'done',tool_uses:{a:{type:'t',outcome:null,explanation:'e',x:1},b:{type:'t'}}},x:1},{type:'g',status:{type:'done'}}],changed=[{type:'t',path:'p',reason:'r',x:1}];
  const deltas=[{stop_sequence:'END'},{container:until},{container:{...until,skills:[{type:'custom',skill_id:'s',version:'1',x:1}]}},{container:{...until,skills:null}},{stop_details:{type:'refusal',category:'x',explanation:'y',recommended_model:'m',x:1}},
    {stop_details:{type:'refusal',category:null}},{safeguard_results:guard},{safeguard_results:[]},{safeguard_results:null}];
  const events=[{context_management:{applied_edits:edits}},{context_management:{applied_edits:[]}},{context_management:null},{input_transformations:changed},{input_transformations:null},{usage:{output_tokens:2,service_tier:'batch'}},{usage:{output_tokens:2,service_tier:null}}];
  const starts=[{},{service_tier:'standard'},{service_tier:'standard',usage:{input_tokens:3,output_tokens:1,service_tier:'priority'}},{container:until},{stop_reason:'end_turn'},{input_transformations:changed}];
  const report=(message,extra,event,more=[])=>rows.push({...base,noReplay:true,first:{attempts:[sse([{...head,message:{...head.message,...message}},...says(0,'Hi'),{type:'message_delta',delta:{stop_reason:'end_turn',stop_sequence:null,...extra},usage:{output_tokens:2},...event},...more,{type:'message_stop'}])]},second});
  for(const message of starts)for(const extra of [{},...deltas])report(message,extra,{});
  for(const message of starts)for(const event of events)report(message,{},event);
  for(const extra of deltas)for(const event of events)report({},extra,event,[end('end_turn',5)[0]]);
  for(const extra of [{},...starts.slice(1),...deltas,...events.filter(event=>!event.usage)])
    rows.push({...base,buffered:true,first:{attempts:[json({...head.message,content:[{type:'text',text:'Hi'}],stop_reason:'end_turn',usage:{input_tokens:3,output_tokens:2},...extra})]},second:{attempts:[json({...head.message,content:[{type:'text',text:'ok'}],stop_reason:'end_turn'})]}});
  // Text for a block that ended, never began, or is another kind.
  const texts={ended:[...says(0,'a'),delta(0,'b')],twice:[...says(0,'a'),delta(0,'b'),delta(0,'c')],between:[...says(0,'a'),start(1,{type:'text',text:''}),delta(1,'x'),delta(0,'b'),delta(1,'y'),stop(1)],after:[...says(0,'a'),delta(0,'b'),...says(1,'c')],
    never:[delta(3,'b')],nevers:[...says(0,'a'),delta(3,'b'),...says(1,'c')],stopped:[...says(0,'a'),stop(0)],empty:[...says(0,'a'),delta(0,'')],thinking:[...thinks(0),delta(0,'b')],within:[start(0,{type:'thinking',thinking:''}),delta(0,'b'),stop(0)],
    tool:[...uses(0),delta(0,'b')],reused:[...says(0,'a'),...says(0,'b')],cited:[...says(0,'a'),{type:'content_block_delta',index:0,delta:{type:'citations_delta',citation:{type:'char_location',cited_text:'x',document_index:0,document_title:null,start_char_index:0,end_char_index:1}}}],
    thought:[...thinks(0),{type:'content_block_delta',index:0,delta:{type:'thinking_delta',thinking:'more'}},...says(1,'c')],input:[...uses(0),input(0,'x')]};
  for(const [name,blocks] of Object.entries(texts))for(const noReplay of [true,undefined])for(const finish of [true,false])
    rows.push({...base,noReplay,first:{attempts:[sse([head,...blocks,...(finish?end(name==='tool'||name==='input'?'tool_use':'end_turn'):[])]),sse([head,...says(0,'ok'),...end()])]},second});
  // Inputs that the SDK's parser refuses inside a toolset call.
  const members=[],toolset={screen:{id:'anthropic.computer_toolset_20260801',args:{displayWidthPx:1024,displayHeightPx:768}}};
  for(const raw of ['{"__proto__":{"a":1}}','{"a":{"__proto__":1}}','{"\\u005f_proto__":1}','{"constructor":{"prototype":1}}','{"constructor":{"a":1}}','{"constructor":1}','{"a":"__proto__"}','{"a":[{"__proto__":null}]}','{"prototype":1}','','[]','null','{bad','{"region":[1,2,3,4]}'])
    for(const split of [false,true])members.push({...base,id:'claude-opus-5-6',noReplay:true,hosted:toolset,outputs:{screen:'done'},limit:2,first:{attempts:[sse([head,start(0,{type:'tool_use',id:'c1',name:'zoom',input:{},toolset_name:'computer'}),
      ...(split?[input(0,raw.slice(0,7)),input(0,raw.slice(7))]:[input(0,raw)]),stop(0),...end('tool_use')])]},second});
  // The same inputs for ordinary tools and Claude's code tool.
  for(const raw of ['{"city":"Rome","__proto__":{"a":1}}','{"city":"Rome","constructor":{"prototype":1}}'])rows.push({...base,noReplay:true,wide:true,first:{attempts:[sse([head,start(0,{type:'tool_use',id:'a',name:'lookup',input:{}}),input(0,raw),stop(0),...end('tool_use')])]},second});
  for(const raw of ['{"code":"1","__proto__":{"a":1}}','{"code":"1"}'])rows.push({...base,noReplay:true,hosted:{run:{id:'anthropic.code_execution_20250825',args:{}}},first:{attempts:[sse([head,start(0,{type:'server_tool_use',id:'s',name:'code_execution',input:{}}),input(0,raw),stop(0),...end()])]},second});
  await inPages(compare,'replay-agent',rows);
  await inPages(compare,'replay-agent',members,trace=>brokenStream(project(trace)));

  // Breakpoints on tool messages with approval answers.
  const mark={cacheControl:{type:'ephemeral'}},on=(part,marked=true)=>marked?{...part,providerOptions:{anthropic:mark}}:part;
  const call=id=>({type:'tool-call',toolCallId:id,toolName:'lookup',input:{city:'Rome'}}),ask=id=>({type:'tool-approval-request',approvalId:'ap_'+id,toolCallId:id});
  const answer=(id,approved=true)=>({type:'tool-approval-response',approvalId:'ap_'+id,approved}),result=id=>({type:'tool-result',toolCallId:id,toolName:'lookup',output:{type:'text',value:id}});
  const requests=[];
  for(const parts of [[answer('a'),result('a')],[result('a'),answer('a')],[on(answer('a')),result('a')],[on(answer('a')),on(result('a'))],[on(result('a')),on(answer('a'))]])for(const whole of [false,true])for(const before of [0,2,3,4])for(const split of [false,true]){
    const marked=Array.from({length:before},(_,i)=>on(text('t'+i)));
    const tool=split?[on(toolTurn([parts[0]]),whole),on(toolTurn([parts[1]]),whole)]:[on(toolTurn(parts),whole)];
    requests.push({provider:'anthropic',tools:true,messages:[user([text('Hi'),...marked]),assistant([call('a'),ask('a')]),...tool,user([on(text('end'))])]});
  }
  await compareRequests(compare,requests);
}

const tools={'anthropic.web_search_20250305':'webSearch_20250305','anthropic.code_execution_20250825':'codeExecution_20250825','anthropic.web_fetch_20250910':'webFetch_20250910'};
async function savedHistory(input){
  const model=fixtureModel(input.provider,input.id,async()=>Response.json(input.reply??{id:'r',created:1,model:'m',choices:[{index:0,message:{role:'assistant',content:'ok'},finish_reason:'stop'}],usage:{prompt_tokens:1,completion_tokens:1,total_tokens:2}}));
  try{await generateText({model,messages:input.messages,allowSystemInMessages:true,maxRetries:0,
    tools:input.hosted&&Object.fromEntries(input.hosted.map(([name,id,args])=>[name,anthropic.tools[tools[id]](args)]))});}
  catch({name,message,toolCallIds=null}){if(name==='TypeError'||name==='RangeError')throw new Error('SDK crash: '+message);return ['saved-history',{name,message,toolCallIds}];}
  return ['saved-history','sent'];
}

/** Saved histories with missing, extra, repeated and misplaced tool results. */
export async function testHistoryGaps(compare){
  const call=(id,providerExecuted)=>({type:'tool-call',toolCallId:id,toolName:'lookup',input:{city:'Rome'},...(providerExecuted&&{providerExecuted})});
  const result=(id,toolName='lookup')=>({type:'tool-result',toolCallId:id,toolName,output:{type:'json',value:1}});
  const hi=user('Hi'),bye=user('Bye'),ab=assistant([call('a'),call('b')]);
  const histories=[
    [hi,assistant([call('a')])],[hi,ab],[hi,assistant([call('a')]),bye],[hi,ab,bye],[hi,ab,toolTurn([result('a')])],[hi,ab,toolTurn([result('b')])],[hi,ab,toolTurn([result('b')]),bye],
    [hi,ab,toolTurn([result('b')]),toolTurn([result('a')])],[hi,ab,toolTurn([result('b'),result('a')]),bye],[hi,ab,toolTurn([result('a')]),bye,toolTurn([result('b')])],
    [hi,assistant([call('a')]),assistant([call('b')])],[hi,assistant([call('a')]),assistant([call('b')]),toolTurn([result('a'),result('b')])],[hi,assistant([call('b'),call('a')]),bye],
    [hi,assistant([call('a')]),assistant('x'),toolTurn([result('a')])],[hi,assistant([call('a',true)])],[hi,assistant([call('a',true),call('b')])],[hi,assistant([call('a',true),call('b')]),toolTurn([result('a')])],
    [hi,assistant([call('a')]),toolTurn([result('a')]),assistant([call('b')])],[hi,assistant([call('a')]),toolTurn([])],[hi,assistant([call('a')]),{role:'system',content:'S'},toolTurn([result('a')])],
    [hi,assistant([call('a')]),toolTurn([result('a')]),bye,assistant([call('a')]),toolTurn([result('a')])]];
  // Results without a call of their own and repeated calls. The SDK sends them. Native messages refuse them, so only JSON prompts are compared.
  const other=(id,name,value)=>({...result(id,name),output:{type:'json',value}}),again=(id,toolName='lookup')=>({...call(id),toolName,input:{city:'Oslo'}});
  const odd=[[hi,assistant([call('a')]),toolTurn([result('a'),other('a','lookup',2)]),bye],[hi,assistant([call('a')]),toolTurn([result('a')]),toolTurn([other('a','lookup',2)])],[hi,assistant([call('a')]),toolTurn([result('a')]),assistant('x'),toolTurn([other('a','lookup',2)]),bye],
    [hi,toolTurn([result('c')]),bye],[hi,assistant([call('a')]),toolTurn([result('a'),result('c')]),bye],[hi,assistant([call('a')]),toolTurn([result('c'),result('a')])],[toolTurn([result('c')]),bye],[hi,toolTurn([result('a')]),assistant([call('a')]),toolTurn([result('a')])],
    [hi,assistant([call('a')]),toolTurn([result('a','other')]),bye],[hi,assistant([call('a')]),toolTurn([result('a','')])],[hi,assistant([call('a'),call('a')]),toolTurn([result('a')])],[hi,assistant([call('a'),again('a')]),toolTurn([result('a')]),bye],
    [hi,assistant([call('a'),again('a','other')]),toolTurn([result('a'),other('a','other',2)]),bye],[hi,assistant([call('a')]),assistant([again('a')]),toolTurn([result('a')])],[hi,assistant([call('a'),call('b'),again('a')]),toolTurn([result('b'),result('a')])],
    [hi,assistant([call('a'),again('a')]),bye],[hi,assistant([call('a')]),toolTurn([result('c')]),bye],[hi,assistant([call('')]),toolTurn([result('')])],[hi,assistant([call('a',true),call('a')]),toolTurn([result('a')])],[hi,assistant([call('a',true)]),toolTurn([result('a'),result('a')])],
    [hi,assistant([{...call('a'),toolName:''}]),toolTurn([result('a','')]),bye]];
  const rows=[...odd.map(messages=>({provider:'chat',id:'gpt-4.1-mini',messages})),...[[hi,assistant([call('')])],[hi,assistant([call('a')]),toolTurn([result('c')])]].map(messages=>({provider:'chat',id:'gpt-4.1-mini',messages})),...histories.flatMap(messages=>[{messages},...(messages.some(turn=>turn.role==='system'||!turn.content.length)?[]:[{messages,native:true}])].map(row=>({provider:'chat',id:'gpt-4.1-mini',...row})))];
  // Results in a buffered reply whose call is missing. Some tools may answer in a later reply than their call.
  const use=(id,name)=>({type:'server_tool_use',id,name,input:{}}),found=id=>({type:'web_search_tool_result',tool_use_id:id,content:[]});
  const ran=id=>({type:'code_execution_tool_result',tool_use_id:id,content:{type:'code_execution_result',stdout:'1',stderr:'',return_code:0,content:[]}});
  const contents=[[found('s')],[use('s','web_search'),found('s')],[use('t','web_search'),found('s')],[ran('s')],[use('s','code_execution'),ran('s')],[found('s'),use('s','web_search')],[use('s','web_search'),found('s'),ran('u')]];
  const search=['w','anthropic.web_search_20250305',{}],code=['c','anthropic.code_execution_20250825',{}],fetching=['f','anthropic.web_fetch_20250910',{}];
  for(const content of contents)for(const hosted of [undefined,[search],[code],[search,code],[fetching]])for(const native of [undefined,true])
    rows.push({provider:'anthropic',id:'claude-opus-4-6',native,hosted,messages:[hi],reply:{id:'r',type:'message',role:'assistant',model:'m',content:[...content,{type:'text',text:'x'}],stop_reason:'end_turn',stop_sequence:null,usage:{input_tokens:1,output_tokens:1}}});
  await compare('saved-history',rows,savedHistory);
  await compareRequests(compare,[...histories,...odd].flatMap(messages=>['chat','responses','anthropic','gemini','compatible'].map(provider=>({provider,messages,trusted:true}))));
}

/** Claude text and thinking blocks that are open at the same time. */
export async function testOverlappingBlocks(compare){
  const cite={type:'char_location',cited_text:'q',document_index:0,document_title:'D',start_char_index:0,end_char_index:1};
  const event={s:i=>({type:'content_block_start',index:i,content_block:{type:'text',text:''}}),r:i=>({type:'content_block_start',index:i,content_block:{type:'thinking',thinking:''}}),
    u:i=>({type:'content_block_start',index:i,content_block:{type:'tool_use',id:'a',name:'lookup',input:{}}}),k:i=>({type:'content_block_start',index:i,content_block:{type:'compaction',content:null}}),
    t:(i,text)=>({type:'content_block_delta',index:i,delta:{type:'text_delta',text}}),h:(i,thinking)=>({type:'content_block_delta',index:i,delta:{type:'thinking_delta',thinking}}),g:i=>({type:'content_block_delta',index:i,delta:{type:'signature_delta',signature:'S'+i}}),
    j:i=>({type:'content_block_delta',index:i,delta:{type:'input_json_delta',partial_json:'{"city":"Rome"}'}}),c:i=>({type:'content_block_delta',index:i,delta:{type:'citations_delta',citation:cite}}),
    m:(i,content)=>({type:'content_block_delta',index:i,delta:{type:'compaction_delta',content}}),e:i=>({type:'content_block_stop',index:i})};
  const frames=script=>script.split(' ').map(word=>event[word[0]](+word[1],word.slice(2)));
  const scripts=['s0 t0a s1 t1b t0c e0 e1','s0 t0a s1 t1b e0 t1c e1','s0 s1 t1b t0c e1 e0','s0 t0a s1 t1b e1 t0c e0','s0 t0a s1 t1b s2 t2c t0d t1e e1 e0 e2','s0 t0a s1 t1b t0c','s0 t0a s1 t1b t0c e0','s0 t0a s1 t1b t0c e1','s0 t0a s1 e1 t0b e0',
    's0 s1 e0 e1','s0 t0a s1 e0 e1','s0 t0a s1 t1b e0 e1 s2 t2c e2','s0 t0a s1 t1b e0 s2 t2c t1d e1 e2','s0 t0a s1 t1b t0c c0 e0 c1 e1','s0 t0a c0 s1 t1b e0 e1','s0 t0a s1 t1b t0','s0 t0a s0 t0b e0','s0 t0a s1 t1b s0 t0c e0 e1',
    's0 t0a r1 h1x t0b e1 e0','r0 h0x s1 t1a h0y g0 e0 t1b e1','r0 h0x r1 h1y h0z g0 e0 g1 e1','r0 h0x r1 h1y e1 h0z e0 s2 t2a e2','s0 t0a r1 s2 t2b h1x t0c e2 e1 e0','r0 h0x r1 h1y h0z','k0 m0x s1 t1a e0 e1','s0 t0a k1 m1x t0b e1 e0',
    's0 t0a u1 j1 t0b e1 t0c e0','s0 t0a u1 j1 e1 s2 t2b t0c e2 e0','s0 t0a s1 t1b t0c e0 e1 u2 j2 e2','s0 t0a u2 s1 t1b j2 t0c e2 e0 e1','r0 h0x u1 j1 h0y e1 e0','r0 h0x r2 h2z u1 j1 h0y e1 e0 e2',
    's0 t0a c0 s1 t1b e1','s0 t0a s1 t1b c1 e0','s0 t0a s1 t1b e0 e1 t0x','s0 t0a s1 t1b e0 t0x e1','r0 h0x s1 t1a e1 g0 e0','r0 h0x s1 g0 e1 e0','s0 t0a r1 h1x g1 t0b e0 e1','s0 t0a s1 t1b s2 t2c e2 e0 e1 r3 h3x g3 e3 s4 t4d e4','s0 s1 s2 t1a e0 e1 e2','s0 t0a r0 h0x s0 t0b e0','u0 j0 s1 t1a s2 t2b e0 t1c e2 e1','r0 r1 e0 e1'];
  const open={type:'message_start',message:{id:'r',type:'message',role:'assistant',model:'claude',content:[],stop_reason:null,stop_sequence:null,usage:{input_tokens:1,output_tokens:1}}};
  const close=tools=>[{type:'message_delta',delta:{stop_reason:tools?'tool_use':'end_turn',stop_sequence:null},usage:{output_tokens:2}},{type:'message_stop'}];
  const rows=scripts.map(note=>({note,provider:'anthropic',id:'claude-opus-4-6',first:{attempts:[lines([open,...frames(note),...close(note.includes('u'))])]},second:{attempts:[lines([open,...frames('s0 t0ok e0'),...close(false)])]}}));
  // A second message, and an attempt that ends too early before a complete one.
  for(const note of ['s0 t0a','r0 h0x','s0 t0a s1 t1b t0c e0 e1','s0 t0a s1 t1b t0c','s0 t0a r1 h1x t0b e1 e0','r0 h0x s1 t1a e0 e1']){
    const body=frames(note),next=frames('s0 t0d s1 t1e t0f e1 e0'),done=lines([open,...frames('s0 t0ok e0'),...close(false)]);
    rows.push({...rows[0],note:note+' | s0 t0d s1 t1e t0f e1 e0',first:{attempts:[lines([open,...body,...close(false),open,...next,...close(false)])]}});
    if(note.length>6)rows.push({...rows[0],note:'cut '+note,first:{attempts:[lines([open,...body]),done]},second:{attempts:[done,done]}});
  }
  await compare('replay-agent',rows.flatMap(row=>[{...row,noReplay:true},{...row,inspectReasoning:true}]),run,project);
  await compare('agent-parts',rows,capture,partsOnly);
}

/** Saved UI messages in which a tool call ID appears more than once. */
export async function testRepeatedSavedCalls(compare){
  let harness;
  await testUIStreamOptions((operation,_,sdk,view)=>{harness??={operation,sdk,view};});
  const rows=[],say=(id,value)=>({id,role:'user',parts:[{type:'text',text:value}]}),id='a1';
  const states=[{state:'input-streaming'},{state:'input-available'},{state:'approval-requested',approval:{id}},{state:'approval-responded',approval:{id,approved:false,reason:'no'}},
    {state:'output-available',output:{found:true}},{state:'output-available',output:{found:true},providerExecuted:true},{state:'output-available',output:{found:true},approval:{id,approved:true}},
    {state:'output-error',errorText:'failed'},{state:'output-denied',approval:{id,approved:false}}];
  const part=(state,name='work',city='Rome')=>({type:'tool-'+name,toolCallId:'c1',input:{city},...state}),step={type:'step-start'};
  const saved=(...parts)=>({id:'m',role:'assistant',parts});
  const add=(messages,at)=>{rows.push({what:'agent-stream',entry:at%2?'direct':'stream',messages,settings:{responseMessageId:'reply',track:true},provider:'chat',tools:['work','live','plain'],bodies:true,
    replies:[answers('chat')]});};
  states.forEach((first,i)=>states.forEach((second,j)=>{
    const other=second.approval?{...second,approval:{...second.approval,id:'a2'}}:second,pair=[part(first),part(other,j%2?'work':'live','Oslo')];
    add([say('u','Hi'),saved(step,...pair)],i+j);
    add([say('u','Hi'),saved(step,...pair),say('v','Bye')],i+j+1);
    add([say('u','Hi'),saved(step,pair[0],step,pair[1]),say('v','Bye')],i+j);
    add([say('u','Hi'),saved(step,pair[0]),say('v','Bye'),{...saved(step,pair[1]),id:'n'},say('w','More')],i+j+1);
  }));
  // An approval that answers a call which already has a result, or one that is denied as well.
  // Not covered: a repeated call ID next to an approved call that would run. Blood refuses that history.
  const yes=(name,city)=>part({state:'approval-responded',approval:{id:'a2',approved:true}},name,city);
  for(const first of states.filter(value=>value.state.startsWith('output')&&!value.providerExecuted))for(const name of ['work','live'])for(const city of ['Rome','Oslo'])add([say('u','Hi'),saved(step,part(first),yes(name,city))],rows.length);
  add([say('u','Hi'),saved(step,yes('work','Rome'),part(states[3]))],0);add([say('u','Hi'),saved(step,part(states[3]),yes('work','Oslo'))],1);
  for(let i=0;i<rows.length;i+=100)await compare(harness.operation,rows.slice(i,i+100),harness.sdk,harness.view);
}

/** Saved chats and prompts whose tool has an empty name. The SDK sends them, but it never runs such a tool. */
export async function testUnnamedSavedCalls(compare){
  let harness;
  await testUIStreamOptions((operation,_,sdk,view)=>{harness??={operation,sdk,view};});
  const say=(id,value)=>({id,role:'user',parts:[{type:'text',text:value}]}),id='a1',step={type:'step-start'},rows=[];
  const states=[{state:'input-streaming'},{state:'input-available'},{state:'approval-requested',approval:{id}},{state:'approval-responded',approval:{id,approved:false,reason:'no'}},{state:'approval-responded',approval:{id,approved:true}},
    {state:'output-available',output:1},{state:'output-available',output:{found:true},providerExecuted:true},{state:'output-available',output:1,preliminary:true},{state:'output-available',output:1,approval:{id,approved:true}},
    {state:'output-error',errorText:'failed'},{state:'output-denied',approval:{id,approved:false}}];
  const named={type:'tool-work',toolCallId:'c2',input:{city:'Oslo'},state:'output-available',output:1};
  const add=(messages,provider)=>{for(const entry of ['stream','direct'])rows.push({what:'agent-stream',entry,messages,settings:{responseMessageId:'reply',track:true},provider,tools:['work','live','plain'],bodies:true,replies:[answers(provider)]});};
  for(const provider of ['chat','anthropic'])for(const state of states)for(const kind of [{type:'tool-'},{type:'dynamic-tool',toolName:''}]){
    const part={...kind,toolCallId:'c1',input:{},...state},saved=(...parts)=>({id:'m',role:'assistant',parts});
    add([say('u','Hi'),saved(part)],provider);
    add([say('u','Hi'),saved(step,part),say('v','Bye')],provider);
    add([say('u','Hi'),saved(step,part,named),say('v','Bye')],provider);
    // An approved call that runs next to it.
    add([say('u','Hi'),saved(step,part,{...named,state:'approval-responded',output:undefined,approval:{id:'a2',approved:true}})],provider);
  }
  for(let i=0;i<rows.length;i+=100)await compare(harness.operation,rows.slice(i,i+100),harness.sdk,harness.view);
  const call=(toolCallId,extra)=>({type:'tool-call',toolCallId,toolName:'',input:{city:'Rome'},...extra});
  const result=(toolCallId,toolName='',output={type:'json',value:1})=>({type:'tool-result',toolCallId,toolName,output}),hi=user('Hi'),bye=user('Bye');
  const histories=[[hi,assistant([call('a')]),toolTurn([result('a')])],[hi,assistant([call('a')]),toolTurn([result('a')]),bye],[hi,assistant([call('a')]),toolTurn([result('a','lookup')]),bye],[hi,assistant([call('a',{toolName:'lookup'})]),toolTurn([result('a')]),bye],
    [hi,assistant([call('a'),call('b',{toolName:'lookup'})]),toolTurn([result('a'),result('b','lookup')])],[hi,toolTurn([result('a')]),bye],[hi,assistant([call('a')]),bye],[hi,assistant([call('a')]),toolTurn([result('a','',{type:'error-text',value:'no'})]),bye]];
  await compareRequests(compare,histories.flatMap(messages=>['chat','responses','anthropic','gemini','compatible'].map(provider=>({provider,messages,trusted:true}))));
}

/** URL query parameters of an OpenAI-compatible provider. */
export async function testCompatibleQuery(compare){
  const all=Array.from({length:127},(_,i)=>String.fromCharCode(i+1)).join('');
  const queries=[{},{'api-version':'2024-06-01'},{b:'2',a:'1'},{a:''},{'':''},{'':'x'},{a:'x y+z&b=c#d?e/f'},{'a b':'%20'},{[all]:all},{a:'é😀\u0000'},{a:'https://example.invalid/?x=1'}];
  const rows=queries.flatMap(queryParams=>[undefined,'other'].flatMap(name=>[false,true].map(tools=>({provider:'compatible',tools,compatible:{queryParams,...(name&&{name})}}))));
  await compareRequests(compare,rows);
  const call={status:200,headers:{'content-type':'application/json'},body:JSON.stringify({id:'r',created:1,model:'m',choices:[{index:0,message:{role:'assistant',content:null,tool_calls:[{id:'a',type:'function',function:{name:'lookup',arguments:'{"city":"Rome"}'}}]},finish_reason:'tool_calls'}]})};
  const busy={status:500,headers:{'content-type':'application/json'},body:'{"error":{"message":"busy"}}'};
  const done={...call,body:JSON.stringify({id:'r',created:1,model:'m',choices:[{index:0,message:{role:'assistant',content:'ok'},finish_reason:'stop'}]})};
  await inPages(compare,'replay-agent',queries.map(queryParams=>({provider:'compatible',id:'test',buffered:true,compatible:{queryParams,name:'test'},first:{attempts:[busy,call]},second:{attempts:[done]}})));
}

/** Nesting inside Blood's limits: 128 JSON levels in a reply and 64 schema levels. The SDK has no limit of its own. */
export async function testNesting(compare){
  const nest=n=>'['.repeat(n)+']'.repeat(n);
  const reply=(message,finish_reason,extra)=>({status:200,headers:{'content-type':'application/json'},body:JSON.stringify({id:'r',created:1,model:'m',choices:[{index:0,message:{role:'assistant',...message},finish_reason}]}).replace(/}$/,`,"extra":${extra}}`)});
  const calls=args=>({content:null,tool_calls:[{id:'a',type:'function',function:{name:'lookup',arguments:args}}]});
  const rows=[1,50,120].flatMap(n=>[[nest(n),'{"city":"Rome"}'],['1',`{"city":"Rome","deep":${nest(n)}}`]].map(([extra,args])=>({provider:'chat',id:'gpt-4.1-mini',buffered:true,wide:true,first:{attempts:[reply(calls(args),'tool_calls',extra)]},second:{attempts:[reply({content:'ok'},'stop','1')]}})));
  await inPages(compare,'replay-agent',rows);
  const schema=n=>n?{type:'object',properties:{a:schema(n-1)},required:['a'],additionalProperties:false}:{type:'string'};
  await compareRequests(compare,[1,20,50].flatMap(n=>['chat','responses','anthropic','gemini','compatible'].map(provider=>({provider,output:{kind:'object',schema:schema(n)}}))));
}

// Streamed replies per provider: the frames around the text, one text delta, and a tool call.
const wires={
  chat:{open:[{id:'r',choices:[{index:0,delta:{role:'assistant'},finish_reason:null}]}],text:t=>[{id:'r',choices:[{index:0,delta:{content:t},finish_reason:null}]}],
    call:[{id:'r',choices:[{index:0,delta:{tool_calls:[{index:0,id:'a',type:'function',function:{name:'lookup',arguments:'{"city":'}}]},finish_reason:null}]},{id:'r',choices:[{index:0,delta:{tool_calls:[{index:0,function:{arguments:'"Rome"}'}}]},finish_reason:null}]}],
    think:t=>[{id:'r',choices:[{index:0,delta:{reasoning_content:t},finish_reason:null}]}],
    close:tools=>[{id:'r',choices:[{index:0,delta:{},finish_reason:tools?'tool_calls':'stop'}]},{id:'r',choices:[],usage:{prompt_tokens:1,completion_tokens:1,total_tokens:2}}]},
  responses:{open:[{type:'response.created',response:{id:'r',created_at:1,model:'m'}}],
    text:t=>[{type:'response.output_text.delta',item_id:'m',delta:t}],before:[{type:'response.output_item.added',output_index:0,item:{type:'message',id:'m'}}],after:[{type:'response.output_item.done',output_index:0,item:{type:'message',id:'m'}}],
    call:[{type:'response.output_item.added',output_index:1,item:{type:'function_call',id:'f',call_id:'a',name:'lookup',arguments:''}},{type:'response.function_call_arguments.delta',item_id:'f',output_index:1,delta:'{"city":"Rome"}'},
      {type:'response.output_item.done',output_index:1,item:{type:'function_call',id:'f',call_id:'a',name:'lookup',arguments:'{"city":"Rome"}',status:'completed'}}],
    close:()=>[{type:'response.completed',response:{id:'r',usage:{input_tokens:1,output_tokens:1}}}]},
  anthropic:{open:[{type:'message_start',message:{id:'r',type:'message',role:'assistant',model:'claude',content:[],stop_reason:null,stop_sequence:null,usage:{input_tokens:1,output_tokens:1}}}],
    before:[{type:'content_block_start',index:0,content_block:{type:'text',text:''}}],after:[{type:'content_block_stop',index:0}],text:t=>[{type:'content_block_delta',index:0,delta:{type:'text_delta',text:t}}],
    call:[{type:'content_block_start',index:1,content_block:{type:'tool_use',id:'a',name:'lookup',input:{}}},{type:'content_block_delta',index:1,delta:{type:'input_json_delta',partial_json:'{"city":"Rome"}'}},{type:'content_block_stop',index:1}],
    thinking:t=>[{type:'content_block_start',index:2,content_block:{type:'thinking',thinking:''}},...t.map(thinking=>({type:'content_block_delta',index:2,delta:{type:'thinking_delta',thinking}})),{type:'content_block_stop',index:2}],
    close:tools=>[{type:'message_delta',delta:{stop_reason:tools?'tool_use':'end_turn',stop_sequence:null},usage:{output_tokens:2}},{type:'message_stop'}]},
  gemini:{open:[],text:t=>[{candidates:[{index:0,content:{role:'model',parts:[{text:t}]}}]}],think:t=>[{candidates:[{index:0,content:{role:'model',parts:[{text:t,thought:true}]}}]}],
    call:[{candidates:[{index:0,content:{role:'model',parts:[{functionCall:{id:'a',name:'lookup',args:{city:'Rome'}}}]}}]}],
    close:()=>[{candidates:[{index:0,content:{role:'model',parts:[]},finishReason:'STOP'}],usageMetadata:{promptTokenCount:1,candidatesTokenCount:1,totalTokenCount:2}}]},
};
wires.compatible=wires.chat;
const models={chat:'gpt-4.1-mini',compatible:'test',responses:'gpt-4.1-mini',anthropic:'claude-opus-4-6',gemini:'gemini-2.5-flash'};
const lines=frames=>({status:200,headers:{'content-type':'text/event-stream'},body:frames.map(frame=>'data: '+(typeof frame==='string'?frame:JSON.stringify(frame))+'\n\n').join('')});
const answers=provider=>{const wire=wires[provider];return lines([...wire.open,...(wire.before??[]),...wire.text('ok'),...(wire.after??[]),...wire.close(false)]);};

/** A `[DONE]` event at any point of a stream, for every provider. */
export async function testDoneEvents(compare){
  const ui=[],parts=[];
  for(const [provider,wire] of Object.entries(wires))for(const tools of [false,true]){
    const frames=[...wire.open,...(wire.before??[]),...wire.text('Hi'),...(wire.after??[]),...(tools?wire.call:[]),...wire.close(tools)];
    const base={provider,id:models[provider],second:{attempts:[answers(provider)]}};
    for(let at=0;at<=frames.length;at++)for(const extra of [['[DONE]'],['[DONE]','[DONE]'],[' [DONE]'],['[DONE] '],['"[DONE]"']]){
      const row={...base,first:{attempts:[lines([...frames.slice(0,at),...extra,...frames.slice(at)])]}};
      ui.push({...row,noReplay:true});
      if(extra.length===1&&extra[0]==='[DONE]')parts.push(row,{...row,include:{rawChunks:true}});
    }
    for(const only of [[],['[DONE]'],[...wire.open],[...wire.open,'[DONE]']])ui.push({...base,noReplay:true,first:{attempts:[lines(only)]}});
  }
  await inPages(compare,'replay-agent',ui);
  for(let i=0;i<parts.length;i+=100)await compare('agent-parts',parts.slice(i,i+100),capture,partsOnly);
}

/** Tool callers that name a tool which does not exist. The SDK checks them before the prompt. */
export async function testToolRoutes(compare){
  const direct='AI_SDK_DIRECT_TOOL_CALL',a={name:'a'},b={name:'b'},late={name:'late',deferred:true},hi=[user('Hi')];
  const route=(name,...callers)=>({name,callers});
  const sets=[[[a],[route('gone','a')]],[[a],[route('gone')]],[[a],[route('a',direct),route('gone','x','y'),route('off','z')]],[[a,b],[route('b',direct),route('a','gone')]],[[a],[route('a','gone')]],[[a],[route('A',direct)]],
    [[a,b],[route('b','a',direct),route('',direct)]],[[a],[route('toString',direct)]],[[a],[route('a"b',direct)]],[[a,late],[route('late','a')]],[[a,late],[route('late','a'),route('gone','a')]],[[a,late],[route('late',direct)]],[[a],[]]];
  const chat=json({id:'r',created:1,model:'m',choices:[{index:0,message:{role:'assistant',content:'ok'},finish_reason:'stop'}]});
  const rows=sets.flatMap(([tools,routes])=>['generate','stream','agent','agent-stream'].flatMap(entry=>[hi,[]].map(messages=>
    ({provider:'chat',id:models.chat,entry,tools,routes,messages,first:{attempts:[entry.endsWith('stream')?answers('chat'):chat]}}))));
  await compare('tool-routes',rows,async input=>{
    const trace=['tool-routes'],model=fixtureModel(input.provider,input.id,async(url,init)=>{trace.push(['post',{url:String(url),body:JSON.parse(init.body)}]);const reply=input.first.attempts[0];return new Response(reply.body,{status:reply.status,headers:reply.headers});});
    const tools=Object.fromEntries(input.tools.map(({name,deferred})=>[name,tool({inputSchema:jsonSchema({type:'object'}),...(deferred&&{deferLoading:true})})]));
    const settings={model,tools,maxRetries:0,experimental_toolCallers:Object.fromEntries(input.routes.map(({name,callers})=>[name,callers]))};
    try{
      if(input.entry==='generate'){const {text}=await generateText({...settings,messages:input.messages});return [...trace,text];}
      if(input.entry==='agent'){const {text}=await new ToolLoopAgent(settings).generate({messages:input.messages});return [...trace,text];}
      let failure;const onError=({error})=>{failure=error;};
      const result=input.entry==='stream'?streamText({...settings,messages:input.messages,onError}):await new ToolLoopAgent({...settings,onError}).stream({messages:input.messages});
      await result.consumeStream();if(failure)throw failure;
      return [...trace,await result.text];
    }catch(error){
      if(error instanceof TypeError||error instanceof RangeError)throw error;
      return [...trace,{name:error.name,message:error.message,parameter:error.parameter??null,value:error.value??null}];
    }
  });
}

/** Events after the last one of a reply, for every provider except Claude, which testLateClaudeTools covers. */
export async function testLateFrames(compare){
  const failures={responses:{type:'error',code:'x',message:'busy',param:null,sequence_number:9},gemini:{error:{code:400,message:'busy',status:'INVALID_ARGUMENT'}},chat:{error:{message:'busy',type:'server_error',code:'x',param:null}}};
  failures.compatible=failures.chat;
  const rows=[];
  for(const [provider,wire] of Object.entries(wires))if(provider!=='anthropic')for(const tools of [false,true]){
    const frames=[...wire.open,...(wire.before??[]),...wire.text('Hi'),...(wire.after??[]),...(tools?wire.call:[]),...wire.close(tools)];
    const said=[...(wire.before??[]),...wire.text('late'),...(wire.after??[])],bad='{bad',odd={x:1},error=failures[provider];
    const failed={type:'response.failed',response:{id:'r',error:null,incomplete_details:null,usage:{input_tokens:1,output_tokens:1}}};
    for(const late of [[error],[bad],[odd],[bad,error],[error,bad],[error,...wire.close(tools)],[bad,...wire.close(tools)],said,[...said,...wire.close(false)],wire.close(tools),['[DONE]',error],...(tools?[]:[[...wire.call],[...wire.call,...wire.close(true)]]),...(provider==='responses'?[[failed]]:[])])
      rows.push({note:`${provider} ${tools} ${JSON.stringify(late).slice(0,60)}`,provider,id:models[provider],first:{attempts:[lines([...frames,...late])]},second:{attempts:[answers(provider)]}});
  }
  await inPages(compare,'replay-agent',rows.map(row=>({...row,noReplay:true})));
  await compare('agent-parts',rows,capture,partsOnly);
}

/** Text and reasoning deltas that are empty, for every provider. */
export async function testEmptyDeltas(compare){
  const rows=[],spreads=[[],['a'],[''],['',''],['','a'],['a',''],['a','','b'],['','a','','b','']];
  for(const [provider,wire] of Object.entries(wires))for(const texts of spreads){
    const said=[...(wire.before??[]),...texts.flatMap(wire.text),...(wire.after??[])],thoughts=wire.think?texts.flatMap(wire.think):wire.thinking?.(texts);
    const bodies=[[...said],[...said,...wire.call],[...wire.call,...said],...(thoughts?[[...thoughts,...said],[...said,...thoughts],[...thoughts],[...thoughts,...wire.call]]:[])];
    for(const body of bodies){
      const tools=body.includes(wire.call[0]);
      for(const finish of [true,false])rows.push({provider,id:models[provider],first:{attempts:[lines([...wire.open,...body,...(finish?wire.close(tools):[])]),answers(provider)]},second:{attempts:[answers(provider),answers(provider)]}});
    }
  }
  await inPages(compare,'replay-agent',rows.flatMap(row=>[{...row,noReplay:true},{...row,inspectReasoning:true}]));
  for(let i=0;i<rows.length;i+=100)await compare('agent-parts',rows.slice(i,i+100),capture,partsOnly);
}

async function repairs(input){
  const trace=[];let step=0;
  const model=fixtureModel(input.provider,input.id,async(url,init)=>{
    trace.push(['post',{url:String(url),body:JSON.parse(init.body)}]);
    const {body,...rest}=input[step++?'second':'first'].attempts[0];
    return new Response(body,rest);
  });
  // A native repair error keeps the fields of the first error, but not its message.
  const fields=error=>({name:error.name,toolName:error.toolName??null,availableTools:error.availableTools??null});
  const shown=error=>({message:error.message,...fields(error),...(error.originalError&&{original:fields(error.originalError)})});
  const settings={model,prompt:'Hi',maxRetries:0,stopWhen:stepCountIs(2),onError(){},...(input.active&&{activeTools:input.active}),
    tools:input.tools&&Object.fromEntries(input.tools.map(name=>[name,tool({inputSchema:jsonSchema({type:'object',properties:{city:{type:'string'}},required:['city']},{validate:value=>typeof value?.city==='string'?{success:true,value}:{success:false,error:new Error('Input does not match the tool schema.')}}),execute:()=>'done'})])),
    repairToolCall:async({toolCall,error})=>{
      trace.push(['repair',{id:toolCall.toolCallId,name:toolCall.toolName,input:toolCall.input,error:shown(error)}]);
      if(input.repair==='fail')throw new Error('no repair');
      return input.repair==='replace'?{...toolCall,toolName:'lookup',input:'{"city":"Rome"}'}:null;
    }};
  const result=input.stream?streamText(settings):await generateText(settings);
  if(input.stream)await result.consumeStream();
  for(const {toolCalls} of await result.steps)for(const {toolCallId,toolName,input:value,invalid=false,dynamic=false,error} of toolCalls)
    trace.push(['call',{toolCallId,toolName,input:value,invalid,dynamic,error:error?shown(error):null}]);
  return ['repairs',...trace];
}

/** Calls that an application without that tool, or without any tool, cannot run. */
export async function testUndeclaredCalls(compare){
  const rows=[],wire=wires.chat,call=(name,args)=>({id:'a',type:'function',function:{name,arguments:args}});
  const plain=(message,finish_reason)=>json({id:'r',created:1,model:'m',choices:[{index:0,message:{role:'assistant',...message},finish_reason}]});
  const streamed=(name,args)=>lines([{id:'r',choices:[{index:0,delta:{role:'assistant',tool_calls:[{index:0,...call(name,args)}]},finish_reason:null}]},...wire.close(true)]);
  for(const tools of [undefined,['lookup'],['lookup','other']])for(const active of tools?[undefined,[],['other']]:[undefined])for(const stream of [false,true])for(const repair of ['none','replace','fail'])
    for(const [name,args] of [['gone','{"city":"Rome"}'],['gone','{bad'],['gone',''],['lookup','{"city":"Rome"}'],['lookup','{}']])rows.push({provider:'chat',id:models.chat,tools,...(active&&{active}),stream,repair,
      first:{attempts:[stream?streamed(name,args):plain({content:null,tool_calls:[call(name,args)]},'tool_calls')]},second:{attempts:[stream?answers('chat'):plain({content:'ok'},'stop')]}});
  await compare('repairs',rows,repairs);
}

/** Claude tool calls whose message is followed by more events. The tool runs in both libraries. */
export async function testLateClaudeTools(compare){
  const head=(id,usage={input_tokens:3,output_tokens:1})=>({type:'message_start',message:{id,type:'message',role:'assistant',model:'claude',content:[],stop_reason:null,stop_sequence:null,usage}});
  const end=(stop_reason='end_turn',output_tokens=2)=>[{type:'message_delta',delta:{stop_reason,stop_sequence:null},usage:{output_tokens}},{type:'message_stop'}];
  const block=(index,content_block,...deltas)=>[{type:'content_block_start',index,content_block},...deltas.map(delta=>({type:'content_block_delta',index,delta})),{type:'content_block_stop',index}];
  const says=(index,text)=>block(index,{type:'text',text:''},{type:'text_delta',text}),thinks=index=>block(index,{type:'thinking',thinking:''},{type:'thinking_delta',thinking:'plan'});
  const uses=(index,id,input='{"city":"Rome"}',name='lookup')=>block(index,{type:'tool_use',id,name,input:{}},{type:'input_json_delta',partial_json:input});
  const failure={type:'error',error:{type:'overloaded_error',message:'Overloaded'}},next=head('m2',{input_tokens:7,output_tokens:0});
  const bodies={call:uses(0,'a'),said:[...says(0,'Hi'),...uses(1,'a')],thought:[...thinks(0),...uses(1,'a')],two:[...uses(0,'a'),...uses(1,'b')],bad:uses(0,'a','{"city":'),unknown:uses(0,'a','{}','gone')};
  const tails={none:[],ping:[{type:'ping'}],error:[failure],stop:[{type:'message_stop'}],delta:end('max_tokens',9).slice(0,1),again:end('max_tokens',9),ended:end('end_turn',9),text:says(5,'late'),
    open:says(5,'late').slice(0,2),stray:[{type:'content_block_delta',index:0,delta:{type:'text_delta',text:'late'}}],tool:uses(5,'c'),half:uses(5,'c').slice(0,2),think:thinks(5),message:[next,...says(0,'more'),...end('end_turn',4)],
    reopened:[next,...says(0,'more')],begun:[next],calls:[next,...uses(0,'c'),...end('tool_use',4)],same:[head('m1'),...says(0,'more'),...end()],failed:[next,failure],torn:[next,...says(0,'more'),failure],unknown:[{type:'future'}]};
  const base={provider:'anthropic',id:'claude-opus-4-6'},ok=sse([head('m3'),...says(0,'ok'),...end()]),rows=[];
  // With another attempt left, the SDK runs the tool of the failed attempt, discards its result and still asks once more for it.
  // Blood discards that attempt before it runs anything, so late errors are only compared without another attempt.
  const errors=['error','failed','torn','unknown'];
  for(const [body,blocks] of Object.entries(bodies))for(const reason of ['tool_use','end_turn','max_tokens'])for(const tail of reason==='tool_use'?Object.keys(tails):['none','error','message'])for(const noReplay of errors.includes(tail)?[true]:[true,undefined])
    rows.push({...base,note:[body,reason,tail].join(' '),noReplay,first:{attempts:[sse([head('m1'),...blocks,...end(reason),...tails[tail]]),ok]},second:{attempts:[ok,ok]}});
  for(const extra of ['data: {bad\n\n','data: [DONE]\n\n',': note\n\n']){const reply=sse([head('m1'),...bodies.call,...end('tool_use')]);rows.push({...base,noReplay:true,first:{attempts:[{...reply,body:reply.body+extra}]},second:{attempts:[ok]}});}
  // Without a stream there is one message, whose calls run for every stop reason.
  const reply=(content,stop_reason)=>json({...head('m1').message,content,stop_reason,usage:{input_tokens:3,output_tokens:2}}),call={type:'tool_use',id:'a',name:'lookup',input:{city:'Rome'}};
  for(const content of [[call],[{type:'text',text:'Hi'},call],[call,{type:'text',text:'late'}],[call,{...call,id:'b'}]])for(const reason of ['tool_use','end_turn','max_tokens','stop_sequence','pause_turn','refusal',null,'future'])
    rows.push({...base,buffered:true,first:{attempts:[reply(content,reason)]},second:{attempts:[reply([{type:'text',text:'ok'}],'end_turn')]}});
  await inPages(compare,'replay-agent',rows);
  // The SDK runs a tool while the rest of the stream waits, and Blood runs it after the stream. Only the measured times show that,
  // so they are left out where a tool runs before later events.
  const parts=rows.filter(row=>row.noReplay&&row.note).map(({noReplay:_,...row})=>row);
  const early=({note})=>!/^(bad|unknown) | max_tokens | (none|ping|error|stop|delta|unknown)$/.test(note);
  const untimed=trace=>JSON.parse(JSON.stringify(partsOnly(trace),(key,value)=>key==='performance'?undefined:value));
  for(const [chosen,view] of [[parts.filter(row=>!early(row)),partsOnly],[parts.filter(early),untimed]])
    for(let i=0;i<chosen.length;i+=100)await compare('agent-parts',chosen.slice(i,i+100),capture,view);
}

export async function testWireGaps(compare){
  await testResponsesGaps(compare);
  await testClaudeGaps(compare);
  await testHistoryGaps(compare);
  await testRepeatedSavedCalls(compare);
  await testUnnamedSavedCalls(compare);
  await testOverlappingBlocks(compare);
  await testToolRoutes(compare);
  await testCompatibleQuery(compare);
  await testNesting(compare);
  await testDoneEvents(compare);
  await testLateFrames(compare);
  await testEmptyDeltas(compare);
  await testUndeclaredCalls(compare);
  await testLateClaudeTools(compare);
}
