// Random chat sessions in which replies overlap: requests during a live reply,
// resumes that replace each other, callbacks that fail, drafts and other roles.
// Row by row: requests, resume questions, callbacks, finish events and the state.
import * as ai from 'ai';

const random = seed => () => {
  seed = (seed+0x6D2B79F5)|0;
  let t = Math.imul(seed^(seed>>>15),1|seed);
  t = (t+Math.imul(t^(t>>>7),61|t))^t;
  return ((t^(t>>>14))>>>0)/4294967296;
};
const settle = async () => { for (let i=0;i<4;i++) await new Promise(resolve=>setImmediate(resolve)); };
const raise = ({name,message}) => name === 'TypeError' ? new TypeError(message) : Object.assign(new Error(message),{name});
// Callbacks that fail for some inputs, on both sides.
const failures = {boom:{name:'Error',message:'callback failed'},net:{name:'TypeError',message:'Fetch failed'},gone:{name:'AbortError',message:'gone'}};

async function sdkOverlap(input) {
  let row, serial = 0;
  const replies = [], asks = [], blank = () => ({requests:[],asks:[],calls:[],errors:[],events:[],rejected:false});
  const open = () => { const reply = {live:true}; reply.stream = new ReadableStream({start(c){ reply.controller = c; },cancel(){ reply.live = false; }}); replies.push(reply); return reply.stream; };
  const state = {status:'ready',error:undefined,messages:structuredClone(input.messages),snapshot:x=>structuredClone(x),
    pushMessage(m){ this.messages = [...this.messages,m]; },popMessage(){ this.messages = this.messages.slice(0,-1); },replaceMessage(i,m){ this.messages = [...this.messages.slice(0,i),m,...this.messages.slice(i+1)]; }};
  const call = (kind,value,key) => { row.calls.push([kind,structuredClone(value)]); if (failures[key]) throw raise(failures[key]); };
  const chat = new ai.AbstractChat({id:'chat',state,experimental_queue:input.queue,generateId:()=>'g'+serial++,
    sendAutomaticallyWhen:input.auto === 'tool' ? ai.lastAssistantMessageIsCompleteWithToolCalls : input.auto === 'approval' ? ai.lastAssistantMessageIsCompleteWithApprovalResponses : undefined,
    onError:({name,message})=>{ row.errors.push([name,message]); },
    onFinish:event=>{ row.events.push(structuredClone(event)); },
    ...(input.callbacks ? {onToolCall:({toolCall})=>call('tool',toolCall,toolCall.input.q),onData:part=>call('data',part,part.data)} : {}),
    transport:{resumeStreamIsReplay:input.replay,
      reconnectToStream:({metadata,abortSignal})=>new Promise((resolve,reject)=>{
        const ask = {resolve,reject,live:true}; asks.push(ask); row.asks.push(metadata ?? null);
        // A transport can also ignore the signal and answer late.
        if (!input.stubborn) abortSignal.addEventListener('abort',()=>{ ask.live = false; reject(abortSignal.reason); });
      }),
      sendMessages:async({messages,trigger,messageId,metadata})=>{ row.requests.push(structuredClone({messages,trigger,messageId,metadata:metadata ?? null})); return open(); }}});
  const running = [], start = operation => running.push(operation.catch(error=>{ if (error.name !== 'AI_InvalidArgumentError') throw error; row.rejected = true; }));
  const rows = [];
  const steps = async action => {
    const {kind,id} = action, options = {metadata:action.metadata}, reply = replies[replies.length-1-(action.reply ?? 0)], ask = asks[asks.length-1-(action.ask ?? 0)];
    const message = () => structuredClone({...(action.draft ?? action.message),...(kind === 'edit' ? {messageId:id} : {})});
    if (kind === 'send' || kind === 'edit') start(chat.sendMessage(message(),options));
    else if (kind === 'continue') start(chat.sendMessage(undefined,options));
    else if (kind === 'regenerate') start(chat.regenerate({messageId:id,...options}));
    else if (kind === 'now') start(chat.experimental_sendQueuedMessageNow(id));
    else if (kind === 'stop') start(chat.stop());
    else if (kind === 'dispose') start(chat.dispose());
    else if (kind === 'clear') chat.clearError();
    else if (kind === 'answer') start(chat.addToolApprovalResponse({id,approved:action.approved,options}));
    else if (kind === 'output') start(chat.addToolOutput({tool:'run',toolCallId:id,output:action.output,options}));
    else if (kind === 'resume') start(chat.resumeStream(options));
    else if (kind === 'again') start(chat['~resumeStreamIfDisconnected']());
    else if (['found','missing','unanswered'].includes(kind)) {
      if (!ask?.live) return;
      ask.live = false;
      if (kind === 'found') ask.resolve(open()); else if (kind === 'missing') ask.resolve(null); else ask.reject(raise(action.error));
    } else if (!reply?.live) return;
    else if (kind === 'chunks') for (const chunk of action.chunks) { if (reply.live) reply.controller.enqueue(structuredClone(chunk)); await settle(); }
    else if (kind === 'close') { reply.live = false; reply.controller.close(); }
    else if (kind === 'error') { reply.live = false; reply.controller.error(raise(action.error)); }
    else throw Error('unknown action '+kind);
  };
  for (const action of input.actions) {
    row = blank();
    await steps(action);
    await settle();
    rows.push(structuredClone({...row,status:state.status,failed:state.error !== undefined,messages:state.messages,queued:chat.experimental_queuedMessages}));
  }
  return JSON.parse(JSON.stringify(rows));
}

// Sessions for branches that random sessions seldom reach.
const user = id => ({id,role:'user',parts:[{type:'text',text:'say '+id}]});
const asking = state => ({id:'r1',role:'assistant',parts:[{type:'tool-run',toolCallId:'c',input:{q:'c'},...state}]});
const requested = {state:'approval-requested',approval:{id:'p'}}, responded = {state:'approval-responded',approval:{id:'p',approved:true}};
const say = (id,delta) => [{type:'start',...(id ? {messageId:id} : {})},{type:'text-start',id:'t'},{type:'text-delta',id:'t',delta}];
const lost = {name:'TypeError',message:'network error'}, gone = {name:'AbortError',message:'gone'}, broken = {name:'Error',message:'fixture'};
function rareCases() {
  const cases = [], add = (messages,actions,more={}) => { for (const replay of [true,false]) cases.push({what:'audit-overlap',queue:false,callbacks:false,auto:null,replay,messages,actions,...more}); };
  // The history loses the earlier message that a reply continues.
  for (const id of ['n1','r1',undefined]) add([user('u0'),asking(responded),user('u1')],[{kind:'continue'},{kind:'regenerate',id:'u0'},{kind:'chunks',reply:1,chunks:say(id,'late')},{kind:'chunks',reply:0,chunks:say('r2','new')},{kind:'close',reply:1},{kind:'close'}]);
  // A sent approval returns after an error, also when its message is gone or replaced.
  for (const error of [broken,lost,gone]) for (const fill of [[],[{kind:'chunks',reply:0,chunks:say('r2','new')}],[{kind:'close'}]])
    add([user('u0'),asking(requested),user('u1')],[{kind:'answer',id:'p',approved:true},{kind:'continue'},{kind:'regenerate',id:'u0'},...fill,{kind:'error',reply:1,error},{kind:'continue'},{kind:'chunks',chunks:say(undefined,'again')},{kind:'close'}]);
  // Every end of a resumed reply that had lost its connection, and what a later resume then keeps.
  for (const end of [{kind:'close'},{kind:'error',error:gone},{kind:'error',error:broken},{kind:'error',error:lost},{kind:'stop'},{kind:'chunks',chunks:[{type:'text-delta',id:'missing',delta:'x'}]}])
    add([user('u0')],[{kind:'send',message:user('u1')},{kind:'chunks',chunks:say('r1','one')},{kind:'error',error:lost},{kind:'resume'},{kind:'found'},{kind:'chunks',chunks:[{type:'text-start',id:'v'},{type:'text-delta',id:'v',delta:'two'}]},end,
      {kind:'again'},{kind:'resume'},{kind:'found'},{kind:'chunks',chunks:[{type:'text-start',id:'w'},{type:'text-delta',id:'w',delta:'three'}]},{kind:'close'}]);
  // A stopped question whose transport ignores the abort: the status waits for its answer.
  const error = broken, talk = [{kind:'send',message:user('u1')},{kind:'chunks',chunks:say('r1','one')},{kind:'error',error:lost}];
  for (const answer of [{kind:'found'},{kind:'missing'},{kind:'unanswered',error},{kind:'unanswered',error:gone}]) for (const start of [[],talk]) for (const end of ['stop','dispose'])
    for (const between of [[],[{kind:'send',message:user('u2')}],[{kind:'resume'}],[{kind:end}],[{kind:'clear'},{kind:'again'}]]) for (const queue of [true,false])
      add([user('u0')],[...start,{kind:'resume'},{kind:end},...between,answer,{...answer,ask:1},{kind:'send',message:user('u3')},{kind:'chunks',chunks:say('r3','new')},{kind:'close'}],{queue,stubborn:true});
  // A request that stops an open question is sent when that question has its answer.
  const live = [{kind:'send',message:user('u1')},{kind:'chunks',chunks:say('r1','one')},{kind:'resume'},{kind:'send',message:user('u2'),metadata:{tag:'q'}},{kind:'send',message:user('u4')}];
  const edit = {kind:'edit',id:'u1',message:user('u1'),metadata:{tag:'e'}}, renew = {kind:'regenerate',metadata:{tag:'g'}}, now = {kind:'now',id:'u4'};
  for (const answer of [{kind:'found'},{kind:'missing'},{kind:'unanswered',error},{kind:'unanswered',error:gone}]) for (const change of [edit,{...edit,id:'gone'},renew,{...renew,id:'gone'},now])
    for (const between of [[],[edit],[renew],[now],[{kind:'stop'}],[{kind:'send',message:user('u5')}],[{kind:'send',message:user('u5')},{kind:'chunks',chunks:say('r5','five')}],[{kind:'resume'}],[{kind:'resume'},renew],[{kind:'clear'},{kind:'continue'}]])
      add([user('u0')],[...live,change,...between,answer,{...answer,ask:1},{kind:'chunks',chunks:say('r3','new')},{kind:'close'},{kind:'close',reply:1}],{queue:true,stubborn:true});
  for (const change of [edit,renew,now]) add([user('u0')],[...live,change,{kind:'chunks',chunks:say('r3','new')},{kind:'close'}],{queue:true});
  return cases;
}

function overlapCases(count,seed,late=0.1) {
  const next = random(seed), pick = list => list[Math.floor(next()*list.length)], chance = odds => next() < odds, cases = [];
  const call = (id,q=id) => ({type:'tool-input-available',toolCallId:id,toolName:'run',input:{q}});
  for (let n=0;n<count;n++) {
    const queue = chance(0.4), callbacks = chance(0.5), stubborn = chance(late);
    let serial = 0, names = 0;
    const ids = ['u0'], options = () => chance(0.3) ? {metadata:{tag:'o'+serial}} : {};
    const message = (id,extra=false) => ({id,role:extra && chance(0.25) ? pick(['assistant','system']) : 'user',parts:[{type:'text',text:'say '+id}],...(chance(0.2) ? {metadata:{m:id}} : {})});
    const draft = () => ({...(chance(0.8) ? {text:pick(['Hi',''])} : {files:[]}),...(chance(0.4) ? {files:[{type:'file',mediaType:'text/plain',filename:'f.txt',url:'data:text/plain;base64,SGk='}]} : {}),...(chance(0.3) ? {metadata:{d:1}} : {})});
    const groups = () => pick([
      ()=>[{type:'start',messageId:'r'+(++names)},{type:'start-step'}],()=>[{type:'start',messageId:pick(['r1','r2','r'+names])}],()=>[{type:'start'}],()=>[{type:'start-step'}],
      ()=>[{type:'text-start',id:'t'},{type:'text-delta',id:'t',delta:'Hi '+n}],()=>[{type:'text-start',id:'t'},{type:'text-delta',id:'t',delta:'whole'},{type:'text-end',id:'t'}],
      ()=>[call('c',callbacks && chance(0.3) ? pick(Object.keys(failures)) : 'c')],()=>[call('c'),{type:'tool-approval-request',approvalId:'p',toolCallId:'c'}],()=>[{...call('d'),providerExecuted:true}],()=>[{type:'tool-input-start',toolCallId:'c',toolName:'run'}],
      ()=>[{type:'tool-output-available',toolCallId:pick(['c','d']),output:'server'}],()=>[{type:'message-metadata',messageMetadata:{k:n}}],
      ()=>[{type:'data-x',id:'d',data:n}],()=>[{type:'data-x',...(chance(0.5) ? {transient:true} : {id:'d'}),data:callbacks && chance(0.4) ? pick(Object.keys(failures)) : 'plain'}],
      ()=>[{type:'error',errorText:'boom'}],()=>[{type:'finish',finishReason:pick(['stop','tool-calls','interrupted'])}],
    ])();
    const target = () => pick([...ids,'r1','r2','missing']), reply = () => pick([0,0,0,1,1,2]), ask = () => pick([0,0,0,1]);
    const step = () => pick([
      ()=>{ const id = 'u'+(++serial); ids.push(id); return {kind:'send',message:message(id,true),...options()}; },()=>({kind:'send',draft:draft(),...options()}),
      ()=>({kind:'chunks',reply:reply(),chunks:groups()}),()=>({kind:'chunks',reply:reply(),chunks:groups()}),()=>({kind:'chunks',reply:reply(),chunks:[...groups(),...groups()]}),()=>({kind:'chunks',reply:reply(),chunks:groups()}),
      ()=>({kind:'close',reply:reply()}),()=>({kind:'error',reply:reply(),error:pick([{name:'Error',message:'fixture'},{name:'TypeError',message:'network error'},{name:'TypeError',message:'Load failed'},{name:'TypeError',message:'bad'},{name:'AbortError',message:'gone'}])}),
      ()=>({kind:'resume',...options()}),()=>({kind:pick(['resume','again'])}),()=>({kind:'found',ask:ask()}),()=>({kind:'found',ask:ask()}),
      ()=>pick([()=>({kind:'missing',ask:ask()}),()=>({kind:'unanswered',ask:ask(),error:pick([{name:'Error',message:'fixture'},{name:'AbortError',message:'gone'}])}),()=>({kind:pick(['stop','stop','dispose','clear'])})])(),
      ()=>pick([()=>({kind:'answer',id:pick(['p','x']),approved:chance(0.6),...options()}),()=>({kind:'output',id:pick(['c','d']),output:pick([42,null]),...options()})])(),
      ()=>pick([()=>{ const id = target(); return {kind:'edit',id,...(chance(0.7) ? {message:message(id,true)} : {draft:draft()}),...options()}; },()=>({kind:'regenerate',...(chance(0.6) ? {id:target()} : {}),...options()}),()=>({kind:'continue',...options()}),()=>({kind:'now',id:target()})])(),
    ])();
    const messages = chance(0.6) ? [] : [message('u0'),{id:'r1',role:'assistant',parts:[{type:'text',text:'old',state:'done'},...(chance(0.6) ? [{type:'tool-run',toolCallId:'c',input:{q:'c'},...pick([{state:'input-available'},{state:'approval-requested',approval:{id:'p'}},{state:'approval-responded',approval:{id:'p',approved:true}}])}] : [])]}];
    const actions = Array.from({length:4+Math.floor(next()*14)},step);
    cases.push({what:'audit-overlap',queue,callbacks,...(stubborn ? {stubborn} : {}),auto:pick([null,'tool','approval']),replay:chance(0.5),messages,actions});
  }
  return cases;
}

// Node has no FileList or FileReader. These stand-ins follow the browser: the
// data URL of a file without a type names application/octet-stream.
async function sdkFile({name,type,bytes}) {
  const saved = [globalThis.FileList,globalThis.FileReader];
  globalThis.FileList = class extends Array {};
  globalThis.FileReader = class { readAsDataURL(file){ this.onload({target:{result:`data:${file.type || 'application/octet-stream'};base64,${Buffer.from(file.bytes).toString('base64')}`}}); } };
  try { return (await ai.convertFileListToFileUIParts(globalThis.FileList.from([{name,type,bytes}])))[0]; }
  finally { [globalThis.FileList,globalThis.FileReader] = saved; }
}

export async function testUIOverlapAudit(compareAsync) {
  const files = ['a.txt','','é "x".png'].flatMap(name=>['text/plain','','image/png;x=1'].flatMap(type=>[[],[72,105],[0,255,128,10]].map(bytes=>({what:'audit-file',name,type,bytes}))));
  await compareAsync('ui-gaps',files,sdkFile);
  await compareAsync('ui-gaps',rareCases(),sdkOverlap);
  // Every row repeats the history, so a call takes a part of the sessions.
  const sessions = [...overlapCases(3000,83),...overlapCases(1000,84,1)];
  for (let at=0;at<sessions.length;at+=500) await compareAsync('ui-gaps',sessions.slice(at,at+500),sdkOverlap);
}
