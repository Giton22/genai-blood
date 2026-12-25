// Gemini replies with generated files, hosted code runs and server tools.
import {capture,project} from './agent-parts.mjs';
import {events,google,run,project as projectUI} from './replay-agent.mjs';
import {compareRequests} from './provider-options.mjs';

const sig='c2ln';
const code=(value='print(1)',fields={})=>({executableCode:{language:'PYTHON',code:value},...fields});
const out=(fields={},extra={})=>({codeExecutionResult:{outcome:'OUTCOME_OK',output:'1\n',...fields},...extra});
const image=(fields={},data={})=>({inlineData:{mimeType:'image/png',data:'iVBORw0K',...data},...fields});
const server=(fields={},extra={})=>({toolCall:{toolType:'GOOGLE_SEARCH_WEB',args:{queries:['blood']},id:'t1',...fields},...extra});
const reply=(fields={},extra={})=>({toolResponse:{toolType:'GOOGLE_SEARCH_WEB',response:{results:[1]},id:'t1',...fields},...extra});
const call=(fields={},extra={})=>({functionCall:{id:'a',name:'lookup',args:{city:'Rome'},...fields},...extra});
const text=(value='ok',fields={})=>({text:value,...fields});
const thought=(value='hm',fields={})=>({text:value,thought:true,...fields});
const mark=(fields={})=>({text:'',thoughtSignature:sig,...fields});

// Both sides make their own IDs for calls without one.
function normalize(trace){
  const ids=new Map(),fresh=/^(gemini-\d+|[A-Za-z0-9]{16})$/;
  const name=value=>{
    if(!ids.has(value))ids.set(value,'generated-'+ids.size);
    return ids.get(value);
  };
  const rewrite=(value,key,parent)=>{
    if(Array.isArray(value))return value.map(item=>rewrite(item,key));
    if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,v])=>[ids.get(k)??k,rewrite(v,k,value)]));
    if(typeof value!=='string'||!fresh.test(value))return value;
    const own=key==='toolCallId'||(key==='id'&&(/^tool-input/.test(parent?.type??'')||parent?.name!==undefined));
    return own||ids.has(value)?name(value):value;
  };
  // Callbacks and stream events are compared apart, so number the IDs by the stream first.
  for(const entry of trace)if(entry[0]==='ui')rewrite(entry);
  // The first element of an input or execution event is the call ID.
  return trace.map(entry=>{
    const [kind,data]=entry;
    const id=Array.isArray(data)?data[0]:data;
    if(/^(input-|execute$)/.test(kind)&&fresh.test(id))name(id);
    return rewrite(entry);
  });
}

function base(extra={}){
  return {provider:'gemini',id:'gemini-2.5-flash',inspectSources:true,inspectContent:true,inspectFiles:true,hosted:{},limit:4,...extra};
}
const body=(parts,reason)=>({status:200,headers:{'content-type':'application/json'},body:JSON.stringify(google(parts,reason)[0])});

async function check(compare,rows){
  const full=[],ui=[];
  for(const {parts,reason='STOP',later=[[text('ok')]],extra={}} of rows){
    const replies={first:{attempts:[body(parts,reason)]},second:{attempts:later.map(next=>body(next))}};
    full.push({...base(extra),buffered:true,include:{responseBody:false},...replies});
    ui.push({...base(extra),buffered:true,noReplay:true,...replies});
    for(const split of [false,true])for(const sendReasoning of [true,false]){
      const stream={first:{attempts:[events(google(parts,reason,undefined,split))]},second:{attempts:later.map(next=>events(google(next,'STOP',undefined,split)))}};
      if(sendReasoning)full.push({...base(extra),retry:split,include:{rawChunks:split},...stream});
      ui.push({...base(extra),noReplay:!split,sendReasoning,...stream});
    }
  }
  await compareAll(compare,full,ui);
}

async function compareAll(compare,full,ui,order=x=>x){
  for(let i=0;i<full.length;i+=30)await compare('agent-parts',full.slice(i,i+30),capture,t=>project(normalize(t)));
  for(let i=0;i<ui.length;i+=30)await compare('replay-agent',ui.slice(i,i+30),run,t=>order(projectUI(normalize(t))));
}

const lists=[
  [image()],[image({thought:true})],[image({thoughtSignature:sig})],[image({thought:true,thoughtSignature:sig})],[image({},{mimeType:'',data:''})],
  [text('a'),image(),text('b')],[thought(),image(),thought('b')],[thought(),image({thought:true}),text('b')],[image(),image({},{mimeType:'audio/wav'})],
  [code(),out(),text('done')],[code()],[out()],[code(),out(),out()],[code(),code('print(2)'),out()],[code('')],[code(''),out()],[out({output:null}),text('x')],
  [code(),out({output:null})],[code(),out({output:undefined,outcome:'OUTCOME_FAILED'})],[code('print(1)',{thoughtSignature:sig}),out({},{thoughtSignature:sig})],
  [text('a'),code(),text('b'),out(),image(),text('c')],[thought(),code('x',{thought:true}),out({},{thought:true}),text('b')],
  [server(),reply(),text('done')],[server()],[reply()],[server({},{thoughtSignature:sig}),reply({},{thoughtSignature:sig})],
  [server({args:null}),reply({response:null})],[server({args:undefined}),reply({response:undefined})],[server({args:['x']}),reply({response:'y'})],
  [server(),server({id:'t2',toolType:'URL_CONTEXT'}),reply({id:'t2',toolType:'URL_CONTEXT'}),reply()],
  [text('a'),server(),text('b'),reply(),text('c')],[thought(),server({},{thought:true}),reply(),thought('b')],
  [text('a'),mark()],[mark()],[mark(),text('a')],[text(''),text('a')],[thought(),mark()],[thought(),mark({thought:true}),text('a')],[mark({thought:true})],
  [image(),mark()],[code(),mark()],[code(),out(),mark()],[server(),mark(),reply()],[text('a',{thoughtSignature:sig}),mark({thoughtSignature:'eA=='})],
  [{text:null}],[{text:null,thoughtSignature:sig}],[{}],[{codeExecutionResult:null,executableCode:null,text:'a'}],[{...code(),...out(),text:'t'}],[{...out(),text:'t'}],
];

/** Generated files, code runs and server tools alone, and before and after a function call. */
export async function testGoogleParts(compare){
  const rows=[];
  for(const parts of lists){
    rows.push({parts},{parts:[...parts,call()]},{parts:[call(),...parts]},{parts:[...parts,call({},{thoughtSignature:sig})],extra:{id:'gemini-3-pro-preview'}},
      {parts:[...parts,call()],extra:{id:'gemini-3-pro-preview'}});
  }
  rows.push({parts:[call({},{thought:true})]},{parts:[call({id:''}),code(),out(),call({id:undefined})]},{parts:[mark(),call(),mark()]});
  for(const reason of ['MAX_TOKENS','SAFETY','OTHER','MALFORMED_FUNCTION_CALL'])for(const parts of [[code()],[code(),out()],[server()],[image()],[code(),call()],[server(),reply(),call()]])
    rows.push({parts,reason});
  await check(compare,rows);
}

/** The code tool declared under Google's name and under another. */
export async function testGoogleHosted(compare){
  const rows=[];
  const tool=id=>({id:'google.'+id,args:{}});
  const sets=[{code_execution:tool('code_execution')},{runner:tool('code_execution')},{runner:tool('code_execution'),code_execution:tool('code_execution')},{search:tool('google_search'),links:tool('url_context')}];
  for(const hosted of sets)for(const id of ['gemini-2.5-flash','gemini-3-pro-preview'])for(const parts of [[code(),out()],[code()],[out()],[code('',{}),out()],[code(),out({output:null}),text('a')],
    [text('a'),code(),out(),code('2'),out({output:'2'}),image()],[server(),reply()]])for(const tail of [[],[call()],[call({},{thoughtSignature:sig})]])
    rows.push({parts:[...parts,...tail],later:[[code('3'),out(),call({id:'b'})],[text('ok')]],extra:{hosted,id}});
  await check(compare,rows);
}

const failure={error:{message:'failure',status:'INVALID_ARGUMENT',code:400}};
const mixed=[[code(),out(),text('a'),call()],[server(),text('a'),reply(),call()],[thought(),image({thought:true}),image(),call()],[text('a'),code(),text('b'),out(),mark()],
  [call(),code(),out(),image()],[code(),code('2'),out(),server(),reply()]];

/** One answer in several replies, joined with the continuation token of each. */
export async function testGoogleContinuations(compare){
  const full=[],ui=[];
  const more=(parts,split)=>{
    const frames=google(parts,'CONTINUATION',undefined,split);
    frames.at(-1).candidates[0].continuationToken='next';
    return frames;
  };
  for(const parts of [...lists.slice(0,45).filter(list=>list.length>1),...mixed])for(let cut=1;cut<parts.length;cut++){
    const head=parts.slice(0,cut),tail=parts.slice(cut);
    const buffered={first:{attempts:[{...body(head),body:JSON.stringify(more(head)[0])}]},second:{attempts:[body(tail),body([text('ok')])]}};
    const stream={first:{attempts:[events(more(head))]},second:{attempts:[events(google(tail)),events(google([text('ok')]))]}};
    full.push({...base(),buffered:true,include:{responseBody:false},...buffered},{...base(),include:{rawChunks:false},...stream});
    ui.push({...base(),buffered:true,noReplay:true,...buffered},{...base(),noReplay:true,...stream});
  }
  // The SDK reads ahead, so its next request can precede callbacks of the reply before it.
  await compareAll(compare,full,ui,({requests,stream})=>({posts:requests.filter(([kind])=>kind==='post'),
    callbacks:requests.filter(([kind])=>kind!=='post'),stream}));
}

/** Streams that stop or fail after each part, with and without a retry. */
export async function testGoogleCuts(compare){
  const full=[],ui=[];
  for(const parts of mixed)for(let cut=1;cut<=parts.length;cut++)for(const error of [true,false])for(const retry of [true,false]){
    const frames=google(parts.slice(0,cut),undefined,undefined,true);
    delete frames.at(-1).candidates[0].finishReason;
    const first=events(error?[...frames,failure]:frames),ok=events(google([text('ok')]));
    const stream={first:{attempts:[first]},second:{attempts:[events(google(parts)),ok]}};
    full.push({...base(),retry,include:{rawChunks:false},...stream});
    ui.push({...base(),noReplay:!retry,...stream});
  }
  await compareAll(compare,full,ui);
}

/** Older models answer with a JSON function call when tools are declared. */
export async function testGoogleAnswers(compare){
  const full=[],ui=[];
  const output={kind:'object',schema:{type:'object',properties:{city:{type:'string'}},required:['city'],additionalProperties:false}};
  const answer=(extra={})=>({functionCall:{id:'j',name:'json',args:{city:'Rome'}},...extra});
  const plain=text('{"city":"Rome"}');
  for(const id of ['gemini-2.5-flash','gemini-3-pro-preview'])for(const last of [answer(),answer({thoughtSignature:sig}),plain])for(const parts of [[],[code(),out()],[image()],[thought(),image({thought:true})],
    [server(),reply()],[text('x'),code(),out()],[code(),text('x'),out(),thought()]])for(const after of [[],[image()],[code(),out()],[thought()]]){
    const all=[...parts,last,...after];
    const ok=[id.startsWith('gemini-2')?answer():plain];
    for(const [first,...later] of [[all],[[...parts,call()],all]]){
      const buffered={first:{attempts:[body(first)]},second:{attempts:[...later,ok].map(next=>body(next))}};
      const stream={first:{attempts:[events(google(first))]},second:{attempts:[...later,ok].map(next=>events(google(next)))}};
      full.push({...base({id,output}),buffered:true,include:{responseBody:false},...buffered},{...base({id,output}),include:{rawChunks:false},...stream});
      ui.push({...base({id,output}),noReplay:true,...stream});
    }
  }
  await compareAll(compare,full,ui);
}

/** Files in assistant messages. Only Gemini accepts them. */
export async function testAssistantFiles(compare){
  const rows=[],ref={openai:'file-1',anthropic:'abc',google:'https://generativelanguage.googleapis.com/v1beta/files/xyz'};
  const text=(value='Hello',extra={})=>({type:'text',text:value,...extra});
  const lookup={type:'tool-call',toolCallId:'a',toolName:'lookup',input:{city:'Rome'}};
  const datas=['AAEC','data:image/gif;base64,AAEC','https://example.com/a.png',new URL('https://example.com/a.png'),ref,{other:'x'},
    {type:'data',data:'AAEC'},{type:'data',data:''},{type:'data',data:'data:image/png;base64,AAEC'},'','data:x','data:,a','data:;base64,AAEC,b','gs://bucket/a','a:b','http://','HTTPS://Example.com/ü',
    {type:'url',url:new URL('data:x')},{type:'url',url:new URL('data:image/gif,AAEC')},{type:'url',url:new URL('https://example.com/a')},{type:'reference',reference:ref},{type:'reference',reference:{other:'x'}},{type:'text',text:'Hé'},'not base64!'];
  const options=[undefined,{google:{thoughtSignature:'s'}},{google:{thought:true}},{google:{thought:true,thoughtSignature:5}},{google:{thought:'yes',thoughtSignature:null}},
    {google:{mediaResolution:{level:'LOW'}},vertex:{thoughtSignature:'v'}}];
  const providers=['chat','compatible','responses','anthropic','gemini'];
  for(const provider of providers)for(const type of ['file','reasoning-file']){
    const add=(content,last=false)=>rows.push({provider,tools:true,messages:[{role:'user',content:'Hi'},{role:'assistant',content},
      ...(content.includes(lookup)?[{role:'tool',content:[{type:'tool-result',toolCallId:'a',toolName:'lookup',output:{type:'text',value:'ok'}}]}]:[]),
      ...(last?[]:[{role:'user',content:'Again'}])]});
    const part=(data='AAEC',mediaType='image/png',providerOptions)=>({type,data,mediaType,...(providerOptions&&{providerOptions})});
    for(const data of datas)for(const media of ['image/png','image','text/plain','image/*'])add([part(data,media)]);
    for(const value of options)for(const data of ['AAEC',ref,{type:'text',text:'x'}])add([text(),part(data,'image/png',value),text('More')]);
    for(const content of [[part(),lookup],[lookup,part()],[text('a '),part()],[part(),text('a ')],[part(),part(),text()],[text(''),part()],[part(),text('')],
      [{type:'reasoning',text:'plan'},part(),text()]])for(const last of [false,true])add(content,last);
  }
  await compareRequests(compare,rows);
}
