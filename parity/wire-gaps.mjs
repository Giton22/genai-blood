import {run,project} from './replay-agent.mjs';
import {compareRequests} from './provider-options.mjs';

const user=content=>({role:'user',content}),assistant=content=>({role:'assistant',content}),toolTurn=content=>({role:'tool',content});
const text=(value,openai)=>({type:'text',text:value,...(openai&&{providerOptions:{openai}})});
const json=body=>({status:200,headers:{'content-type':'application/json'},body:JSON.stringify(body)});
const sse=frames=>({status:200,headers:{'content-type':'text/event-stream'},body:frames.map(frame=>'data: '+JSON.stringify(frame)+'\n\n').join('')});
const settings=[undefined,{store:false},{conversation:'c'},{previousResponseId:'r'},{previousResponseId:'r',store:false}];

async function inPages(compare,operation,rows,size=200){
  for(let start=0;start<rows.length;start+=size)await compare(operation,rows.slice(start,start+size),run,project);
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

export async function testWireGaps(compare){
  await testResponsesGaps(compare);
}
