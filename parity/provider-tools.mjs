import {compareRequests} from './provider-options.mjs';

// A tool set entry with an ID is a provider tool. Other entries are functions.
const only=(id,args={},name='hosted')=>({[name]:{id,args}});
const lookup={lookup:{}};
const choices=['auto','none','required',{type:'tool',toolName:'hosted'}];

const answer={kind:'object',schema:{type:'object',properties:{city:{type:'string'}},required:['city'],additionalProperties:false}};

const place=[{type:'approximate'},{type:'approximate',city:'Oslo',region:'Oslo',country:'NO',timezone:'Europe/Oslo',other:1},{type:'exact'},{city:'Oslo'},null];
const callers=[[],['direct'],['code_execution_20250825','code_execution_20260120'],['programmatic'],'direct',null];
const list=[[],['a.com','b.com'],['a.com',1],'a.com',null];
const amount=[0,3,1.5,-1,'3',null];
const inclusion=['full','excluded','none',null];
const each=fields=>Object.entries(fields).flatMap(([key,values])=>values.map(value=>({[key]:value})));

const search=each({maxUses:amount,allowedDomains:list,blockedDomains:list,allowedCallers:callers,userLocation:place,responseInclusion:inclusion});
const fetching=each({maxUses:amount,allowedDomains:list,blockedDomains:list,allowedCallers:callers,citations:[{enabled:true},{enabled:false,other:1},{},true,null],
  maxContentTokens:amount,useCache:[true,false,1,null],responseInclusion:inclusion});
const screen=[{},{displayWidthPx:1024,displayHeightPx:768},{displayWidthPx:1024,displayHeightPx:768,displayNumber:1,enableZoom:true,other:1},{displayWidthPx:'wide',enableZoom:null}];

const claudeTools={
  wait_20261101:[{},...each({maxWaitSeconds:[1,60,86400,86401,0,1.5,'60',null],other:[1]})],
  code_execution_20250522:[{},{other:1}],code_execution_20250825:[{}],code_execution_20260120:[{}],
  computer_20241022:screen,computer_20250124:screen,computer_20251124:screen,
  computer_toolset_20260801:[{},...each({configs:[{},{zoom:{}},{zoom:{enabled:false},wait:{enabled:true,deferLoading:true},key:{deferLoading:false,other:1}},
    {fly:{enabled:true}},{zoom:{enabled:1}},{zoom:null},[],null]})],
  text_editor_20241022:[{}],text_editor_20250124:[{}],text_editor_20250429:[{}],text_editor_20250728:[{},...each({maxCharacters:amount})],
  bash_20241022:[{}],bash_20250124:[{}],memory_20250818:[{}],
  web_fetch_20250910:[{},...fetching],web_fetch_20260209:[{},...fetching],web_fetch_20260318:[{},...fetching],
  web_search_20250305:[{},...search],web_search_20260209:[{},...search],web_search_20260318:[{},...search],
  tool_search_regex_20251119:[{}],tool_search_bm25_20251119:[{}],
  advisor_20260301:[{},...each({maxUses:amount,maxTokens:[1024,1023,2000.5,null],caching:[{type:'ephemeral',ttl:'5m'},{type:'ephemeral',ttl:'1h',other:1},{type:'ephemeral'},{ttl:'1h'},null],
    other:[1]}).map(args=>({model:'claude-opus-4-6',...args})),{model:1}],
  unknown_tool:[{}],
};

const secrets=[{domain:'a.com',name:'KEY',value:'x'}];
const networks=[{type:'disabled'},{type:'disabled',allowedDomains:['a.com']},{type:'allowlist',allowedDomains:['a.com']},{type:'allowlist',allowedDomains:[],domainSecrets:[{...secrets[0],other:1}]},
  {type:'allowlist'},{type:'allowlist',allowedDomains:['a.com'],domainSecrets:[{domain:'a.com'}]},{type:'open'},{},null];
const memory=['1g','4g','16g','64g','2g',null];
const files=[[],['file_1'],[1],null];
const reference={type:'skillReference',providerReference:{openai:'skill_1'}};
const inline={type:'inline',name:'n',description:'d',source:{type:'base64',mediaType:'application/zip',data:'AA=='}};
const skills=[[],[reference],[{...reference,version:'2'},inline],[{type:'skillReference',providerReference:{anthropic:'skill_1'}}],[{type:'skillReference'}],
  [{...inline,source:{type:'base64',mediaType:'application/pdf',data:'AA=='}}],[{...inline,source:undefined}],[{type:'other'}],null];
const localSkills=[[],[{name:'n',description:'d',path:'/p',other:1}],[{name:'n',description:'d'}],null];
const compare_=(value,type='eq')=>({key:'k',type,value});

const openaiTools={
  file_search:[{},{vectorStoreIds:'vs'},...each({vectorStoreIds:[[],['vs_1','vs_2'],[1]]}),...each({maxNumResults:amount,ranking:[{},{ranker:'auto'},{ranker:'auto',scoreThreshold:.5,other:1},{scoreThreshold:'1'},null],
    filters:[compare_('a'),compare_(1,'gte'),compare_(true,'ne'),compare_(['a','b'],'in'),compare_([1],'nin'),compare_(null),compare_('a','like'),{...compare_('a'),other:1},
      {type:'and',filters:[]},{type:'or',filters:[compare_('a'),{type:'and',filters:[compare_(1),{type:'or',filters:[compare_(false)]}]}],other:1},{type:'and',filters:[{type:'and'}]},{type:'xor',filters:[]},{},null]})
    .map(args=>({vectorStoreIds:['vs_1'],...args}))],
  local_shell:[{}],apply_patch:[{}],computer:[{}],programmatic_tool_calling:[{}],
  shell:[{},...each({environment:[{},null,{type:'local'},{type:'other'},...localSkills.map(skills=>({skills})),{type:'local',skills:localSkills[1]},
    {type:'containerReference',containerId:'c'},{type:'containerReference'},{type:'containerAuto'},
    ...each({fileIds:files,memoryLimit:memory,networkPolicy:networks,skills}).map(args=>({type:'containerAuto',...args}))]})],
  web_search_preview:[{},...each({searchContextSize:['low','medium','high','max',null],userLocation:place,other:[1]})],
  web_search:[{},...each({externalWebAccess:[true,false,1,null],filters:[{},{allowedDomains:['a.com']},{allowedDomains:[],blockedDomains:['b.com'],other:1},{allowedDomains:'a.com'},null],
    imageSettings:[{},{caption:true,maxResults:1},{maxResults:0},{maxResults:1.5},{caption:1},null],searchContentTypes:[[],['text'],['image'],['text','image'],['video'],null],
    searchContextSize:['low','medium','high','max',null],userLocation:place})],
  code_interpreter:[{},...each({container:['cntr_1','',{},...each({fileIds:files,memoryLimit:memory,networkPolicy:networks,other:[1]}),1,[],null]})],
  image_generation:[{},...each({action:['generate','edit','auto','draw',null],background:['auto','opaque','transparent','none'],inputFidelity:['low','high','medium'],
    inputImageMask:[{},{fileId:'f'},{imageUrl:'https://a.com/x.png',other:1},{fileId:1},null],model:['gpt-image-1',1],moderation:['auto','low','high'],outputCompression:[0,100,101,-1,1.5],
    outputFormat:['png','jpeg','webp','gif'],partialImages:[0,3,4],quality:['auto','low','medium','high','xhigh','max','best'],size:['1024x1024','auto','2048x1152','1x','x1','1x1x1',' 1x1','1x1\n','big',null],other:[1]})],
  mcp:[{},{serverLabel:'s'},{serverUrl:'https://a.com'},{serverLabel:'s',connectorId:'c'},{serverLabel:'s',tunnelId:'t'},{serverLabel:'s',tunnelId:'t',serverUrl:'https://a.com'},{serverLabel:'s',tunnelId:'t',connectorId:'c'},
    ...each({allowedTools:[[],['a'],[1],{},{readOnly:true},{readOnly:false,toolNames:['a'],other:1},{toolNames:'a'},'a',null],authorization:['token',1],connectorId:['c'],headers:[{},{'X-Camel':'a',snake_case:'b'},{a:1},null],
      requireApproval:['always','never','maybe',{},{never:{}},{never:{toolNames:['a']}},{never:{toolNames:'a'}},{always:{toolNames:['a']}},null],serverDescription:['d',1]})
      .map(args=>({serverLabel:'s',serverUrl:'https://a.com',...args}))],
  custom:[{},...each({description:['d','',1],async:[true,false,1],format:[{type:'text'},{type:'text',other:1},{type:'grammar',syntax:'lark',definition:'start: "a"'},{type:'grammar',syntax:'regex',definition:'a'},
    {type:'grammar',syntax:'ebnf',definition:'a'},{type:'grammar',syntax:'lark'},{type:'json'},null]})],
  tool_search:[{},...each({execution:['server','client','both',null],description:['d','',1],parameters:[{},{type:'object',properties:{someKey:{type:'string'}}},[],null]})],
  video_read:[{},...each({execution:['server','client','both',null]})],
  unknown_tool:[{}],
};

const googleTools={
  google_search:[{},{searchTypes:{webSearch:{}},timeRangeFilter:{startTime:'2026-01-01T00:00:00Z',endTime:'2026-02-01T00:00:00Z'},anyKey:1}],
  enterprise_web_search:[{},{other:1}],url_context:[{},{other:1}],code_execution:[{},{other:1}],
  file_search:[{},{fileSearchStoreNames:['fileSearchStores/a'],topK:3,metadataFilter:'a = 1'}],
  vertex_rag_store:[{ragCorpus:'corpora/1',topK:2},{ragCorpus:'corpora/1'},{}],
  google_maps:[{},{other:1}],unknown_tool:[{}],
};
const googleModels=['gemini-2.5-flash','gemini-2.0-flash','gemini-1.5-pro','gemini-pro','gemini-3-pro-preview','gemini-3-flash-preview','gemini-3.1-flash-image-preview','gemini-3-pro-image-preview',
  'gemini-nano-banana-3','gemini-nano-banana-2.1','nano-banana-pro-preview','my-Nano-Banana','gemma-3-12b-it','gemini-robotics-er-1.5-preview','gemini-robotics-er-1.6-preview','aqa','gemini-flash-latest','gemini-9-flash',
  'gemini-4-argon','publishers/google/models/gemini-2.5-pro','other'];

/** Every Claude tool version, with valid and invalid arguments. */
export async function testClaudeProviderTools(compare){
  const rows=[],row=(tools,extra={})=>rows.push({provider:'anthropic',tools,...extra});
  for(const [id,values] of Object.entries(claudeTools))for(const args of values)row(only('anthropic.'+id,args),{id:'claude-opus-5'});
  for(const id of Object.keys(claudeTools)){
    const args=id==='advisor_20260301'?{model:'claude-opus-4-6'}:{};
    const tools=only('anthropic.'+id,args);
    for(const toolChoice of choices)for(const model of ['claude-sonnet-4-5','claude-opus-5','claude-3-haiku-20240307'])
      row({...tools,...lookup},{id:model,toolChoice,output:toolChoice==='auto'?answer:undefined});
    for(const toolChoice of [...choices.slice(1),{type:'tool',toolName:'lookup'}]){
      row({...lookup,...tools},{id:'claude-opus-5',toolChoice});
      row({...lookup,...tools},{toolChoice,output:answer,providerOptions:{anthropic:{structuredOutputMode:'jsonTool'}}});
      row({...lookup,...tools},{toolChoice,providerOptions:{anthropic:{thinking:{type:'enabled',budgetTokens:2000}}}});
      row({...lookup,...tools},{toolChoice,providerOptions:{anthropic:{disableParallelToolUse:true}}});
    }
    row(tools,{providerOptions:{anthropic:{container:{skills:[{type:'anthropic',skillId:'pptx'}]}}}});
    row({...tools,...only('anthropic.web_search_20260209',{},'finder')});
  }
  row({...only('openai.web_search'),...only('google.google_search',{},'other'),...only('mine',{},'third')});
  row({...only('openai.web_search'),...lookup},{toolChoice:{type:'tool',toolName:'hosted'}});
  row(only('anthropic.bash_20250124',{},'bash'),{toolChoice:{type:'tool',toolName:'bash'},id:'claude-opus-5'});
  row({lookup:{anthropic:{cacheControl:{type:'ephemeral'}}},...only('anthropic.code_execution_20250825')});
  row({lookup:{openai:{deferLoading:true}},...only('anthropic.code_execution_20250825')});
  await compareRequests(compare,rows);
}

/** Every OpenAI Responses tool, with valid and invalid arguments. */
export async function testOpenAIProviderTools(compare){
  const rows=[],row=(tools,{id='gpt-4.1-mini',...extra}={})=>rows.push({provider:'responses',id,tools,...extra});
  for(const [id,values] of Object.entries(openaiTools))for(const args of values){
    row(only('openai.'+id,args),{id:id==='video_read'?'gpt-6.3-astra':'gpt-5'});
    if(id==='custom'||id==='video_read')row(only('openai.'+id,args),{id:'gpt-6-astra'});
  }
  const valid={file_search:{vectorStoreIds:['vs_1']},mcp:{serverLabel:'s',serverUrl:'https://a.com'}};
  for(const id of Object.keys(openaiTools))for(const name of ['hosted',id]){
    const tools=only('openai.'+id,valid[id],name),model=id==='video_read'?'gpt-6.3-astra':undefined;
    for(const toolChoice of [...choices.slice(0,3),{type:'tool',toolName:name},{type:'tool',toolName:'lookup'}])row({...lookup,...tools},{id:model,toolChoice});
    for(const toolNames of [[name],[id],['lookup',name],['missing',id]])row({...tools,...lookup},{id:model,providerOptions:{openai:{allowedTools:{toolNames}}}});
    for(const openai of [{store:false},{include:[]},{include:['reasoning.encrypted_content']},{includeWebSearchSources:false},{logprobs:2,store:false},{previousResponseId:'r'},{conversation:'c'},{store:true}])
      row(tools,{id:model??'gpt-5',providerOptions:{openai}});
    row(tools,{id:model,output:answer});
  }
  const web={hosted:{id:'openai.web_search',args:{searchContentTypes:['image']}}};
  for(const openai of [undefined,{store:false},{include:['web_search_call.results']},{includeWebSearchSources:false}])row({...web,...only('openai.code_interpreter',{},'code')},{id:'gpt-5',providerOptions:{openai}});
  // Two names for one hosted tool, and names that are also provider names.
  const pair={one:{id:'openai.mcp',args:{...valid.mcp,serverLabel:'a'}},two:{id:'openai.mcp',args:{...valid.mcp,serverLabel:'b'}}};
  const same={one:{id:'openai.web_search',args:{}},two:{id:'openai.web_search',args:{searchContextSize:'low'}}};
  const deferred={one:{id:'openai.tool_search',args:{}},two:{id:'openai.tool_search',args:{execution:'client'}}};
  const clash={web_search:{},hosted:{id:'openai.web_search',args:{}}},odd={shell:{id:'openai.web_search',args:{}},web_search:{id:'openai.shell',args:{}}};
  for(const tools of [pair,same,deferred,clash,odd])for(const toolNames of [['mcp'],['web_search'],['tool_search'],['one','two'],['shell','web_search'],['hosted','web_search'],['lookup','mcp']])
    row({...tools,...lookup},{providerOptions:{openai:{allowedTools:{toolNames,mode:'required'}}}});
  for(const tools of [pair,same,deferred,clash,odd])for(const toolName of Object.keys(tools))row(tools,{toolChoice:{type:'tool',toolName}});
  row({...only('openai.video_read'),...only('openai.video_read',{},'again')},{id:'gpt-6.3-astra'});
  row({...only('anthropic.bash_20250124'),...only('google.google_search',{},'other')});
  row({...only('anthropic.bash_20250124'),...lookup},{toolChoice:{type:'tool',toolName:'hosted'}});
  for(const [client,conversation] of [['client',undefined],['client','c'],['server',undefined]])for(const store of [undefined,true,false])
    row(only('openai.video_read',{execution:client}),{id:'gpt-6.3-astra',providerOptions:{openai:{store,conversation}}});
  row({tools:{openai:{namespace:{name:'n',description:'d'}}},...only('openai.tool_search')});
  row({tools:{openai:{deferLoading:true}},...only('openai.programmatic_tool_calling')});
  await compareRequests(compare,rows);
}

/** Every Google tool on models with and without support. */
export async function testGoogleProviderTools(compare){
  const rows=[],row=(tools,extra={})=>rows.push({provider:'gemini',tools,...extra});
  for(const [id,values] of Object.entries(googleTools))for(const args of values)for(const model of googleModels)row(only('google.'+id,args),{id:model});
  const some={...only('google.google_search',{},'finder'),...only('google.url_context',{},'pages')},none=only('google.unknown_tool');
  for(const id of googleModels)for(const tools of [some,none,only('google.file_search')])for(const toolChoice of [undefined,'auto','none','required',{type:'tool',toolName:'lookup'}]){
    row({...tools,...lookup},{id,toolChoice});
    if(toolChoice!=='required')row(tools,{id,toolChoice:toolChoice?.type?{type:'tool',toolName:Object.keys(tools)[0]}:toolChoice});
  }
  for(const id of ['gemini-2.5-flash','gemini-3-pro-preview'])for(const strict of [true,false])for(const output of [undefined,answer])
    for(const google of [undefined,{retrievalConfig:{latLng:{latitude:1,longitude:2}}},{structuredOutputs:false}])for(const tools of [some,none]){
      row({...tools,...lookup},{id,strict,output,providerOptions:{google}});
      row(tools,{id,output,providerOptions:{google}});
    }
  const rag=only('google.vertex_rag_store',{ragCorpus:'c'});
  for(const id of ['gemini-2.5-flash','gemini-3-pro-preview'])for(const toolChoice of ['auto','none','required'])for(const output of [undefined,answer])
    row({...rag,...lookup},{id,toolChoice,output,providerOptions:{google:{streamFunctionCallArguments:true}}});
  row({...only('openai.web_search'),...lookup});
  row(only('openai.web_search'));
  await compareRequests(compare,rows);
}

/** The Chat adapters cannot send provider tools. */
export async function testChatProviderTools(compare){
  const rows=[];
  for(const provider of ['chat','compatible'])for(const id of ['openai.web_search','openai.custom','anthropic.bash_20250124','anthropic.wait_20261101','google.google_search','mine'])
    for(const toolChoice of [undefined,...choices])for(const extra of [{},lookup])for(const output of [undefined,answer])
      rows.push({provider,tools:{...only(id),...extra},toolChoice,output});
  await compareRequests(compare,rows);
}

/** Provider tools that a Claude tool change adds, removes or names. */
export async function testClaudeToolChanges(compare){
  const rows=[],change=(...toolChanges)=>({role:'system',content:'',providerOptions:{anthropic:{toolChanges}}});
  const hosted=(id,args={},name='late')=>({type:'provider',id:'anthropic.'+id,name,args}),plain={type:'function',name:'late',inputSchema:{type:'object',properties:{}}};
  const add=tool=>({type:'tool_addition',tool}),named=(toolName,type='tool_addition')=>({type,toolName});
  const row=(changes,extra={},first=false)=>rows.push({provider:'anthropic',id:'claude-opus-5',trusted:true,...extra,
    messages:[...(first?[change(...changes)]:[]),{role:'user',content:'Hi'},...(first?[]:[change(...changes)])]});
  for(const [id,values] of Object.entries(claudeTools))for(const args of [values[0],{maxUses:'x',maxCharacters:'x',model:1}])for(const first of [false,true]){
    row([add(hosted(id,args))],{},first);row([add(hosted(id,args)),named('lookup','tool_removal')],{tools:lookup},first);
  }
  for(const id of ['web_search_20260209','code_execution_20250825','computer_20251124','computer_toolset_20260801','wait_20261101','bash_20250124','unknown_tool'])
    for(const type of ['tool_addition','tool_removal'])for(const extra of [{},{id:'claude-sonnet-4-5'}])row([named('hosted',type)],{tools:only('anthropic.'+id),...extra});
  const inline=[plain,hosted('web_search_20260209',{},'finder'),hosted('web_search_20260209',{},'web_search'),hosted('code_execution_20250825',{},'hosted'),hosted('computer_20251124',{displayWidthPx:1,displayHeightPx:1})];
  const picks=['auto','none','required',...['lookup','hosted'].map(toolName=>({type:'tool',toolName}))];
  for(const tool of inline)for(const toolChoice of picks)for(const id of ['claude-opus-5','claude-sonnet-4-5'])for(const first of [false,true])
    for(const extra of [{},{output:answer},{output:answer,providerOptions:{anthropic:{structuredOutputMode:'jsonTool'}}},{providerOptions:{anthropic:{thinking:{type:'enabled',budgetTokens:2000}}}},
      {providerOptions:{anthropic:{disableParallelToolUse:true}}},{providerOptions:{anthropic:{mcpServers:[{type:'url',name:'m',url:'https://a.com'}]}}}])
      for(const tools of [{...lookup,...only('anthropic.bash_20250124')},{...lookup,...only('anthropic.web_search_20260209')}])row([add(tool)],{id,tools,toolChoice,...extra},first);
  for(const tool of inline)for(const name of ['late','finder','hosted','lookup'])for(const tools of [undefined,lookup,only('anthropic.bash_20250124')])
    rows.push({provider:'anthropic',id:'claude-opus-5',trusted:true,tools,messages:[{role:'user',content:'Hi'},change(add(tool)),{role:'assistant',content:'Hello'},{role:'user',content:'Hi'},change(named(name,'tool_removal'),named(name))]});
  // Tools that exist only in the messages.
  for(const tool of inline)for(const toolChoice of [undefined,'auto','none'])for(const extra of [{},{output:answer},{providerOptions:{anthropic:{disableParallelToolUse:true}}},{output:answer,providerOptions:{anthropic:{structuredOutputMode:'jsonTool'}}}])
    for(const first of [false,true])row([add(tool)],{toolChoice,...extra},first);
  for(const toolChoice of ['auto','none','required',{type:'tool',toolName:'late'},{type:'tool',toolName:'gone'}])for(const changes of [[],[add(plain)]])for(const model of ['claude-opus-5','claude-sonnet-4-5'])for(const output of [undefined,answer])for(const mode of ['auto','jsonTool'])
    row(changes,{id:model,toolChoice,output,providerOptions:{anthropic:{structuredOutputMode:mode,mcpServers:[{type:'url',name:'m',url:'https://a.com'}]}}});
  await compareRequests(compare,rows);
}

/** Custom tools that a Responses history loads. */
export async function testLoadedCustomTools(compare){
  const rows=[],args={description:'d',async:true,format:{type:'grammar',syntax:'lark',definition:'a'}};
  const entries=[{type:'custom',name:'hosted'},{type:'custom',name:'hosted',description:'other',format:{type:'text'}},{type:'custom',name:'lookup'},{type:'function',name:'hosted',parameters:{}},{type:'custom',name:'gone'}];
  const sets=[only('openai.custom',args),only('openai.custom'),only('openai.web_search'),only('openai.custom',{format:1}),{...only('openai.custom'),...lookup},{hosted:{openai:{omitFromRequestTools:true}},...only('openai.custom',{},'lookup')}];
  for(const tools of sets)for(const list of [...entries.map(entry=>[entry]),[entries[0],entries[1]],[entries[0],entries[4],entries[2]]])for(const id of ['gpt-6-astra','gpt-4.1-mini'])
    for(const openai of [undefined,{allowedTools:{toolNames:['hosted']}},{allowedTools:{toolNames:['lookup']}}])
      rows.push({provider:'responses',id,tools,trusted:true,providerOptions:{openai},messages:[{role:'user',content:'Hi'},{role:'system',content:'',providerOptions:{openai:{additionalTools:list}}},{role:'user',content:'Again'}]});
  await compareRequests(compare,rows);
}

const result=(type,value)=>({type,value});
const wrongOutputs=[result('json',{}),result('json',null),result('text','plain'),result('error-text','bad'),result('error-json',{code:1}),{type:'execution-denied'},{type:'execution-denied',reason:'No'},
  {type:'execution-denied',providerOptions:{openai:{approvalId:'p'}}},result('content',[{type:'text',text:'one'},{type:'file',mediaType:'image/png',data:{type:'data',data:'iVBORw0KGgo='}}])];
const points=[{type:'click',button:'left',x:1,y:2},{type:'click',button:'right',x:1,y:2,keys:['a']},{type:'double_click',x:1,y:2},{type:'drag',path:[{x:1,y:2},{x:3,y:4}],keys:[]},{type:'keypress',keys:['a']},
  {type:'move',x:1,y:2,other:1},{type:'screenshot'},{type:'scroll',x:1,y:2,scrollX:3,scrollY:4,keys:['b']},{type:'type',text:'t'},{type:'wait'}];
const check=[{id:'c'},{id:'c',code:'k',message:'m',other:1}];
const videoRead={type:'read',execution:'client',status:'completed',fileId:'f',startSeconds:0,endSeconds:2.5,modalities:['frames','audio']};
const size={durationSeconds:2,width:3,height:4,sourceFps:5,hasAudio:true,other:1};
// [inputs, outputs]
const clientCalls={
  local_shell:[[{action:{type:'exec',command:['ls']}},{action:{type:'exec',command:['ls','-l'],timeoutMs:5,user:'u',workingDirectory:'/w',env:{A:'b'},other:1},extra:1},{action:{command:['ls']}},{}],[result('json',{output:'x'}),result('json',{output:'x',other:1}),result('json',{output:1})]],
  shell:[[{action:{commands:['ls']}},{action:{commands:['ls'],timeoutMs:5,maxOutputLength:9}},{action:{}},{}],[result('json',{output:[]}),result('json',{output:[{stdout:'a',stderr:'b',outcome:{type:'exit',exitCode:1}},{stdout:'',stderr:'',outcome:{type:'timeout'}}],maxOutputLength:5}),result('json',{output:[{stdout:'a'}]})]],
  apply_patch:[[{callId:'k',operation:{type:'create_file',path:'a',diff:'+b'}},{callId:'k',operation:{type:'delete_file',path:'a',diff:'x'}},{callId:'k',operation:{type:'update_file',path:'a'}},{}],[result('json',{status:'completed'}),result('json',{status:'failed',output:'no'}),result('json',{status:'other'})]],
  computer:[[{actions:points,pendingSafetyChecks:check,status:'completed'},{actions:[],pendingSafetyChecks:[],status:'incomplete'},{actions:[{type:'fly'}],pendingSafetyChecks:[],status:'completed'},{}],
    [result('json',{output:{type:'computer_screenshot',imageUrl:'https://a.com/x.png'}}),result('json',{output:{type:'computer_screenshot',fileId:'f',detail:'original'},acknowledgedSafetyChecks:check}),result('json',{output:{type:'other'}}),result('json',{output:{type:'computer_screenshot'}})]],
  custom:[['text',{a:1},'',null],[result('json','x'),result('json',{a:[1]})]],
  tool_search:[[{arguments:{goal:'x'},call_id:'k'},{arguments:{goal:'x'}},{arguments:null,call_id:null},{call_id:1},{}],[result('json',{tools:[]}),result('json',{tools:[{type:'function',name:'a',parameters:{}}]}),result('json',{tools:1})]],
  video_read:[[videoRead,{...videoRead,fileId:undefined,videoId:'v',frames:{fps:1,crop:{x:1,y:2,width:3,height:4,other:1},size:{width:5,height:6}},compression:.5},{type:'metadata',execution:'client',fileId:'f'},{type:'metadata',execution:'server',videoId:'v'},{type:'read'},{}],
    [result('json',{type:'read',output:'x'}),result('json',{type:'read'}),result('json',{type:'read',status:'completed',output:{frames:[{timestampSeconds:1,imageUrl:'u'},{timestampSeconds:2}],audio:{startSeconds:0,audioUrl:'a'}}}),
      result('json',{type:'read',output:{audio:{startSeconds:0}}}),result('json',{type:'metadata',output:size}),result('json',{type:'metadata',output:'x'})]],
};

/** Calls and results of tools that the host runs for OpenAI, as a Responses history sends them. */
export async function testOpenAIClientHistory(compare){
  const rows=[];
  const settings=[undefined,{store:false},{previousResponseId:'r'},{previousResponseId:'r',store:false},{conversation:'c'}];
  for(const [kind,[inputs,outputs]] of Object.entries(clientCalls))for(const name of [kind,'mine']){
    const id=kind==='video_read'?'gpt-6.3-astra':'gpt-5';
    const add=(input,output,openai,itemId,tools,extra)=>{
      const options={...(itemId&&{itemId}),...extra};
      rows.push({provider:'responses',id,tools,providerOptions:{openai},messages:[{role:'user',content:'Hi'},
        {role:'assistant',content:[{type:'tool-call',toolCallId:'a',toolName:name,input,...(Object.keys(options).length&&{providerOptions:{openai:options}})}]},
        {role:'tool',content:[{type:'tool-result',toolCallId:'a',toolName:name,output}]}]});
    };
    const tools=only('openai.'+kind,kind==='tool_search'?{execution:'client'}:{},name);
    for(const openai of settings)for(const itemId of [undefined,'item_1']){
      for(const input of inputs)add(input,outputs[0],openai,itemId,tools);
      for(const output of [...outputs,...wrongOutputs])add(inputs[0],output,openai,itemId,tools);
      add(inputs[0],outputs[0],openai,itemId);
      for(const extra of [{async:true},{caller:{type:'program',callerId:'g'}},{namespace:'n'}])add(inputs[0],outputs[0],openai,itemId,tools,extra);
    }
  }
  // Calls that OpenAI ran, with their results in the same message.
  const program=[[{code:'1',fingerprint:'f'}],[result('json',{result:'x',status:'completed'}),result('text','x')]];
  for(const [kind,[inputs,outputs]] of Object.entries({...clientCalls,programmatic_tool_calling:program}))for(const name of [kind,'mine'])for(const openai of settings)for(const itemId of [undefined,'item_1']){
    const id=kind==='video_read'?'gpt-6.3-astra':'gpt-5',options=itemId&&{providerOptions:{openai:{itemId}}};
    const add=(input,output,tools)=>rows.push({provider:'responses',id,tools,providerOptions:{openai},messages:[{role:'user',content:'Hi'},{role:'assistant',content:[
      {type:'tool-call',toolCallId:'a',toolName:name,input,providerExecuted:true,...options},{type:'text',text:'b'},{type:'tool-result',toolCallId:'a',toolName:name,output,...(options&&{providerOptions:{openai:{itemId:'out_1'}}})}]},
      {role:'user',content:'More'}]});
    const tools=only('openai.'+kind,kind==='shell'?{environment:{type:'containerAuto'}}:{},name);
    for(const input of inputs)add(input,outputs[0],tools);
    for(const output of [...outputs,result('text','x'),result('error-json',{a:1}),{type:'execution-denied'}])add(inputs[0],output,tools);
    add(inputs[0],outputs[0]);
  }
  const say=(providerOptions)=>({type:'text',text:'one',...(providerOptions&&{providerOptions})}),mark={openai:{promptCacheBreakpoint:{mode:'explicit'}}};
  const file=(data,mediaType='image/png',extra={})=>({type:'file',mediaType,data,...extra}),bytes={type:'data',data:'iVBORw0KGgo='};
  const contents=[[],[say(mark)],[file(bytes,'image/png',{providerOptions:{openai:{imageDetail:'low',...mark.openai}}})],[file(bytes,'application/pdf',{filename:'a.pdf'})],[file(bytes,'application/pdf')],
    [file({type:'reference',reference:{openai:'file_1'}})],[file({type:'text',text:'x'},'text/plain'),say()],[{type:'custom',providerOptions:{openai:{a:1}}},say()]];
  const video={type:'read',execution:'client',startSeconds:0,endSeconds:1,modalities:[]};
  for(const openai of settings){
    const add=(kind,input,output,extra={},id='gpt-5')=>rows.push({provider:'responses',id,tools:only('openai.'+kind,kind==='tool_search'?{execution:'client'}:{}),providerOptions:{openai},messages:[{role:'user',content:'Hi'},
      {role:'assistant',content:[{type:'text',text:'first'},{type:'tool-call',toolCallId:'a',toolName:'hosted',input}]},{role:'tool',content:[{type:'tool-result',toolCallId:'a',toolName:'hosted',output,...extra}]}]});
    for(const id of ['gpt-5','gpt-6-astra']){
      for(const value of contents)add('custom','x',result('content',value),{},id);
      for(const output of [result('text','t'),result('json',{a:1}),result('error-text','e'),{type:'execution-denied',reason:'No'}])add('custom','x',output,{providerOptions:mark},id);
    }
    add('tool_search',JSON.stringify({arguments:{a:1},call_id:'k'}),result('json',{tools:[]}));
    add('tool_search','{',result('json',{tools:[]}));
    add('video_read',JSON.stringify(video),result('json',{type:'read'}),{},'gpt-6.3-astra');
    for(const output of [result('json',{type:'metadata',output:size}),result('json',{type:'metadata',output:{...size,sourceFps:undefined}}),result('text','x'),result('error-text','x')])
      add('video_read',{type:'metadata',execution:'client',fileId:'f'},output,{},'gpt-6.3-astra');
  }
  await compareRequests(compare,rows);
}

/** Saved calls of the tools that the host runs for Claude. */
export async function testClaudeClientHistory(compare){
  const rows=[];
  const base={type:'tool-call',toolCallId:'a',toolName:'mine'},reply={type:'tool-result',toolCallId:'a',toolName:'mine'};
  const inputs=[{action:'left_click',coordinate:[1,2]},{coordinate:[1,2],action:'zoom'},{action:'fly'},{action:''},{action:1},{action:null},{},{a:1},'x','{"action":"zoom"}','{',null,[],[1],5,true];
  const outputs=[result('text','x'),result('text',''),result('json',{a:1}),result('error-text','x'),result('error-json',{a:1}),{type:'execution-denied'},{type:'execution-denied',reason:'No'},
    result('content',[{type:'text',text:'x'},{type:'file',mediaType:'image/png',data:{type:'data',data:'iVBORw0KGgo='}}]),result('content',[])];
  const metadata=[undefined,{anthropic:{}},...each({toolsetName:['computer','other','',1,null]}).map(anthropic=>({anthropic})),{anthropic:{toolsetName:'computer',caller:{type:'direct'}}},
    {anthropic:{caller:{type:'code_execution_20250825',toolId:'t'}}},{anthropic:{cacheControl:{type:'ephemeral'}}},{anthropic:{toolsetName:'computer',status:'running'}},{openai:{toolsetName:'computer'}}];
  const kinds=[['computer_toolset_20260801',{}],['computer_toolset_20260801',{configs:{zoom:{enabled:false}}}],['computer_20251124',{displayWidthPx:1,displayHeightPx:1}],['bash_20250124',{}],
    ['text_editor_20250728',{}],['text_editor_20250124',{}],['memory_20250818',{}]];
  const declared=[undefined,...kinds.flatMap(([kind,args])=>['mine','computer'].map(name=>only('anthropic.'+kind,args,name))),{...only('anthropic.computer_toolset_20260801',{},'mine'),lookup:{}},
    {...only('anthropic.computer_toolset_20260801',{},'mine'),...only('anthropic.computer_toolset_20260801',{},'second')}];
  for(const tools of declared)for(const toolName of ['mine','computer','second','bash']){
    const add=(input,output,call,answer,extra)=>rows.push({provider:'anthropic',id:'claude-sonnet-4-5',tools,...extra,messages:[{role:'user',content:'Hi'},
      {role:'assistant',content:[{type:'text',text:'first'},{...base,toolName,input,...(call&&{providerOptions:call})}]},
      {role:'tool',content:[{...reply,toolName,output,...(answer&&{providerOptions:answer})}]}]});
    for(const input of inputs){add(input,outputs[0]);add(input,outputs[0],{anthropic:{toolsetName:'computer'}},{anthropic:{toolsetName:'computer'}})}
    for(const output of outputs)add(inputs[0],output);
    for(const call of metadata)for(const answer of [undefined,call])add(inputs[0],outputs[0],call,answer);
    for(const status of ['running','completed','failed','other'])for(const output of [outputs[0],outputs[3]])add(inputs[0],output,undefined,{anthropic:{status}});
    for(const toolChoice of choices)add(inputs[0],outputs[0],undefined,undefined,{toolChoice});
  }
  // Running results need Claude's wait tool, which some models do not support.
  const wait=only('anthropic.wait_20261101',{},'wait');
  for(const id of ['claude-opus-5-5','claude-sonnet-4-5','claude-next'])for(const tools of [wait,{...wait,lookup:{}},{lookup:{}},undefined])for(const toolChoice of [undefined,...choices])
    for(const status of ['running','completed',undefined])for(const output of [outputs[0],outputs[3],outputs[7]])
      rows.push({provider:'anthropic',id,tools,toolChoice,messages:[{role:'user',content:'Hi'},{role:'assistant',content:[{...base,input:{a:1}}]},
        {role:'tool',content:[{...reply,output,providerOptions:{anthropic:{status}}}]}]});
  await compareRequests(compare,rows);
}

// Every way to remove or replace one nested value.
const change=value=>value===null||typeof value!=='object'?['x',1,null,true,[],{}]:[...(Array.isArray(value)?[null,{}]:[null,[],'x']),
  ...Object.entries(value).flatMap(([key,item])=>{
    const keep=next=>Array.isArray(value)?value.map((old,i)=>i==key?next:old):{...value,[key]:next};
    return [...change(item).map(keep),...(Array.isArray(value)?[]:[Object.fromEntries(Object.entries(value).filter(([name])=>name!==key))])];
  }),...(Array.isArray(value)?[]:[{...value,other:1}])];

/** Saved results of the tools that Claude runs itself, with every field changed in turn. */
export async function testClaudeServerHistory(compare){
  const rows=[],files=type=>[{type,file_id:'f',other:1}],run={stdout:'a',stderr:'b',return_code:0};
  const pdf={type:'base64',mediaType:'application/pdf',data:'JVBE'},text={type:'text',mediaType:'text/plain',data:'x'};
  const page={type:'web_fetch_result',url:'https://a.com/',retrievedAt:'2026-01-01',content:{type:'document',title:'A',citations:{enabled:true},source:text}};
  const hit={type:'web_search_result',url:'https://a.com/',title:'A',pageAge:'1 day',encryptedContent:'e'};
  // [tool, declaration, inputs, valid results, error result]
  const kinds=[
    ['code_execution','code_execution_20250825',[{type:'programmatic-tool-call',code:'1'},{type:'bash_code_execution',command:'ls'},{type:'text_editor_code_execution',command:'view',path:'/a'},{code:'1'}],
      [{type:'code_execution_result',...run,content:files('code_execution_output')},{type:'encrypted_code_execution_result',...run,encrypted_stdout:'c',content:files('code_execution_output')},
        {type:'bash_code_execution_result',...run,content:files('bash_code_execution_output')},{type:'bash_code_execution_tool_result_error',error_code:'e'},{type:'text_editor_code_execution_tool_result_error',error_code:'e'},
        {type:'text_editor_code_execution_view_result',content:'x',file_type:'text',num_lines:1,start_line:1,total_lines:1},{type:'text_editor_code_execution_create_result',is_file_update:true},
        {type:'text_editor_code_execution_str_replace_result',lines:['a'],new_lines:1,new_start:1,old_lines:1,old_start:1}],{type:'code_execution_tool_result_error',errorCode:'e'}],
    ['web_fetch','web_fetch_20250910',[{url:'https://a.com/'}],[page,{...page,content:{...page.content,source:pdf}}],{type:'web_fetch_tool_result_error',errorCode:'e'}],
    ['web_search','web_search_20250305',[{query:'x'}],[[hit],[hit,{...hit,title:null}],[]],{type:'web_search_tool_result_error',errorCode:'e'}],
    ['tool_search_tool_regex','tool_search_regex_20251119',[{pattern:'a',limit:1}],[[{type:'tool_reference',toolName:'lookup'}],[]],{type:'tool_search_tool_result_error',errorCode:'e'}],
    ['tool_search_tool_bm25','tool_search_bm25_20251119',[{query:'a'}],[[{type:'tool_reference',toolName:'lookup'}]],{type:'tool_search_tool_result_error',errorCode:'e'}],
    ['advisor','advisor_20260301',[{},{a:1}],[{type:'advisor_result',text:'x',stopReason:'end_turn'},{type:'advisor_redacted_result',encryptedContent:'x',stopReason:'end_turn'},
      {type:'advisor_tool_result_error',errorCode:'e'}],{type:'advisor_tool_result_error',errorCode:'e'}],
    ['other',undefined,[{a:1}],[{a:1}],{a:1}]];
  for(const [wire,declared,inputs,results,failure] of kinds)for(const [name,tools] of [[wire,undefined],['mine',declared&&only('anthropic.'+declared,{},'mine')]]){
    if(name==='mine'&&!declared)continue;
    const options=declared==='advisor_20260301'&&tools?only('anthropic.advisor_20260301',{model:'claude-opus-4-6'},'mine'):tools;
    const add=(input,output,provider={},ends=[{role:'user',content:'More'}])=>rows.push({provider:'anthropic',id:'claude-opus-4-6',tools:options,messages:[{role:'user',content:'Hi'},{role:'assistant',content:[
      {type:'tool-call',toolCallId:'s',toolName:name,input,providerExecuted:true,...provider.call},...(output===undefined?[]:[{type:'tool-result',toolCallId:'s',toolName:name,output,...provider.result}]),{type:'text',text:'b'}]},...ends]});
    const caller={providerOptions:{anthropic:{caller:{type:'code_execution_20260120',toolId:'t'}}}},cache={providerOptions:{anthropic:{cacheControl:{type:'ephemeral'}}}};
    for(const input of [...inputs,null,'x',[],{type:1}])add(input,result('json',results[0]));
    add(inputs[0],undefined);
    for(const valid of results){
      for(const provider of [{call:caller,result:caller},{call:cache,result:cache},{result:cache}])add(inputs[0],result('json',valid),provider);
      for(const value of [valid,...change(valid)])add(inputs[0],result('json',value));
      add(inputs[0],result('error-json',valid));add(inputs[0],result('text',JSON.stringify(valid)));
    }
    for(const kind of ['json','error-json'])for(const value of [failure,...change(failure),JSON.stringify(failure)])add(inputs[0],result(kind,value));
    // The text null is left out, because it crashes the SDK.
    for(const value of [JSON.stringify(failure),'x','','{}','5','[1]','{"errorCode":null}','{"errorCode":1}'])for(const kind of ['error-text','error-json','json'])add(inputs[0],result(kind,value));
    for(const output of [{type:'execution-denied'},result('content',[{type:'text',text:'x'}]),result('content',[])])add(inputs[0],output);
  }
  // Connector calls and results of an MCP server.
  for(const options of [{type:'mcp-tool-use',serverName:'s'},{type:'mcp-tool-use'},{type:'mcp-tool-use',serverName:1},{type:'mcp-tool-use',serverName:null},{type:'other',serverName:'s'}])
    for(const output of [result('json',[{type:'text',text:'x'}]),result('json','x'),result('json',null),result('error-json',[{type:'text',text:'x'}]),result('text','x'),result('error-text','x'),{type:'execution-denied'}])
      for(const both of [true,false]){
        const call={type:'tool-call',toolCallId:'s',toolName:'echo',input:{a:1},providerExecuted:true,providerOptions:{anthropic:options}};
        rows.push({provider:'anthropic',id:'claude-opus-4-6',messages:[{role:'user',content:'Hi'},{role:'assistant',content:[...(both?[call]:[]),
          {type:'tool-result',toolCallId:'s',toolName:'echo',output,providerOptions:{anthropic:options}},{type:'text',text:'b'}]},{role:'user',content:'More'}]});
      }
  await compareRequests(compare,rows);
}

/** Saved results of the tools that OpenAI runs itself, with every field changed in turn. */
export async function testResponsesServerHistory(compare){
  const rows=[],settings=[{store:false},{store:true},{store:false,previousResponseId:'r'},{previousResponseId:'r'},{conversation:'c'}];
  // [tool, arguments, input, results]
  const search={action:{type:'search',query:'x',queries:['x','y']},sources:[{type:'url',url:'https://a.com/'},{type:'api',name:'n'}]};
  const kinds=[['web_search',{},{},[search,{action:{type:'openPage',url:'https://a.com/'}},{action:{type:'findInPage',url:'https://a.com/',pattern:'p'}},{}]],
    ['web_search_preview',{},{},[search]],
    ['code_interpreter',{},{code:'1',containerId:'c'},[{outputs:[{type:'logs',logs:'1'},{type:'image',url:'https://a.com/'}]}]],
    ['file_search',{vectorStoreIds:['v']},{},[{queries:['x'],results:[{attributes:{a:1},fileId:'f',filename:'a.txt',score:0.5,text:'x'}]}]],
    ['image_generation',{},{},[{result:'iVBO'}]],
    ['mcp',{serverLabel:'s',serverUrl:'https://a.com'},{a:1},[{type:'call',serverLabel:'s',name:'echo',arguments:'{}',output:'x'}]],
    ['tool_search',{},{arguments:{paths:['a']},call_id:null},[{tools:[{type:'function',name:'a'}]}]],
    ['programmatic_tool_calling',{},{code:'1',fingerprint:'f'},[{result:'x',status:'completed'}]],
    ['shell',{environment:{type:'containerAuto'}},{action:{commands:['ls']}},[{output:[{stdout:'a',stderr:'',outcome:{type:'exit',exitCode:0}},{stdout:'',stderr:'',outcome:{type:'timeout'}}],maxOutputLength:5}]]];
  for(const [kind,args,input,results] of kinds)for(const name of [kind,'mine'])for(const openai of settings)for(const itemId of [undefined,'out_1']){
    const add=(output,{tools=only('openai.'+kind,args,name),call=true,given=input}={})=>rows.push({provider:'responses',id:'gpt-5',tools,providerOptions:{openai},messages:[{role:'user',content:'Hi'},{role:'assistant',content:[
      ...(call?[{type:'tool-call',toolCallId:'a',toolName:name,input:given,providerExecuted:true,...(itemId&&{providerOptions:{openai:{itemId:'item_1'}}})}]:[]),{type:'text',text:'b'},
      {type:'tool-result',toolCallId:'a',toolName:name,output,...(itemId&&{providerOptions:{openai:{itemId}}})}]},{role:'user',content:'More'}]});
    for(const valid of results){
      for(const value of openai.store===false&&!openai.previousResponseId?[valid,...change(valid)]:[valid,null,{},'x'])add(result('json',value));
      add(result('error-json',valid));add(result('text',JSON.stringify(valid)));add(result('error-text','x'));add({type:'execution-denied'});add(result('json',{type:'execution-denied'}));
      add(result('content',[{type:'text',text:'x'}]));add(result('json',valid),{call:false});add(result('json',valid),{tools:null});
    }
    if(openai.store===false)for(const given of change(input))add(result('json',results[0]),{given});
  }
  await compareRequests(compare,rows);
}

/** Saved Gemini code runs and server tools, with every field changed in turn. */
export async function testGoogleServerHistory(compare){
  const rows=[],run={language:'PYTHON',code:'1'},ran={outcome:'OUTCOME_OK',output:'x'};
  const server={serverToolCallId:'g1',serverToolType:'GOOGLE_SEARCH_WEB'};
  const metadata=[undefined,server,{...server,thoughtSignature:'s'},{thoughtSignature:'s'},{serverToolCallId:'g1'},{serverToolType:'X'},...change(server).map(value=>value&&typeof value==='object'&&!Array.isArray(value)?value:undefined).filter(Boolean),
    {...server,serverToolCallId:''},{...server,serverToolType:''}];
  for(const id of ['gemini-2.5-flash','gemini-3-pro-preview'])for(const toolName of ['code_execution','other'])for(const providerExecuted of [true,undefined])for(const separate of [false,true]){
    const add=(input,output,call,answer=call)=>{
      const reply={type:'tool-result',toolCallId:'a',toolName,output,...(answer&&{providerOptions:{google:answer}})};
      rows.push({provider:'gemini',id,messages:[{role:'user',content:'Hi'},{role:'assistant',content:[{type:'tool-call',toolCallId:'a',toolName,input,...(providerExecuted&&{providerExecuted}),...(call&&{providerOptions:{google:call}})},
        ...(separate?[]:[reply]),{type:'text',text:'b'}]},...(separate?[{role:'tool',content:[reply]}]:[]),{role:'user',content:'More'}]});
    };
    for(const input of [run,...change(run),JSON.stringify(run),'x','',{a:1}])for(const call of [undefined,server])add(input,result('json',ran),call);
    for(const value of [ran,...change(ran),JSON.stringify(ran)])for(const call of [undefined,server])add(run,result('json',value),call);
    for(const output of [result('text','x'),result('error-text','x'),result('error-json',{a:1}),{type:'execution-denied',reason:'No'},result('content',[{type:'text',text:'x'}])])for(const call of [undefined,server])add(run,output,call);
    for(const call of metadata)for(const answer of [call,undefined])add(run,result('json',ran),call,answer);
  }
  await compareRequests(compare,rows);
}

/** Results of provider-run tools that a prompt puts in a separate tool message. */
export async function testSeparateServerResults(compare){
  const rows=[];
  const outputs=[result('json',{a:1}),result('text','x'),result('error-text','x'),result('error-json',{a:1}),{type:'execution-denied'},{type:'execution-denied',reason:'No'},result('content',[{type:'text',text:'x'}])];
  for(const [provider,id,extra,options] of [['chat','gpt-5',{}],['compatible','test',{}],['gemini','gemini-2.5-flash',{}],['gemini','gemini-3-pro-preview',{}],['anthropic','claude-opus-4-6',{}],
    ['responses','gpt-5',{}],['responses','gpt-5',{providerOptions:{openai:{store:false}}}],['responses','gpt-5',{},{openai:{itemId:'item_1'}}],['responses','gpt-5',{providerOptions:{openai:{store:false}}},{openai:{itemId:'item_1'}}]])
    for(const toolName of ['other','web_search','code_execution'])for(const output of outputs)for(const inline of [false,true])for(const local of [false,true])for(const text of [true,false]){
      const metadata=options&&{providerOptions:options},reply={type:'tool-result',toolCallId:'a',toolName,output,...metadata};
      rows.push({provider,id,...extra,messages:[{role:'user',content:'Hi'},{role:'assistant',content:[
        {type:'tool-call',toolCallId:'a',toolName,input:{type:'bash_code_execution',language:'PYTHON',code:'1',query:'x'},providerExecuted:true,...metadata},
        ...(inline?[reply]:[]),...(local?[{type:'tool-call',toolCallId:'b',toolName:'local',input:{}}]:[]),...(text?[{type:'text',text:'b'}]:[])]},
        {role:'tool',content:[reply,...(local?[{type:'tool-result',toolCallId:'b',toolName:'local',output:result('text','y')}]:[])]},{role:'user',content:'More'}]});
    }
  await compareRequests(compare,rows);
}
