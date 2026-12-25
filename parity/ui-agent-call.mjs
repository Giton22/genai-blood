// What an agent run takes besides its messages: call options, prepareCall,
// time limits, steering, a stream transform, the generation step callback and
// the options of the HTTP response.
import {sdkRun,project,sse,delta,usage,answer,thinking,called,user,earlier} from './ui-stream-options.mjs';

const entries = ['direct','stream','response','pipe'], functions = entries.slice(1);
const base = {what:'agent-stream',messages:[user],settings:{responseMessageId:'reply',track:true},provider:'chat',replies:[answer]};
const words = sse([delta({content:'Hello wor'}),delta({content:'ld, how\nare'}),delta({content:' you? '}),delta({content:'Fine'}),delta({},'stop'),usage]);
const failure = {status:400,headers:{'content-type':'application/json'},body:'{"error":{"message":"bad request","type":"invalid"}}'};
const broken = sse([delta({content:'par'}),{error:{message:'broken',type:'server_error'}}]);
const loop = {tools:['work'],replies:[called('c1'),answer]};
const rows = (...list) => list.map(row=>'data: '+JSON.stringify(row)+'\n\n').join('');

function callCases() {
  const cases = [], options = [undefined,{tone:'kind'},{tone:1},{tone:'kind',more:1},{},null,'text',0,false,[]];
  for (const entry of entries) {
    for (const value of options) for (const schema of [true,false]) for (const prepare of [undefined,'rules']) {
      cases.push({...base,entry,bodies:true,call:{...(value === undefined ? {} : {options:value}),schema,prepare}});
    }
    for (const prepare of ['rules','prompt','bare','zero','throw']) for (const run of [{},loop,{...loop,messages:[user,earlier,{...user,id:'v'}]}]) {
      cases.push({...base,...run,entry,bodies:true,agent:{instructions:'Be exact.'},call:{options:{tone:'kind'},prepare}});
    }
    // The message check comes first, then the options, prepareCall and the settings.
    for (const messages of [[],[{id:'u',role:'user',parts:[]}],[user]]) for (const tone of ['kind',1]) for (const prepare of ['throw','zero',undefined]) {
      cases.push({...base,entry,messages,bodies:true,agent:{toolCallConcurrency:0},call:{options:{tone},schema:true,prepare}});
    }
    for (const agent of [{callers:['gone']},{callers:['work']},{callers:['work','gone']},{callers:[]},{callers:['gone'],toolCallConcurrency:0},{toolCallConcurrency:1}]) {
      for (const run of [loop,{...loop,replies:[failure]}]) cases.push({...base,...run,entry,bodies:true,agent});
    }
  }
  return cases;
}

function timeoutCases() {
  const cases = [], open = {headers:{'content-type':'text/event-stream'},body:''}, never = [{after:1500,body:''}];
  const role = rows(delta({role:'assistant',content:''})), text = rows(delta({content:'Hel'})), end = rows(delta({content:'lo'}),delta({},'stop'),usage)+'data: [DONE]\n\n';
  const part = rows(delta({tool_calls:[{index:0,id:'c1',type:'function',function:{name:'work',arguments:'{"ci'}}]}));
  const stalls = [
    {replies:[{...open,later:never}]},{replies:[{...open,body:role,later:never}]},{replies:[{...open,body:text,later:never}]},
    {tools:['work'],replies:[{...open,body:part,later:never}]},{tools:['work'],replies:[called('c1'),{...open,later:never}]},
    {tools:['work'],replies:[called('c1'),{...open,body:text,later:never}]},
    // A comment and a role are no output, so they do not restart a limit.
    {replies:[{...open,body:role,later:[{after:80,body:': wait\n\n'},{after:80,body:role},{after:80,body:': wait\n\n'},...never]}]},
    {replies:[{...open,body:text,later:[{after:80,body:': wait\n\n'},{after:80,body:role},{after:80,body:': wait\n\n'},...never]}]},
  ];
  const limits = [120,{totalMs:120},{stepMs:120},{firstChunkMs:120},{chunkMs:120},{stepMs:400,chunkMs:120},{totalMs:120,stepMs:400,firstChunkMs:400,chunkMs:400},{firstChunkMs:120,chunkMs:400}];
  // An agent run without a limit that applies would wait for the whole stall.
  const applies = (stall,limit) => typeof limit === 'number' || limit.totalMs || limit.stepMs || (stalled(stall) ? limit.chunkMs : limit.firstChunkMs);
  const stalled = stall => { const last = stall.replies.at(-1).body; return last === text || last === part; };
  stalls.forEach((stall,at)=>limits.forEach((timeout,index)=>{
    if (applies(stall,timeout)) cases.push({...base,...stall,entry:functions[(at+index)%3],timeout});
  }));
  // Replies that end in time, and limits that prepareCall sets.
  const late = {...open,later:[{after:40,body:role+text},{after:40,body:end}]};
  // A provider that starts its stream with the response head, and one that waits for its first event.
  const claude = 'event: message_start\ndata: '+JSON.stringify({type:'message_start',message:{id:'m',model:'c',role:'assistant',content:[],stop_reason:null,stop_sequence:null,usage:{input_tokens:3,output_tokens:1}}})+'\n\n';
  const created = 'data: '+JSON.stringify({type:'response.created',response:{id:'r',created_at:1,model:'m',service_tier:null}})+'\n\n', progress = 'data: '+JSON.stringify({type:'response.in_progress',response:{id:'r',created_at:1,model:'m'}})+'\n\n';
  for (const [provider,...bodies] of [['compatible','',': wait\n\n',text],['anthropic',': wait\n\n',claude],['responses','',created,created+progress],['gemini','',': wait\n\n']]) for (const body of bodies) {
    for (const timeout of [{firstChunkMs:120},{stepMs:120}]) cases.push({...base,provider,entry:'stream',timeout,replies:[{...open,body,later:[{after:1200,body:''}]}]});
  }
  for (const timeout of [null,400,{},{totalMs:400},{stepMs:400},{firstChunkMs:400,chunkMs:400},{chunkMs:400},{toolMs:400}]) for (const entry of functions) cases.push({...base,entry,timeout,replies:[late]});
  for (const [entry,timeout] of [['stream',undefined],['stream',{totalMs:400}],['pipe',{totalMs:120}],['direct',undefined]]) {
    cases.push({...base,entry,timeout,call:{prepare:'limit'},replies:[{...open,body:text,later:timeout?.totalMs === 400 ? [{after:200,body:end}] : never}]});
  }
  return cases;
}

// First frames without output, and then silence: does the step start?
function startCases() {
  const cases = [], open = {headers:{'content-type':'text/event-stream'}}, row = value => 'data: '+JSON.stringify(value)+'\n\n';
  const chat = fields => ({id:'r',created:1,model:'test',choices:[],...fields}), role = delta({role:'assistant',content:''});
  const chats = [role,chat({}),chat({id:undefined,created:undefined}),chat({id:'',model:'',created:0}),chat({id:null,model:null,created:1}),chat({id:undefined,model:undefined,created:undefined}),chat({id:'',model:'',created:0,choices:role.choices}),
    {id:'',object:'x',created:0,model:'',choices:[]},delta({}),delta({content:null}),delta({reasoning_content:''}),delta({tool_calls:[]})];
  const google = [{responseId:'g'},{responseId:null},{modelVersion:'v'},{usageMetadata:{promptTokenCount:3}},{responseId:'g',candidates:[]},{candidates:[{content:{role:'model',parts:[]}}]},{candidates:[{}]},{responseId:''},{responseId:'g',candidates:[{content:{parts:[{text:''}]}}]}];
  const response = {id:'r',created_at:1,model:'m'}, responses = [{type:'response.created',response:{...response,service_tier:null}},{type:'response.queued',response},{type:'response.in_progress',response},{type:'future.event'}];
  const claude = [{type:'message_start',message:{id:'m',model:'c',role:'assistant',content:[],stop_reason:null,stop_sequence:null,usage:{input_tokens:3,output_tokens:1}}},{type:'ping'}];
  for (const [provider,list] of [['compatible',chats],['chat',chats],['gemini',google],['responses',responses],['anthropic',claude]]) list.forEach((first,at)=>{
    for (const rows of [[first],[first,first]]) cases.push({...base,entry:functions[at%3],provider,timeout:{stepMs:120},replies:[{...open,body:rows.map(row).join(''),later:[{after:1500,body:''}]}]});
  });
  return cases;
}

// Tool deltas that no SDK provider can use. Some break the stream off, so the
// frames before them arrive on their own.
function malformedCases() {
  const cases = [], open = {headers:{'content-type':'text/event-stream'}}, row = value => 'data: '+JSON.stringify(value)+'\n\n';
  const f = {name:'work',arguments:'{"city":"Rome"}'}, call = {index:0,id:'c1',type:'function',function:f};
  const deltas = [{...call,function:{arguments:'{}'}},{...call,function:{name:null,arguments:'{}'}},{...call,function:{name:'',arguments:'{}'}},{index:0,function:{}},{...call,function:'work'},{...call,function:null},{...call,function:[]},
    {index:0,id:'c1',type:'function'},{...call,type:'custom'},{...call,type:null},{...call,function:{name:7,arguments:'{}'}},{...call,function:{...f,arguments:7}},{...call,function:{...f,arguments:{city:'Rome'}}},{...call,id:7},{...call,index:'0'},'text',null];
  const heads = [[],[delta({content:'use'})],[delta({content:'use'}),delta({tool_calls:[call]})]], tail = [delta({},'tool_calls'),usage].map(row).join('')+'data: [DONE]\n\n';
  for (const provider of ['chat','compatible']) deltas.forEach((bad,at)=>heads.forEach((head,n)=>{
    const next = n === 2 && bad?.index === 0 ? {...bad,index:1,...(bad.id === 'c1' ? {id:'c2'} : {})} : bad;
    for (const entry of [entries[at%4],entries[(at+1)%4]]) cases.push({...base,entry,provider,bodies:true,tools:['work'],replies:[{...open,body:head.map(row).join(''),later:[{after:20,body:row(delta({tool_calls:[next]}))},{after:20,body:tail}]},answer]});
  }));
  // send_checked and stream_agent_ui also end without an error chunk and [DONE]. They have no step callbacks.
  for (const provider of ['chat','compatible']) for (const bad of deltas.slice(0,4)) heads.forEach((head,n)=>{
    const next = n === 2 ? {...bad,index:1,...(bad.id ? {id:'c2'} : {})} : bad;
    for (const replies of [[],[called('c0')]]) cases.push({...base,entry:'checked',provider,bodies:true,tools:['work'],settings:{responseMessageId:'reply'},replies:[...replies,{...open,body:head.map(row).join(''),later:[{after:20,body:row(delta({tool_calls:[next]}))},{after:20,body:tail}]},answer]});
  });
  // Does a replay follow?
  for (const provider of ['chat','compatible']) for (const agent of [{streamRetries:1,maxRetries:1},{streamRetries:0,maxRetries:1}]) cases.push({...base,entry:'stream',provider,agent,tools:['work'],generation:true,replies:[{...open,body:row(delta({content:'use'})),later:[{after:20,body:row(delta({tool_calls:[deltas[0]]}))},{after:20,body:tail}]},answer]});
  return cases;
}

function transformCases() {
  const cases = [], replies = [[words],[answer],[sse([delta({content:' \n '}),delta({content:'a b'}),delta({},'stop'),usage])],[broken]];
  for (const transform of ['word','line','upper']) functions.forEach((entry,at)=>{
    for (const list of replies) for (const extra of [{},{settings:{responseMessageId:'reply',track:true,metadata:'all'}},{generation:true}]) cases.push({...base,entry,transform,replies:list,...extra});
    for (const tools of ['work','ask','shout']) cases.push({...base,entry,transform,bodies:true,generation:true,tools:[tools],replies:[called('c1',tools),words]});
    cases.push({...base,entry,transform,provider:'compatible',replies:[thinking]},{...base,entry,transform,replies:[failure]},
      ...(transform === 'word' && at === 0 ? [{...base,entry,transform,generation:true,replies:[broken,words],agent:{streamRetries:1,maxRetries:1}}] : []),{...base,entry:'stream',transform,cancelAfter:at+3,replies:[words]});
  });
  return cases;
}

// The steps, the callbacks and the messages of the next step come from the parts that leave the transform.
function retoldCases() {
  const cases = [], kinds = ['word','line','upper','loud','plain','quiet','mute','note','think'], open = 'data: ', row = value => open+JSON.stringify(value)+'\n\n';
  const claude = (...blocks) => ({headers:{'content-type':'text/event-stream'},body:[{type:'message_start',message:{id:'m',model:'c',role:'assistant',content:[],stop_reason:null,stop_sequence:null,usage:{input_tokens:3,output_tokens:1}}},
    ...blocks.flatMap(([content_block,...deltas],index)=>[{type:'content_block_start',index,content_block},...deltas.map(delta=>({type:'content_block_delta',index,delta})),{type:'content_block_stop',index}]),
    {type:'message_delta',delta:{stop_reason:blocks.some(([{type}])=>type === 'tool_use') ? 'tool_use' : 'end_turn',stop_sequence:null},usage:{output_tokens:5}},{type:'message_stop'}].map(event=>'event: '+event.type+'\n'+row(event)).join('')});
  const text = value => [{type:'text',text:''},{type:'text_delta',text:value}], use = id => [{type:'tool_use',id,name:'work',input:{}},{type:'input_json_delta',partial_json:'{"city":"Rome"}'}];
  const think = value => [{type:'thinking',thinking:'',signature:''},{type:'thinking_delta',thinking:value},{type:'signature_delta',signature:'s1'}];
  const gemini = text => ({headers:{'content-type':'text/event-stream'},body:row({responseId:'g',candidates:[{content:{role:'model',parts:[{text}]},finishReason:'STOP'}],usageMetadata:{promptTokenCount:3,candidatesTokenCount:2,totalTokenCount:5}})});
  const several = {tools:['work'],replies:[called('c1'),called('c2'),words]};
  const reason = id => ({...sse([delta({reasoning_content:'I look '}),delta({reasoning_content:'it up'}),delta({content:'one mo'}),delta({content:'ment'}),delta({tool_calls:[{index:0,id,type:'function',function:{name:'work',arguments:'{"city":"Rome"}'}}]}),delta({},'tool_calls'),usage])});
  const runs = [several,{...several,messages:[user,earlier,{...user,id:'v'}]},{...several,provider:'compatible',replies:[reason('c1'),reason('c2'),thinking]},{replies:[answer,words,answer],steering:[{id:'a',text:'More',queued:true},{id:'b',text:'More',queued:true}]},
    {...several,provider:'anthropic',replies:[claude(think('let me see'),text('one word'),text('two words'),use('c1')),claude(use('c2'),use('c3')),claude(text('all done'))]},
    ...['chat','anthropic','gemini'].map(provider=>({provider,replies:provider === 'chat' ? [sse([delta({},'stop'),usage]),answer] : provider === 'anthropic' ? [claude(text('')),claude(text('ok'))] : [gemini(''),gemini('ok')],steering:[{id:'a',text:'More',queued:true}]})),
    {tools:['shout'],replies:[called('c1','shout'),words]},{tools:['ask'],replies:[called('c1','ask')]},{...several,replies:[called('bad1'),words]},
    {...several,replies:[broken,called('c1'),words],agent:{streamRetries:1,maxRetries:1}},{...several,replies:[called('c1'),broken]}];
  for (const transform of kinds) runs.forEach((run,at)=>cases.push({...base,...run,entry:functions[at%3],transform,bodies:true,generation:true}));
  // The SDK refuses a delta whose block a transform did not start. Its run goes on unread, so no steering and no callbacks here.
  for (const entry of entries.slice(1)) for (const run of [{replies:[answer]},{...several,provider:'anthropic',replies:[claude(use('c1')),claude(text('all done'))]},{replies:[broken]}]) cases.push({...base,...run,entry,transform:'bare',settings:{responseMessageId:'reply',track:run.replies.length === 1}});
  return cases;
}

// Transforms that change any other part of a step. The steps, their callbacks, the returned run and the next request must follow.
function ruledCases() {
  const cases = [], open = {'content-type':'text/event-stream'}, row = value => 'data: '+JSON.stringify(value)+'\n\n', args = '{"city":"Rome"}';
  const claude = (...blocks) => ({headers:open,body:[{type:'message_start',message:{id:'m'+blocks.length,model:'c',role:'assistant',content:[],stop_reason:null,stop_sequence:null,usage:{input_tokens:3,output_tokens:1}}},
    ...blocks.flatMap(([content_block,...deltas],index)=>[{type:'content_block_start',index,content_block},...deltas.map(delta=>({type:'content_block_delta',index,delta})),{type:'content_block_stop',index}]),
    {type:'message_delta',delta:{stop_reason:blocks.some(([{type}])=>type === 'tool_use') ? 'tool_use' : 'end_turn',stop_sequence:null},usage:{output_tokens:5}},{type:'message_stop'}].map(event=>'event: '+event.type+'\n'+row(event)).join('')});
  const text = value => [{type:'text',text:''},{type:'text_delta',text:value}], think = [{type:'thinking',thinking:'',signature:''},{type:'thinking_delta',thinking:'let me see'},{type:'signature_delta',signature:'s1'}];
  const hosted = [[{type:'mcp_tool_use',id:'h1',name:'look',server_name:'srv',input:{}},{type:'input_json_delta',partial_json:'{"q":1}'}],[{type:'mcp_tool_result',tool_use_id:'h1',is_error:false,content:[{type:'text',text:'seen'}]}]];
  const use = (name,id) => [{type:'tool_use',id,name,input:{}},{type:'input_json_delta',partial_json:args}];
  const gemini = (...parts) => ({headers:open,body:parts.map((part,at)=>row({responseId:'g'+parts.length,modelVersion:'v',candidates:[{content:{role:'model',parts:[part]},...(at === parts.length-1 ? {finishReason:'STOP'} : {})}],usageMetadata:{promptTokenCount:3,candidatesTokenCount:2,totalTokenCount:5}})).join('')});
  const code = [{executableCode:{language:'PYTHON',code:'1'}},{codeExecutionResult:{outcome:'OUTCOME_OK',output:'1'}}], picture = {inlineData:{mimeType:'image/png',data:'AAAA'}};
  const responses = (...items) => ({headers:open,body:[{type:'response.created',response:{id:'r'+items.length,created_at:1,model:'m',service_tier:null}},...items.flatMap((item,output_index)=>[{type:'response.output_item.added',output_index,item:{...item,...(item.type === 'message' ? {content:[]} : item.type === 'function_call' ? {arguments:''} : {})}},
    ...(item.type === 'message' ? [{type:'response.output_text.delta',item_id:item.id,output_index,content_index:0,delta:item.content[0].text}] : item.type === 'reasoning' ? [{type:'response.reasoning_summary_part.added',item_id:item.id,summary_index:0},{type:'response.reasoning_summary_text.delta',item_id:item.id,summary_index:0,delta:'let me see'},{type:'response.reasoning_summary_part.done',item_id:item.id,summary_index:0}] : item.type === 'function_call' ? [{type:'response.function_call_arguments.delta',item_id:item.id,output_index,delta:item.arguments}] : []),
    {type:'response.output_item.done',output_index,item}]),{type:'response.completed',response:{id:'r',usage:{input_tokens:3,output_tokens:2}}}].map(row).join('')});
  const say = (id,text) => ({type:'message',id,role:'assistant',content:[{type:'output_text',text,annotations:[]}]}), wonder = {type:'reasoning',id:'rs_1',summary:[{type:'summary_text',text:'let me see'}],encrypted_content:null};
  const rest = [{type:'mcp_call',id:'h1',name:'look',server_label:'srv',arguments:'{"q":1}',output:'seen',status:'completed'},{type:'compaction',id:'cmp_1',encrypted_content:'zz'}], act = (name,id) => ({type:'function_call',id:'fc_1',call_id:id,name,arguments:args,status:'completed'});
  const reason = (id,name) => sse([delta({reasoning_content:'let me see'}),delta({content:'one'}),delta({tool_calls:[{index:0,id,type:'function',function:{name,arguments:args}}]}),delta({},'tool_calls'),usage]);
  const first = {chat:(name,id='c1')=>called(id,name),compatible:(name,id='c1')=>reason(id,name),anthropic:(name,id='c1')=>claude(think,text('one'),...hosted,use(name,id)),
    gemini:(name,id='c1')=>gemini({text:'let me see',thought:true},{text:'one'},picture,...code,{functionCall:{id,name,args:{city:'Rome'}},thoughtSignature:'c2ln'}),responses:(name,id='c1')=>responses(wonder,say('ms_1','one'),...rest,act(name,id))};
  const only = {chat:answer,compatible:thinking,anthropic:claude(think,text('one'),...hosted),gemini:gemini({text:'let me see',thought:true},picture,...code,{text:'one',thoughtSignature:'c2ln'}),responses:responses(wonder,...rest,say('ms_1','one'))};
  const last = {chat:answer,compatible:thinking,anthropic:claude(text('done')),gemini:gemini({text:'done'}),responses:responses(say('ms_2','done'))};
  const other = {anthropic:{signature:'other',cacheControl:{type:'ephemeral'}},google:{thoughtSignature:'b3RoZXI='},openai:{itemId:'it_9',reasoningEncryptedContent:'enc'},test:{n:1}};
  const parts = ['text-start','text-delta','text-end','reasoning-start','reasoning-delta','reasoning-end','tool-call','tool-result','tool-error','custom','file','reasoning-file','source'], ends = ['text-end','reasoning-end','tool-call','custom','file','reasoning-file'];
  const on = (names,change) => ({on:[names].flat(),...change}), picked = {base64:'b3RoZXI=',mediaType:'image/webp'}, block = (kind,id,text,providerMetadata) => [{type:kind+'-start',id},{type:kind+'-delta',id,text},{type:kind+'-end',id,...(providerMetadata ? {providerMetadata} : {})}];
  const call = {type:'tool-call',toolCallId:'x1',toolName:'work',input:{city:'Oslo'}}, result = {...call,type:'tool-result',output:{found:1}}, remote = {providerExecuted:true,dynamic:true,toolName:'far'}, before = (...before) => on('finish-step',{in:1,before});
  const usageOf = n => ({inputTokens:n,inputTokenDetails:{noCacheTokens:n},outputTokens:n+1,outputTokenDetails:{textTokens:n},totalTokens:99,raw:{own:n}});
  const rules = [
    [on(ends,{set:{providerMetadata:other}})],[on(parts,{unset:['providerMetadata']})],[on(['tool-call','tool-result','tool-error'],{set:{toolName:'plain'}})],[on('tool-call',{set:{toolName:'plain'}})],[on('tool-result',{set:{toolName:'mapped'}})],
    [on(['file','reasoning-file'],{set:{file:picked}})],[on('file',{set:{type:'reasoning-file'}})],...['none',{seen:2},['a',null],null].map(output=>[on('tool-result',{set:{output}})]),
    [on('tool-result',{hold:true})],[on('tool-result',{hold:true,set:{output:{seen:3}}})],
    [on('tool-result',{set:{type:'tool-error',error:'no'},unset:['output']})],[on('tool-error',{set:{error:'other'}})],[on('tool-error',{set:{type:'tool-result',output:'fine'},unset:['error']})],
    ...['stop','length','content-filter','tool-calls','error','other','interrupted'].map(finishReason=>[on('finish-step',{set:{finishReason,rawFinishReason:'own'}})]),[on('finish-step',{in:1,unset:['rawFinishReason','providerMetadata']})],
    [on('finish-step',{set:{usage:usageOf(7),providerMetadata:{test:{n:2}},response:{id:'own',modelId:'own'}}})],[on('finish',{set:{finishReason:'length',rawFinishReason:'own',totalUsage:usageOf(9),stoppedBy:'approval'}})],[on('start-step',{set:{warnings:[{type:'other',message:'own'}]}})],
    ...[['tool-call'],['tool-result'],['tool-call','tool-result','tool-error'],['custom','file','source'],['tool-approval-request'],['tool-call','tool-approval-request']].map(names=>[on(names,{drop:true})]),
    [before(call,result)],[before(result)],[before({...call,...remote},{...result,...remote})],[before({...call,...remote},{...remote,type:'tool-error',toolCallId:'x1',input:{},error:{why:'no'}})],[before({type:'source',sourceType:'url',id:'s1',url:'https://example.invalid/'},{type:'custom',kind:'openai.compaction',providerMetadata:{openai:{itemId:'cmp_9'}}},{type:'file',file:picked},{type:'reasoning-file',file:picked})],
    [on('tool-call',{before:block('text','mid','Now. ',other),after:block('reasoning','why','So.',other)})],[on('finish-step',{after:block('text','late','Late.')})],[on('tool-call',{set:{invalid:true,dynamic:true,input:'x'}})],[on('tool-call',{set:{input:'x',title:'T',toolMetadata:{a:1}}})],
  ];
  // A result without its call does not fit in the message, so the SDK breaks the stream off. Its run goes on unread.
  const breaks = ({on,drop,before}) => (drop && on.includes('tool-call') && !on.includes('tool-result')) || (before?.length === 1 && before[0].type === 'tool-result');
  // The SDK's steps share their content list with the stream, so text after the end of a step still changes the steps of the finished run. The callback and the next request do not have it.
  for (const provider of Object.keys(first)) rules.forEach((transform,at)=>{
    const run = {...base,provider,transform,entry:functions[at%3],bodies:true,generation:true,whole:true};
    const shared = transform[0].after?.[0].id === 'late' ? {whole:false} : breaks(transform[0]) ? {whole:false,generation:false,bodies:false,settings:{responseMessageId:'reply',track:false}} : {};
    cases.push({...run,...shared,tools:['work','plain','mapped'],replies:[first[provider]('work'),last[provider],last[provider]]},{...run,...shared,replies:[only[provider],last[provider]],...(breaks(transform[0]) ? {} : {steering:[{id:'a',text:'More',queued:true}]})});
    // A tool with its own model output, one that fails, one that needs an approval, and a stop condition that sees the changed call.
    const touches = JSON.stringify(transform);
    const more = [['mapped','c1',/"tool-result"|"tool-call"/],['work','bad1',/tool-error/],['ask','c1',/tool-approval|"tool-call"|finishReason/]].filter(([,,names])=>names.test(touches) && !breaks(transform[0]));
    more.forEach(([name,id],index)=>cases.push({...run,...shared,entry:functions[(at+index)%3],tools:['work','plain','mapped','ask'],replies:[first[provider](name,id),last[provider]]}));
    if (transform[0].set?.toolName) cases.push({...run,tools:['work','plain','mapped'],agent:{stopOn:'plain'},replies:[first[provider]('work'),last[provider]]});
  });
  return cases;
}

// Results that arrive in a later step, and steps with two results: how often, in which order and with which values does a tool convert its output for the model?
// The UI step events are left out: in the SDK they overtake the generation event as soon as a step converts several outputs.
function lateCases() {
  const cases = [], args = JSON.stringify({city:'Rome'});
  const reply = (opens,...calls) => ({...(opens ? {opens} : {}),headers:{'content-type':'text/event-stream'},body:[{type:'message_start',message:{id:'m'+calls.length,model:'c',role:'assistant',content:[],stop_reason:null,stop_sequence:null,usage:{input_tokens:3,output_tokens:1}}},
    ...(calls.length ? calls : [null]).flatMap((call,index)=>[{type:'content_block_start',index,content_block:call ? {type:'tool_use',id:call[1],name:call[0],input:{}} : {type:'text',text:''}},
      {type:'content_block_delta',index,delta:call ? {type:'input_json_delta',partial_json:call[0] === 'wait' ? '{}' : args} : {type:'text_delta',text:'done'}},{type:'content_block_stop',index}]),
    {type:'message_delta',delta:{stop_reason:calls.length ? 'tool_use' : 'end_turn',stop_sequence:null},usage:{output_tokens:5}},{type:'message_stop'}].map(event=>'event: '+event.type+'\ndata: '+JSON.stringify(event)+'\n\n').join('')});
  const on = (names,change) => ({on:[names].flat(),...change}), seen = {set:{output:{seen:2}}};
  const block = [{type:'text-start',id:'n'},{type:'text-delta',id:'n',text:'Note.'},{type:'text-end',id:'n'}];
  const rules = [undefined,[on('finish-step',{before:block})],[on('tool-result',seen)],[on('tool-result',{...seen,id:'a'})],[on('tool-result',{...seen,id:'c1'})],[on('tool-result',{...seen,id:'c2'})],[on('tool-result',{hold:true})],[on('tool-result',{hold:true,id:'a'})],[on('tool-result',{hold:true,id:'c1'})],
    [on('tool-result',{hold:true,...seen})],[on('tool-result',{set:{toolName:'plain'}})],[on('tool-result',{set:{toolName:'mapped'}})],[on('tool-result',{set:{type:'tool-error',error:'no'},unset:['output']})],[on('tool-error',{set:{error:'other'}})],
    [on('tool-error',{set:{type:'tool-result',output:'fine'},unset:['error']})],[on('tool-result',{set:{input:{city:'Oslo'}}})],[on('tool-result',{set:{providerMetadata:{anthropic:{cacheControl:{type:'ephemeral'}}}}})],[on('tool-result',{drop:true})],[on('tool-result',{drop:true,id:'a'})]];
  const a = ['mapped-later','a'], z = ['mapped-later','z'], c1 = ['mapped','c1'], c2 = ['mapped','c2'], wait = ['wait','w1'], again = ['wait','w2'], end = reply();
  const runs = [
    {replies:[reply('',a),reply('first',wait),end]},{replies:[reply('',['later','a']),reply('first',wait),end]},{replies:[reply('',['mapped-later','bad-a']),reply('first',wait),end]},
    {replies:[reply('',a),reply('',c1),reply('first',wait),end]},{replies:[reply('',a,z),reply('first',wait),reply('second',again),end]},{replies:[reply('',a,c1),reply('first',wait),end]},
    // The last step waits for every result and has results of its own.
    {agent:{steps:2},replies:[reply('',a),reply('first',c1)]},{agent:{steps:2},replies:[reply('',a),reply('first',c1,c2)]},{agent:{steps:2},replies:[reply('',a),reply('first',wait)]},
    {agent:{steps:2,toolCallConcurrency:1},replies:[reply('',c1,c2),end]},{agent:{steps:2,toolCallConcurrency:1},replies:[reply('',c1,['mapped','bad1'],c2),end]},
  ];
  rules.forEach((transform,at)=>runs.forEach((run,n)=>cases.push({...base,...run,...(transform ? {transform} : {}),provider:'anthropic',model:'claude-new',settings:{responseMessageId:'reply',track:false},entry:functions[(at+n)%3],bodies:true,generation:true,whole:true,tools:['mapped','plain','later','mapped-later','wait']})));
  return cases;
}

function steeringCases() {
  const cases = [], say = (id,queued=false) => ({id,text:'Say '+id,queued});
  const lists = [[],[say('a')],[say('a',true)],[say('a'),say('b')],[say('a',true),say('b',true)],[say('a',true),say('b')],[say('a'),say('a')],[{id:'e',text:''}]];
  for (const entry of functions) for (const steering of lists) for (const run of [{replies:[answer,answer,answer]},{tools:['work'],replies:[called('c1'),answer,answer,answer]},
    {tools:['ask'],replies:[called('c1','ask'),answer,answer]},{messages:[user,earlier,{...user,id:'v'}],replies:[answer,answer,answer]}]) {
    cases.push({...base,...run,entry,steering,bodies:true});
  }
  // Runs that fail or stop, before, during and after the steps that could deliver a message.
  const cut = body => ({headers:{'content-type':'text/event-stream'},body,abort:true}), open = {headers:{'content-type':'text/event-stream'}};
  const part = rows(delta({content:'par'})), late = [{after:20,body:rows(delta({tool_calls:[{index:0,id:'c9',type:'function',function:{arguments:'{}'}}]}))}], never = [{after:1500,body:''}];
  const ends = [failure,broken,cut(''),cut(part),{...open,body:part,later:late},sse([])];
  const stops = [...ends.map(end=>({replies:[end]})),...ends.map(end=>({tools:['work'],replies:[called('c1'),end]})),...ends.slice(0,4).map(end=>({replies:[answer,end]})),
    ...['compatible','responses','anthropic','gemini'].flatMap(provider=>[{provider,replies:[cut('')]},{provider,replies:[failure]}]),...[cut(''),failure].map(end=>({provider:'compatible',tools:['work'],replies:[called('c1'),end]})),{provider:'compatible',replies:[answer,cut('')]},
    {replies:[broken,answer,answer,answer],agent:{streamRetries:1,maxRetries:1}},{replies:[broken,failure],agent:{streamRetries:1,maxRetries:1}},{replies:[{...open,body:part,later:never}],timeout:{stepMs:120}},{replies:[{...open,body:'',later:never}],timeout:{totalMs:120}},
    {tools:['work'],replies:[called('c1'),{...open,body:part,later:never}],timeout:{chunkMs:120}},{agent:{toolCallConcurrency:0}},{agent:{callers:['gone']},tools:['work']},{call:{prepare:'throw'}},{call:{prepare:'zero'}},{messages:[]}];
  for (const steering of [[say('a')],[say('a',true)],[say('a'),say('b',true)],[say('a',true),say('b',true)],[say('a'),say('a')]]) {
    stops.forEach((run,at)=>cases.push({...base,...run,entry:functions[at%3],steering,bodies:true}));
    // After a client leaves, the SDK settles no waiting message, and it has sent the request before the client reads a frame. Blood
    // sends none and calls the waiting messages aborted. Only messages that were delivered before can be compared.
    if (!steering.some(({queued})=>queued)) for (const cancelAfter of [4,8]) cases.push({...base,tools:['work'],replies:[called('c1'),answer,answer],entry:'stream',steering,cancelAfter});
  }
  return cases;
}

function stepCases() {
  const cases = [], runs = [{},{provider:'compatible',replies:[thinking]},loop,{...loop,replies:[called('bad1'),answer]},{...loop,replies:[called('c1','gone'),answer]},{...loop,replies:[called('c1','work','{"city":1}'),answer]},
    {tools:['ask'],replies:[called('c1','ask')]},{replies:[failure]},{replies:[broken]},{replies:[sse([])]}];
  for (const entry of entries) for (const legacy of [false,true]) for (const run of runs) for (const track of [true,false]) {
    cases.push({...base,...run,entry,legacy,generation:true,settings:{responseMessageId:'reply',track}});
  }
  return cases;
}

function httpCases() {
  const cases = [], options = [{},{status:201},{status:201,statusText:'Made'},{statusText:''},{headers:{'x-a':'1','Content-Type':'text/plain'}},{headers:{'cache-control':'no-store'},status:599},{copy:true},{copy:true,headers:{'x-a':'1'}},{keepAliveMs:60000}];
  for (const entry of ['response','pipe']) for (const http of options) for (const run of [{},loop,{replies:[failure]},{replies:[broken]},{messages:[]}]) {
    cases.push({...base,...run,entry,http,settings:{responseMessageId:'reply'}});
  }
  return cases;
}

// Files that a provider refuses before the request, with the SDK's error class.
function fileCases() {
  const cases = [], kinds = ['audio/ogg','video/mp4','application/zip','text/csv'];
  for (const provider of ['chat','compatible','anthropic','responses','gemini']) kinds.forEach((mediaType,at)=>{
    const messages = [{id:'u',role:'user',parts:[{type:'text',text:'x'},{type:'file',mediaType,url:'data:'+mediaType+';base64,AAAA'}]}];
    for (const entry of [entries[at],entries[(at+1)%4]]) cases.push({...base,entry,provider,messages,bodies:true,replies:[failure]});
  });
  return cases;
}

// Saved calls that are approved, denied, answered or still open. The SDK runs the approved ones, then prepareStep, and only
// the request looks for missing results. So the messages of prepareStep decide, and a refused step tells no start.
function preparedCases() {
  const cases = [], input = {city:'Rome'};
  const saved = (id,state) => ({type:'tool-work',toolCallId:id,input,...{
    approved:{state:'approval-responded',approval:{id:'ok-'+id,approved:true}},denied:{state:'approval-responded',approval:{id:'ok-'+id,approved:false,reason:'no'}},
    asked:{state:'approval-requested',approval:{id:'ok-'+id}},open:{state:'input-available'},done:{state:'output-available',output:{found:true}}}[state]});
  const turn = (...parts) => ({id:'m',role:'assistant',parts:[{type:'step-start'},...parts]}), next = {...user,id:'v'};
  const states = ['approved','denied','asked','open','done'];
  const turns = [...states.map(state=>turn(saved('c1',state))),...states.flatMap(one=>states.map(two=>turn(saved('c1',one),saved('c2',two)))),turn(saved('bad1','approved')),turn(saved('bad1','approved'),saved('c2','open'))];
  const histories = [[],[user],[user,earlier,next],...turns.flatMap((last,at)=>[[user,last],at%2 ? [user,earlier,next,last] : [user,last,next]])];
  const say = {role:'user',content:'Go on.'}, call = id => ({role:'assistant',content:[{type:'tool-call',toolCallId:id,toolName:'work',input}]});
  const result = (...ids) => ({role:'tool',content:ids.map(toolCallId=>({type:'tool-result',toolCallId,toolName:'work',output:{type:'text',value:'given'}}))});
  const edits = [undefined,{add:[]},{add:[result('c1')]},{add:[result('c2')]},{add:[result('c1','c2')]},{strip:'c1'},{strip:'c2'},{add:[call('c9')]},{add:[call('c9'),result('c9')]},{add:[say]},
    {set:[say]},{set:[say,call('c9')]},{set:[say,call('c9'),result('c9')]},{set:[say,call('c9'),say]}];
  // The function without the options of a UI message stream reads no parts. It gets every case.
  histories.forEach((messages,at)=>edits.forEach((edit,index)=>{
    for (const entry of ['checked',functions[(at+index)%3]]) cases.push({...base,entry,messages,tools:['work'],bodies:true,told:true,replies:[answer],settings:{responseMessageId:'reply',...(entry === 'checked' ? {} : {track:true})},...(edit ? {edits:{0:edit}} : {})});
  }));
  // The same edits in the step after a tool call, whose messages the run itself made.
  for (const edit of edits.slice(1)) for (const entry of ['checked','stream']) for (const messages of [[user],[user,turn(saved('c0','approved'))]])
    cases.push({...base,entry,messages,tools:['work'],bodies:true,told:true,replies:[called('c1'),answer],settings:{responseMessageId:'reply'},edits:{1:edit}});
  // A waiting message is in the prompt when the request is refused. The class DirectChatTransport takes no messages.
  for (const edit of [undefined,...edits.slice(2,7),{set:[say]}]) for (const entry of functions) for (const queued of [true,false]) for (const state of states)
    cases.push({...base,entry,messages:[user,turn(saved('c1',state),saved('c2',state === 'done' ? 'open' : 'done'))],tools:['work'],bodies:true,told:true,replies:[answer,answer],settings:{responseMessageId:'reply'},steering:[{id:'a',text:'More',queued}],...(edit ? {edits:{0:edit}} : {})});
  // One tool at a time, so that its events have one order.
  return cases.map(item=>({...item,agent:{toolCallConcurrency:1}}));
}

export async function testUIPreparedStep(compareAsync) { await compareAsync('ui-gaps',preparedCases(),sdkRun,project); }

export async function testUIAgentCall(compareAsync) {
  for (const cases of [callCases(),transformCases(),steeringCases(),stepCases(),fileCases(),httpCases(),timeoutCases(),startCases(),malformedCases(),retoldCases(),ruledCases(),lateCases()]) await compareAsync('ui-gaps',cases,sdkRun,project);
}
