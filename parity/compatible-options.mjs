import {compareRequests} from './provider-options.mjs';
import {project,run} from './replay-agent.mjs';

const city={kind:'object',schema:{type:'object',properties:{city:{type:'string'}},required:['city'],additionalProperties:false}};

/** Compatible models merge several option keys and send unknown options as body fields. */
export async function testCompatibleOptions(compare){
  const rows=[];
  const add=(providerOptions,extra={})=>rows.push({provider:'compatible',providerOptions,...extra});
  const values={
    user:['u','',1,null],reasoningEffort:['low','none','anything','',null,1],textVerbosity:['low','x','',1,null],strictJsonSchema:[true,false,1,null],
    custom:[1,'x',null,{a:[1]},[],false],temperature:[.9,'x',null],model:['other',null],messages:[[]],tools:[[],null],tool_choice:['none'],stream:[false,true,null],
    stream_options:[{include_usage:false}],reasoning_effort:['raw',null],verbosity:['raw',null],response_format:[{type:'text'}],max_tokens:[7],
    stop:[['y']],seed:[9],top_p:[.1],frequency_penalty:[1],presence_penalty:[1],n:[2],metadata:[{a:'b'}],store:[true],
  };
  const all={settings:{temperature:.5,topP:.5,topK:3,seed:1,frequencyPenalty:.1,presencePenalty:.1,stopSequences:['x'],maxOutputTokens:50},
    tools:true,instructions:'Be brief',output:city};
  for(const key of ['test','openaiCompatible','openai-compatible','openai'])for(const [name,list] of Object.entries(values))for(const value of list){
    add({[key]:{[name]:value}});
    add({[key]:{[name]:value}},all);
    add({[key]:{[name]:value}},{...all,settings:{...all.settings,reasoning:'high'},compatible:{supportsStructuredOutputs:true,includeUsage:true}});
  }
  for(const key of ['test','openaiCompatible','openai-compatible'])for(const value of [null,1,'x',[],{},true])add({[key]:value},all);
  // Later keys win. Only the provider's own keys reach the body unchanged.
  for(const name of ['my-provider','my_provider','myProvider','my-provider.eu',' spaced ','a-1b','a--b','openaiCompatible','openai-compatible','x-Y']){
    const raw=name.split('.')[0].trim(),camel=raw.replace(/[_-]([a-z])/g,match=>match[1].toUpperCase());
    for(const present of [[raw],[camel],[raw,camel],[camel,raw],['openaiCompatible',raw,camel],['openai-compatible','openaiCompatible',raw,camel],[name]]){
      const options={};
      for(const key of present)options[key]={user:key,reasoningEffort:key,custom:key,['only_'+key]:1,...(key===camel&&{first:1,custom:0,7:key,temperature:.2})};
      add(options,{compatible:{name}});
      add(options,{...all,compatible:{name,supportsStructuredOutputs:true}});
    }
    add({[raw]:{user:1},[camel]:{user:'u'}},{compatible:{name}});
    add({[raw]:null,[camel]:{user:'u'}},{compatible:{name}});
    add({[raw]:{user:'u',a:1},[camel]:null},{compatible:{name}});
  }
  for(const reasoning of ['provider-default','none','minimal','low','medium','high','xhigh'])for(const options of [undefined,{test:{reasoningEffort:null}},
    {test:{reasoningEffort:'x'}},{test:{reasoning_effort:'raw'}}])add(options,{settings:{reasoning}});
  for(const supportsStructuredOutputs of [undefined,true,false])for(const strictJsonSchema of [undefined,true,false])
    for(const output of [city,{kind:'json'},{kind:'array',schema:{type:'string'}},{kind:'choice',options:['a','b']}])for(const tools of [false,true])
      add({test:{strictJsonSchema}},{output,tools,compatible:{supportsStructuredOutputs}});
  for(const toolChoice of [undefined,'none','required',{type:'tool',toolName:'lookup'}])for(const strict of [undefined,true,false])for(const includeUsage of [undefined,true,false])
    add(undefined,{tools:true,toolChoice,strict,compatible:{includeUsage}});
  for(const temperature of [-1,0,3])for(const topP of [0,2])for(const penalty of [-3,3])
    add(undefined,{settings:{temperature,topP,frequencyPenalty:penalty,presencePenalty:penalty,topK:0}});
  await compareRequests(compare,rows);
}

/** Signatures and token predictions are keyed by the provider name the caller used. */
export async function testCompatibleMetadata(compare){
  const cases=[];
  const usage={prompt_tokens:3,completion_tokens:1,total_tokens:4,completion_tokens_details:{accepted_prediction_tokens:2,rejected_prediction_tokens:1}};
  const call={index:0,id:'a',type:'function',function:{name:'lookup',arguments:'{"city":"Rome"}'},extra_content:{google:{thought_signature:'sig'}}};
  const sse=(...frames)=>({status:200,headers:{'content-type':'text/event-stream'},body:frames.map(frame=>'data: '+JSON.stringify(frame)+'\n\n').join('')});
  const json=(message,finish_reason)=>({status:200,headers:{'content-type':'application/json'},
    body:JSON.stringify({id:'r',created:1700000000,model:'test',choices:[{index:0,message:{role:'assistant',...message},finish_reason}],usage})});
  const chunk=(delta,finish_reason=null,extra={})=>({choices:[{index:0,delta,finish_reason}],...extra});
  for(const name of ['test','my-provider','my_provider','myProvider','my-provider.eu'])for(const key of [undefined,'my-provider','myProvider','openaiCompatible'])
    for(const buffered of [false,true])cases.push({provider:'compatible',id:'test',compatible:{name},buffered,
      providerOptions:key?{[key]:{user:'u'}}:undefined,
      first:{attempts:[buffered?json({content:null,tool_calls:[call]},'tool_calls'):sse(chunk({tool_calls:[call]}),chunk({},'tool_calls',{usage}))]},
      second:{attempts:[buffered?json({content:'ok'},'stop'):sse(chunk({content:'ok'}),chunk({},'stop',{usage}))]}});
  await compare('replay-agent',cases,run,project);
}
