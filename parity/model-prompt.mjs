import {DirectChatTransport,ToolLoopAgent,generateText,streamText,tool,jsonSchema} from 'ai';
import {resumeSettings} from './agent-resume.mjs';
import {localApprovalCases,concurrentApprovals} from './prompt-approval.mjs';
import {outputModel} from './output-wire.mjs';
import {promptCases} from './objects.mjs';
import {claude,google,responses} from './replay-agent.mjs';
import {betaHeader} from './provider-http.mjs';

function reply(key,id,stream){
  const text='ok';
  if(stream){
    const rows=key==='anthropic'?claude([text]):key==='google'?google([{text}]):
      key==='responses'?responses([text]):[{choices:[{index:0,delta:{content:text},finish_reason:'stop'}]}];
    return {body:rows.map(row=>'data: '+JSON.stringify(row)+'\n\n').join(''),
      headers:{'content-type':'text/event-stream'}};
  }
  const body=key==='anthropic'?{id:'m',model:id,type:'message',role:'assistant',
    content:[{type:'text',text}],stop_reason:'end_turn',usage:{input_tokens:2,output_tokens:3}}:
    key==='google'?{candidates:[{index:0,finishReason:'STOP',content:{role:'model',parts:[{text}]}}]}:
    key==='responses'?{id:'r',model:id,status:'completed',created_at:123,
      output:[{id:'m',type:'message',role:'assistant',content:[{type:'output_text',text,annotations:[]}]}]}:
    {choices:[{index:0,message:{role:'assistant',content:text},finish_reason:'stop'}]};
  return {body:JSON.stringify(body),headers:{'content-type':'application/json'}};
}

async function capture(input){
  const {source,mode,attempts,trusted}=input;
  const trace=['prompt'];
  const model=outputModel(input,async(url,init)=>{
    trace.push(['post',{url:String(url),body:JSON.parse(init.body),...betaHeader(input,init)}]);
    return new Response(attempts[0].body,attempts[0]);
  });
  const config={model,include:{requestMessages:true},maxRetries:0,allowSystemInMessages:trusted,onError:()=>{}};
  if(input.unstored)config.providerOptions={openai:{store:false}};
  const tools=input.registered?{weather:tool({inputSchema:jsonSchema(input.schema)})}:undefined;
  if(input.local){
    Object.assign(config,resumeSettings(input),{toolCallConcurrency:input.releaseAfter?2:1});
    if(input.signed)config.experimental_toolApprovalSecret='fixture';
  }
  const agent=new ToolLoopAgent({...config,tools:config.tools??tools,instructions:source.instructions??source.system});
  const args=source.messages?{messages:source.messages}:{prompt:source.prompt};
  try{
    if(mode==='direct'){
      const client=new DirectChatTransport({agent,generateMessageId:()=> 'a'});
      for await(const part of await client.sendMessages({messages:source}))trace.push(['ui',part]);
      trace.push(['done',null]);
    }else{
      const result=mode==='generate'?await generateText({...config,...source}):
        mode==='stream'?streamText({...config,...source}):
        mode==='agent'?await agent.generate(args):await agent.stream(args);
      if(result.fullStream){
        for await(const part of result.fullStream){
          if(part.type==='error')throw part.error;
          if(part.type==='tool-output-denied')trace.push(['denied',part]);
          if(input.local&&['tool-result','tool-error'].includes(part.type))trace.push(['tool',part]);
        }
      }
      trace.push(['request',(await result.request).messages]);
      trace.push(['result',await result.text]);
    }
  }catch(error){trace.push(['failed',{...error,message:error.message}])}
  return trace;
}

function providerCases(key){
  const text=text=>({type:'text',text});
  const user={role:'user',content:'hi'};
  const remote=(toolName='weather',providerOptions,output={type:'json',value:{ok:true}},input={city:'Rome'})=>[
    {type:'tool-call',toolCallId:'r',toolName,input,providerOptions,providerExecuted:true},
    {type:'tool-result',toolCallId:'r',toolName,output,providerOptions},
  ];
  const source=(content,...tail)=>({messages:[user,{role:'assistant',content},...tail,{role:'user',content:'again'}]});
  const g={google:{serverToolCallId:'s',serverToolType:'GOOGLE_SEARCH',thoughtSignature:'sig'}};
  const m={anthropic:{type:'mcp-tool-use',serverName:'data'}};
  const o={openai:{itemId:'id1'}};
  const json=value=>({type:'json',value});
  const error=value=>({type:'error-json',value});
  const [call,result]=remote();
  const local={...call,toolCallId:'b',providerExecuted:false};
  const answer={role:'tool',content:[{...result,toolCallId:'b'}]};
  const rows=[
    source([call]),source(remote()),source([text('before'),...remote(),text('after')]),
    source(remote('lookup',o)),source(remote('lookup',g)),source(remote('lookup',m)),
    source(remote('lookup',m,error({code:500}))),source(remote('lookup',m,json('ok'))),
    source(remote('web_search',undefined,json([]))),source(remote('web_search',undefined,error({errorCode:'unavailable'}))),
    source([text('before'),local,...remote('lookup',{...o,...m,...g}),text('after')],answer),
    source([local,...remote('lookup',m),text('done')]),
    source([call,{...result,output:{type:'execution-denied',reason:'denied'}}]),
    source([{...call,providerOptions:o},text('a'),{...result,providerOptions:{openai:{itemId:'id2'}}}]),
  ];
  if(key==='compatible'){
    const thought=text=>({type:'reasoning',text});
    rows.push(source([thought('one')]),source([thought(''),text('answer')]),
      source([thought('one'),text('a'),thought('two'),text('b')]),
      source([thought('one'),local,thought('two')],answer));
  }
  if(key==='anthropic'){
    rows.push(
      source(remote('web_search',undefined,json([{type:'web_search_result',url:'https://example.com',title:null,
        pageAge:null,encryptedContent:'opaque'}]),{query:'docs'})),
      source(remote('web_fetch',undefined,error({errorCode:'unavailable'}))),
      source(remote('web_fetch',undefined,json({type:'web_fetch_result',url:'https://example.com',retrievedAt:null,
        content:{type:'document',title:'docs',source:{type:'text',mediaType:'text/plain',data:'Hello'}}}))),
      source(remote('tool_search_tool_regex',undefined,json([{type:'tool_reference',toolName:'weather'}]))),
      source(remote('tool_search_tool_bm25',undefined,error({errorCode:'unavailable'}))),
      source(remote('code_execution',undefined,json({type:'code_execution_result',stdout:'2',stderr:'',return_code:0}),{code:'1+1'})),
      source(remote('code_execution',undefined,error({errorCode:'unavailable'}),{type:'bash_code_execution',command:'echo hi'})),
      source(remote('code_execution',undefined,error({type:'code_execution_tool_result_error',errorCode:'unavailable'}),{type:'programmatic-tool-call',code:'1+1'})),
      source(remote('advisor',undefined,json({type:'advisor_result',text:'Hi',stopReason:'end_turn'}))),
    );
  }
  if(key==='google'){
    for(const input of [{language:'PYTHON',code:'1+1'},JSON.stringify({language:'PYTHON',code:'1+1'})]){
      rows.push(source(remote('code_execution',undefined,json({outcome:'OUTCOME_OK',output:'2'}),input)));
    }
    rows.push(source(remote('lookup',g,error({message:'failed'}))));
  }
  return rows;
}

// Custom parts and compacted text reach only the provider that made them.
function customCases(){
  const text=(text,anthropic)=>({type:'text',text,...(anthropic&&{providerOptions:{anthropic}})});
  const custom=(kind,providerOptions)=>({type:'custom',kind,providerOptions});
  const models={from:{model:'a',extra:1},to:{model:'b'}};
  const fallback=custom('anthropic.fallback',{anthropic:{type:'fallback',...models}});
  const signed=text('Summary',{type:'compaction',signature:'sig'});
  const call={type:'tool-call',toolCallId:'b',toolName:'weather',input:{city:'Rome'}};
  const answer={role:'tool',content:[{type:'tool-result',toolCallId:'b',toolName:'weather',output:{type:'json',value:{c:1}}}]};
  const source=(content,...tail)=>({messages:[{role:'user',content:'hi'},{role:'assistant',content},
    ...tail,{role:'user',content:'again'}]});
  return [
    source([fallback,text('after')]),source([text('before'),fallback]),source([text('before'),fallback,call],answer),
    source([fallback]),source([text('a'),custom('anthropic.fallback',{anthropic:models}),text('b')]),
    source([text('a'),custom('anthropic.fallback')]),source([text('a'),custom('anthropic.container_upload',{anthropic:{fileId:'f'}})]),
    source([text('a'),custom('other.kind',{other:{x:1}}),text('b')]),
    source([text('a'),custom('openai.compaction',{openai:{type:'compaction',itemId:'c1',encryptedContent:'enc'}})]),
    source([custom('openai.compaction',{openai:{type:'compaction',itemId:'c1'}}),text('b')]),
    source([signed]),source([signed,text('after')]),source([signed,call],answer),
    source([text(' Summary ',{type:'compaction'}),fallback,text('b')]),
    source([text('Summary',{type:'compaction',signature:null})]),
    source([text('',{type:'compaction',signature:'sig'}),text('b')]),
    ...startCases(custom,text,source),
  ];
}

// A saved Claude reply names the start of its message. That part alone gives no assistant message.
function startCases(custom,text,source){
  const start=custom('anthropic.message_start',{anthropic:{id:'m',model:'c',usage:{input_tokens:3,output_tokens:1}}});
  const cached=custom('anthropic.message_start',{anthropic:{id:'m',cacheControl:{type:'ephemeral'}}});
  const think=(text,anthropic)=>({type:'reasoning',text,...(anthropic&&{providerOptions:{anthropic}})});
  const other=custom('other.kind',{other:{x:1}});
  const contents=[[start],[cached],[start,start],[start,text('')],[start,text(' ')],[text(''),start],[start,think('Because.')],[think('Because.'),start],[start,think('')],
    [start,think('Because.',{signature:'sig'})],[start,think('',{redactedData:'zz'})],[start,text('ok')],[start,other],[other],[start,text(''),think('Because.'),other],[start,text('',{cacheControl:{type:'ephemeral'}})],
    [think('Because.')],[text('')],[]];
  const user=content=>({role:'user',content}),reply=content=>({role:'assistant',content});
  return contents.flatMap(content=>[source(content),{messages:[user('hi'),reply(content)]},{messages:[user('hi'),reply(content),reply([text('more')]),user('again')]},
    {messages:[user('hi'),reply([text('more')]),reply(content),user('again')]},{messages:[reply(content),user('hi')]}]);
}

function approvalCases(){
  const user={role:'user',content:'hi'};
  const call={type:'tool-call',toolName:'weather',toolCallId:'r',input:{city:'Rome'},providerExecuted:true};
  const request={type:'tool-approval-request',toolCallId:'r',approvalId:'approval_1'};
  const accept={type:'tool-approval-response',approvalId:'approval_1',approved:true,providerExecuted:true};
  const deny={...accept,approved:false,reason:'denied'};
  const assistant=content=>({role:'assistant',content});
  const tool=content=>({role:'tool',content});
  const input=(parts,answers)=>({messages:[user,assistant(parts),tool(answers)]});
  const result={type:'tool-result',toolCallId:'r',toolName:'weather',output:{type:'execution-denied',reason:'previous'}};
  const rows=[
    {messages:[user,tool([accept])]},input([call],[deny]),input([request],[accept]),
    input([call,request],[{...deny,approvalId:'constructor'}]),
    input([call,request],[accept,deny]),input([call,request],[deny,accept]),
    input([call,request],[deny,result]),input([call,request],[result,deny]),
    input([call,request],[{...deny,reason:undefined}]),
    input([call,request],[{...deny,reason:''}]),
    input([call,request],[{...deny,providerExecuted:false}]),
    input([call,request],[{...accept,providerExecuted:false}]),
    input([call,request],[accept]),input([call,request],[deny]),
    input([{...call,providerExecuted:false},request],[{...deny,providerExecuted:false}]),
    input([{...call,providerExecuted:false},request],[{...accept,providerExecuted:false}]),
    input([{...call,providerExecuted:false},request],[{...deny,providerExecuted:false},result]),
    input([call,request,{...call,toolCallId:'s'},{...request,toolCallId:'s',approvalId:'approval_2'}],
      [{...deny,approvalId:'approval_2'},deny]),
    input([call,request,{...call,toolCallId:'local',providerExecuted:false},
      {...request,toolCallId:'local',approvalId:'local_req'}],[deny,{...deny,approvalId:'local_req',providerExecuted:false}]),
    input([call,request,{...request,approvalId:'other'}],[accept,{...deny,approvalId:'other'}]),
    input([{...call,providerExecuted:false},request],[{...deny,providerExecuted:false},
      {...result,output:{type:'json',value:{c:23}}}]),
  ];
  return rows;
}

function uiCases(){
  const text=text=>({type:'text',text});
  const user=(...parts)=>({id:'u',role:'user',parts});
  const answer=(...parts)=>({id:'previous',role:'assistant',parts});
  const first=user(text('First'));
  const next={...user(text('Next')),id:'next'};
  const tool={type:'tool-weather',state:'output-available',toolCallId:'a',input:{city:'Rome'},output:{c:23}};
  return [
    [first,answer(text('continue'))],[first,answer(tool)],
    [first],[user(text('a'),text('b'))],
    [user(text('image'),{type:'file',url:'data:image/png;base64,AAEC',mediaType:'image/png'})],
    [first,answer(text('a'),text('b')),next],
    [first,answer(text('a'),{type:'step-start'},text('b')),next],
    [first,answer({type:'source-url',sourceId:'src',url:'https://example.com'},text('a')),next],
    [first,answer(tool),next],
    [first,answer({...tool,providerExecuted:true}),next],
    ...[true,false].map(approved=>[first,answer({...tool,output:undefined,state:'approval-responded',providerExecuted:true,
      approval:{id:'approval_1',approved,reason:'decision'}})]),
    [first,answer({...tool,providerExecuted:true,callProviderMetadata:{anthropic:{type:'mcp-tool-use',serverName:'data'},
      google:{serverToolCallId:'x',serverToolType:'GOOGLE_SEARCH'},openai:{itemId:'id1'}}}),next],
    [first,answer({...tool,providerExecuted:true,state:'output-error',output:undefined,errorText:'oops'}),next],
    [first,answer(text('Checking'),tool,{type:'step-start'},text('fine')),next],
    [first,answer({...tool,type:'dynamic-tool',toolName:'weather'}),next],
    [first,answer({...tool,output:undefined,state:'output-error',errorText:'unavailable'}),next],
  ];
}

// The in-process sink and the injected fetch are observed independently.
function project(trace){
  return {requests:trace.filter(([k])=>k==='post'),events:trace.slice(1).filter(([k])=>k!=='post')};
}

export async function testModelPrompts(compare){
  for(const [key,id] of [['chat','gpt-4.1-mini'],['compatible','demo'],['responses','gpt-4.1-mini'],
    ['anthropic','claude-sonnet-4-5'],['google','gemini-2.5-flash']]){
    const cases=[];
    for(const mode of ['generate','stream','agent','agent-stream','direct']){
      const base={key,id,mode,attempts:[reply(key,id,!['generate','agent'].includes(mode))]};
      if(mode==='direct'){
        const schema={type:'object',properties:{city:{type:'string'}},required:['city'],additionalProperties:false};
        for(const registered of [false,true])cases.push(...uiCases().map(source=>({...base,source,registered,schema})));
        for(const state of ['input-available','input-streaming']){
          const part={type:'tool-removed',toolCallId:'x',input:{city:'Rome'},state};
          cases.push({...base,source:[{id:'prev',role:'assistant',parts:[part]}]});
        }
      }
      else {
        cases.push(...promptCases(base));
        cases.push(...providerCases(key).map(source=>({...base,source})));
        cases.push(...customCases().map(source=>({...base,source,betas:true})));
        if(key==='responses')cases.push(...customCases().map(source=>({...base,source,unstored:true})));
        cases.push(...approvalCases().map(source=>({...base,source})));
        if(key==='responses')cases.push(...approvalCases().map(source=>({...base,source,unstored:true})));
      }
    }
    await compare('model-prompt',cases,capture,project);
    const local=[];
    for(const mode of ['agent','agent-stream','generate','stream','direct']){
      const base={key,id,mode,local:true,attempts:[reply(key,id,!['generate','agent'].includes(mode))]};
      for(const row of await localApprovalCases(mode))local.push({...base,...row},{...base,...row,held:true});
      for(const row of concurrentApprovals(mode))local.push({...base,...row});
    }
    await compare('model-prompt',local,capture,project);
  }
}
