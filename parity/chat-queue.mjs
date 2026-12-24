import * as ai from 'ai';
import * as ui from 'ai/ui';
import assert from 'node:assert/strict';

const options=id=>({body:{channel:id},headers:{'x-test':id},metadata:{id}});
const send=(id,kind='send')=>({kind,...options(id),message:{id,role:'user',parts:[{type:'text',text:kind+' '+id}]}});
const now=id=>({kind:'now',id});
const remove=id=>({kind:'remove',id});
const close={kind:'close'},stop={kind:'stop'},error={kind:'error'};
const chunks=(...chunks)=>({kind:'chunks',chunks});
const start=id=>({type:'start',messageId:id});
const text=id=>chunks(start(id),{type:'start-step'},{type:'text-start',id:'t'},
  {type:'text-delta',id:'t',delta:'Answer '+id},{type:'text-end',id:'t'});
const input={type:'tool-input-available',toolName:'run',toolCallId:'c',input:{}};
const approval={type:'tool-approval-request',toolCallId:'c',approvalId:'approval'};
const result={type:'tool-output-available',toolCallId:'c',output:'done'};
const answer=action=>({kind:'answer',...options('local'),action});
const output=answer({tool:'run',toolCallId:'c',output:42});
const first=send('a'),second=send('b'),third=send('c');
const pending=chunks(start('r'),{type:'start-step'},input,approval);
const waiting=chunks(start('r'),{type:'start-step'},input);
const interrupted=chunks({type:'finish',finishReason:'interrupted'});

async function expected(sdk,{actions,auto}) {
  const state={status:'ready',messages:[],snapshot:x=>structuredClone(x),
    pushMessage(m){this.messages.push(m);},popMessage(){this.messages.pop();},
    replaceMessage(i,m){this.messages[i]=m;}};
  let controller,dispatched;
  const transport={sendMessages:async({messages,trigger,chatId,messageId,metadata,headers,body})=>{
    assert.equal(dispatched,undefined);
    dispatched=structuredClone({request:{...body,id:chatId,messages,trigger,messageId},headers:headers??null,metadata});
    return new ReadableStream({start(c){controller=c;}});
  }};
  const chat=new sdk.AbstractChat({id:'chat',state,transport,generateId:()=>'fallback',experimental_queue:true,
    sendAutomaticallyWhen:auto==='tool'?sdk.lastAssistantMessageIsCompleteWithToolCalls:
      auto==='approval'?sdk.lastAssistantMessageIsCompleteWithApprovalResponses:undefined});
  const trace=[],operations=[];
  try {
    for(const action of actions) {
      const {kind,id,message,body,headers,metadata}=action;
      const opts={body,headers,metadata};
      switch(kind) {
        case 'send':operations.push(chat.sendMessage(structuredClone(message),opts));break;
        case 'edit':operations.push(chat.sendMessage({...message,messageId:message.id},opts));break;
        case 'now':operations.push(chat.experimental_sendQueuedMessageNow(id));break;
        case 'remove':chat.experimental_removeQueuedMessage(id);break;
        case 'regenerate':operations.push(chat.regenerate({messageId:id,...opts}));break;
        case 'stop':await chat.stop();break;
        case 'answer':{
          const args={...action.action,options:opts};
          if('approved' in args)await chat.addToolApprovalResponse(args);
          else await chat.addToolOutput(args);
          break;
        }
        case 'chunks':for(const chunk of action.chunks)controller.enqueue(structuredClone(chunk));break;
        case 'close':controller.close();break;
        case 'error':controller.error(new Error('fixture'));break;
        default:assert.fail(kind);
      }
      // Drain the SDK job executor and pending promise continuations without
      // closing the controlled stream or awaiting the active send.
      await new Promise(resolve=>setImmediate(resolve));
      trace.push(structuredClone({...dispatched,status:state.status,messages:state.messages,queued:chat.experimental_queuedMessages}));
      dispatched=undefined;
    }
  } finally { await chat.stop();await Promise.all(operations); }
  return trace;
}

export async function testChatQueue(compareAsync) {
  const cases=[];
  const add=(actions,auto)=>cases.push({actions,auto});
  for(const firstReply of [[],[text('r')]]) for(const queued of [[second,third],[second,third,send('d')]]) {
    const prefix=[first,...firstReply,...queued];
    for(const id of ['b','c','missing']) {
      add([...prefix,remove(id),close,text('r2'),close]);
      add([...prefix,now(id),text('r2'),close]);
    }
    add([...prefix,close,text('r2'),close,text('r3'),close]);
    for(const ending of [[stop],[error],[interrupted,close]]) add([...prefix,...ending,send('e'),text('r2'),close]);
    add([...prefix,send('a','edit')]);
    add([...prefix,{kind:'regenerate',id:'a',...options('regen')}]);
  }
  for(const auto of [undefined,'approval','tool']) {
    for(const approved of [false,true]) {
      const reply=answer({id:'approval',approved,reason:'policy'});
      add([first,pending,second,close,reply],auto);
      add([first,pending,close,reply,second],auto);
      add([first,pending,reply,second,close],auto);
      add([first,pending,second,reply,close],auto);
      add([first,pending,second,close,stop,third],auto);
      add([first,pending,second,close,now('b')],auto);
      add([first,pending,second,interrupted,close,reply,third],auto);
    }
    add([first,waiting,second,close,output],auto);
    add([first,waiting,close,second,output],auto);
    add([first,waiting,output,second,close],auto);
    add([first,waiting,second,chunks(result),close],auto);
    add([first,chunks(start('r'),{...input,providerExecuted:true}),second,close],auto);
    add([first,waiting,second,close,answer({tool:'run',toolCallId:'c',state:'output-error',errorText:'oops'})],auto);
  }
  for(const approved of [true,false]) {
    const reply=answer({id:'approval',approved,reason:'reviewed'});
    const terminal=approved?result:{type:'tool-output-denied',toolCallId:'c'};
    for(const tail of [[chunks(terminal),close],[error],[stop],[chunks(terminal),interrupted,close]]) {
      add([first,pending,second,close,reply,...tail,third],'approval');
      add([first,pending,reply,second,close,...tail,third]);
      add([first,pending,close,reply,second,...tail,third]);
    }
  }
  for(const changes of [[remove('b'),remove('c')],[now('c')],[now('b')],[stop],[send('a','edit')]]) {
    add([first,waiting,second,third,close,output,...changes],'tool');
    add([first,waiting,second,third,close,...changes]);
  }
  for(const sdk of [ai,ui]) await compareAsync('chat-queue',cases,input=>expected(sdk,input));
}
