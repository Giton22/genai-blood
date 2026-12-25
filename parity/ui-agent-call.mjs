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
    for (const timeout of [{firstChunkMs:120},{stepMs:120}]) cases.push({...base,provider,entry:'stream',timeout,replies:[{...open,body,later:[{after:400,body:''}]}]});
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

export async function testUIAgentCall(compareAsync) {
  for (const cases of [callCases(),transformCases(),steeringCases(),stepCases(),fileCases(),httpCases(),timeoutCases(),startCases(),malformedCases()]) await compareAsync('ui-gaps',cases,sdkRun,project);
}
