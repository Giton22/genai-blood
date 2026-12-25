// Random chat sessions: the user, the server and the queue act in any order on
// the real AbstractChat. Every row holds the requests, the finish events and the state.
import * as ai from 'ai';
import {z} from 'zod';

const random = seed => () => {
  seed = (seed+0x6D2B79F5)|0;
  let t = Math.imul(seed^(seed>>>15),1|seed);
  t = (t+Math.imul(t^(t>>>7),61|t))^t;
  return ((t^(t>>>14))>>>0)/4294967296;
};
const settle = async () => { for (let i=0;i<2;i++) await new Promise(resolve=>setImmediate(resolve)); };

const schemas = {messageMetadataSchema:z.object({s:z.number().optional(),k:z.number().optional()}),dataPartSchemas:{x:z.number(),y:z.object({n:z.number()})}};
// Zod's text for a refused value has no equivalent; everything around it is compared.
const failure = error => {
  if (error instanceof TypeError && error.message !== 'network error' || error instanceof RangeError) throw error;
  if (error.name !== 'AI_TypeValidationError' || error.cause?.name !== 'ZodError') return null;
  return {name:error.name,head:error.message.split('\nError message: ')[0],value:error.value,context:error.context};
};

async function sdkSession({actions,queue,auto,messages,replay,checked}) {
  let refused = null;
  let controller, resumed, requests = [], events = [], rejected = false;
  const open = () => new ReadableStream({start(c){ controller = c; }});
  const state = {status:'ready',error:undefined,messages:structuredClone(messages),snapshot:x=>structuredClone(x),
    pushMessage(m){ this.messages.push(m); },popMessage(){ this.messages.pop(); },replaceMessage(i,m){ this.messages[i] = m; }};
  const chat = new ai.AbstractChat({id:'chat',state,generateId:()=>'fallback',experimental_queue:queue,...(checked ? schemas : {}),onError:error=>{ refused = failure(error); },
    sendAutomaticallyWhen:auto === 'tool' ? ai.lastAssistantMessageIsCompleteWithToolCalls : auto === 'approval' ? ai.lastAssistantMessageIsCompleteWithApprovalResponses : undefined,
    onFinish:event=>{ events.push(structuredClone(event)); },
    transport:{resumeStreamIsReplay:replay,reconnectToStream:async()=>resumed ? open() : null,
      sendMessages:async({messages,trigger,chatId,messageId,metadata,headers,body})=>{
        requests.push(structuredClone({request:{...body,id:chatId,messages,trigger,messageId},headers:headers ?? null,...(metadata === undefined ? {} : {metadata})}));
        return open();
      }}});
  const running = [], start = operation => running.push(operation.catch(error=>{
    if (error.name !== 'AI_InvalidArgumentError') throw error;
    rejected = true;
  }));
  const rows = [];
  for (const action of actions) {
    const {kind,id} = action, live = ['submitted','streaming'].includes(chat.status);
    const options = {body:action.body,headers:action.headers,metadata:action.metadata};
    // Without a queue, the application waits for a response before it asks again.
    const busy = live && !queue;
    if (kind === 'send' && !busy) start(chat.sendMessage(structuredClone(action.message),options));
    else if (kind === 'edit' && !busy) start(chat.sendMessage(structuredClone({...action.message,messageId:id}),options));
    else if (kind === 'continue' && !live) start(chat.sendMessage(undefined,options));
    else if (kind === 'regenerate' && !busy) start(chat.regenerate({...(id === undefined ? {} : {messageId:id}),...options}));
    else if (kind === 'now') start(chat.experimental_sendQueuedMessageNow(id));
    else if (kind === 'remove') chat.experimental_removeQueuedMessage(id);
    else if (kind === 'stop') await chat.stop();
    else if (kind === 'clear') chat.clearError();
    else if (kind === 'answer') await chat.addToolApprovalResponse({id,approved:action.approved,reason:action.reason,options});
    else if (kind === 'output') await chat.addToolOutput({tool:'run',toolCallId:id,...('errorText' in action ? {state:'output-error',errorText:action.errorText} : {output:action.output}),options});
    else if (kind === 'resume' && !live) { resumed = action.found; start(chat.resumeStream(options)); }
    else if (live && kind === 'chunks') for (const chunk of action.chunks) controller.enqueue(structuredClone(chunk));
    else if (live && kind === 'close') controller.close();
    else if (live && kind === 'error') controller.error(new Error('fixture'));
    else if (live && kind === 'disconnect') controller.error(new TypeError('network error'));
    await settle();
    rows.push(structuredClone({requests,events,rejected,status:state.status,messages:state.messages,refused,queued:chat.experimental_queuedMessages}));
    requests = []; events = []; rejected = false; refused = null;
  }
  await chat.stop();
  await Promise.all(running);
  return JSON.parse(JSON.stringify(rows));
}

function sessionCases(queue,count,seed,checked=false) {
  const next = random(seed), pick = list => list[Math.floor(next()*list.length)], chance = odds => next() < odds, cases = [];
  const call = (id,extra={}) => ({type:'tool-input-available',toolCallId:id,toolName:'run',input:{q:id},...extra});
  for (let n=0;n<count;n++) {
    let serial = 0, replies = 0;
    const ids = ['u0'], user = (id,text) => ({id,role:'user',parts:[{type:'text',text}],...(chance(0.2) ? {metadata:{m:id}} : {})});
    const options = () => { const tag = 'o'+serial; return chance(0.4) ? {body:{channel:tag},headers:{'x-test':tag},metadata:{tag}} : {}; };
    const groups = () => pick([
      ()=>[{type:'start',messageId:'r'+(++replies)},{type:'start-step'}],()=>[{type:'start',messageId:'r'+replies}],()=>[{type:'start',messageMetadata:{s:1}}],()=>[{type:'start-step'}],
      ()=>[{type:'text-start',id:'t'},{type:'text-delta',id:'t',delta:'Hi '+n}],()=>[{type:'text-start',id:'t'},{type:'text-delta',id:'t',delta:'whole'},{type:'text-end',id:'t'}],
      ()=>[call('c')],()=>[call('c'),{type:'tool-approval-request',approvalId:'p',toolCallId:'c'}],()=>[call('d'),{type:'tool-approval-request',approvalId:'q',toolCallId:'d'}],()=>[call('d',{providerExecuted:true})],
      ()=>[{type:'tool-input-start',toolCallId:'c',toolName:'run'},{type:'tool-input-delta',toolCallId:'c',inputTextDelta:'{"q":'}],
      ()=>[{type:'tool-output-available',toolCallId:pick(['c','d']),output:'server'}],()=>[{type:'tool-output-denied',toolCallId:'c'}],()=>[{type:'tool-output-error',toolCallId:'d',errorText:'bad'}],
      ()=>[{type:'message-metadata',messageMetadata:{k:n}}],()=>[{type:'data-x',id:'d',data:n}],()=>[{type:'data-x',data:n,transient:true}],()=>[{type:'error',errorText:'boom'}],
      ()=>[{type:'finish-step'},{type:'finish',finishReason:pick(['stop','tool-calls','interrupted','interrupted'])}],()=>[{type:'reset-step'}],
      ...(checked ? [()=>[{type:'message-metadata',messageMetadata:pick([{s:'text'},{k:2,more:[1]},'text',[1]])}],()=>[{type:'start',messageId:'r'+(++replies),messageMetadata:{s:'text'}}],()=>[{type:'finish',finishReason:'length',messageMetadata:{k:'text'}}],
        ()=>[{type:'data-y',id:pick(['d','e']),data:pick([{n:1},{n:2,more:1},{n:'text'}])}],()=>[{type:'data-y',data:pick([{n:1},null])}],()=>[{type:'data-x',id:'d',data:pick([1,'text'])},{type:'data-x',id:'d',data:pick([1,'text'])}],()=>[{type:'data-x',data:'text',transient:true}],()=>[{type:'data-z',data:'text'}]] : []),
    ])();
    const target = () => pick([...ids,'r1','r2','missing']);
    const step = () => pick([
      ()=>{ const id = 'u'+(++serial); ids.push(id); return {kind:'send',message:user(id,'send '+id),...options()}; },
      ()=>({kind:'chunks',chunks:Array.from({length:1+Math.floor(next()*3)},groups).flat()}),()=>({kind:'chunks',chunks:groups()}),()=>({kind:'chunks',chunks:groups()}),
      ()=>({kind:'close'}),()=>({kind:'close'}),
      ()=>({kind:'answer',id:pick(['p','q','x']),approved:chance(0.6),...(chance(0.5) ? {reason:'because'} : {}),...options()}),
      ()=>({kind:'output',id:pick(['c','d','x']),...(chance(0.3) ? {errorText:'failed'} : {output:pick([42,null,{a:1}])}),...options()}),
      ()=>({kind:pick(['stop','disconnect','close'])}),()=>queue ? {kind:pick(['stop','error'])} : {kind:'resume',found:chance(0.9)},()=>pick([()=>({kind:'stop'}),()=>({kind:'error'}),()=>({kind:'disconnect'}),()=>({kind:'clear'})])(),
      ()=>pick([()=>{ const id = target(); return {kind:'edit',id,message:user(id,'edited '+id),...options()}; },()=>({kind:'regenerate',...(chance(0.5) ? {id:target()} : {}),...options()}),
        ()=>({kind:'continue',...options()}),()=>queue ? {kind:pick(['now','remove']),id:target()} : {kind:'resume',found:chance(0.8),...options()}])(),
    ])();
    const messages = chance(0.7) ? [] : [user('u0','old'),{id:'r1',role:'assistant',parts:[{type:'text',text:'old',state:'done'},...(chance(0.6) ? [{type:'tool-run',toolCallId:'c',input:{q:'c'},...pick([{state:'input-available'},{state:'approval-requested',approval:{id:'p'}},{state:'approval-responded',approval:{id:'p',approved:true}}])}] : [])]},
      ...(chance(0.3) ? [user('u9','later')] : [])];
    cases.push({what:'audit-session',queue,...(checked ? {checked} : {}),...(queue ? {auto:pick([null,'tool','approval'])} : {}),messages,replay:chance(0.5),actions:Array.from({length:4+Math.floor(next()*14)},step)});
  }
  return cases;
}

export async function testUIChatAudit(compareAsync) {
  await compareAsync('ui-gaps',sessionCases(true,1500,31),sdkSession);
  await compareAsync('ui-gaps',sessionCases(false,1500,37),sdkSession);
  await compareAsync('ui-gaps',[...sessionCases(true,750,41,true),...sessionCases(false,750,43,true)],sdkSession);
}
