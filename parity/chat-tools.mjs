import * as ai from 'ai';
import * as ui from 'ai/ui';

const approval={id:'a',signature:'s',requestReason:'please',descriptor:{test:true}};
const base={type:'tool-run',toolCallId:'c',input:{arg:'a'},title:'test',toolMetadata:{a:42}};
const submitted={...base,state:'approval-requested',approval};
const answer=approved=>({...base,state:'approval-responded',approval:{...approval,approved}});
const states=[submitted,answer(true),answer(false),{...base,state:'input-available'},
  {...base,state:'input-streaming',rawInput:'{"arg":"a"'},
  {...base,state:'output-error',errorText:'oops'},{...base,state:'output-available',output:'before',preliminary:true},
  {...base,state:'output-denied',approval:{...approval,approved:false}}];
const user={id:'u',role:'user',parts:[{type:'text',text:'Hi'}]};
const message=(part,id='m')=>({id,role:'assistant',metadata:{test:1},parts:[{type:'step-start'},part]});
const granted={id:'a',approved:true,reason:'yes'},denied={id:'a',approved:false};
const output={tool:'run',toolCallId:'c',output:{value:2}};
const failure={tool:'run',toolCallId:'c',state:'output-error',errorText:'could not run'};
const text=[{type:'text-start',id:'t'},{type:'text-delta',id:'t',delta:'next'},{type:'text-end',id:'t'}];

async function expected(sdk,{messages,actions,chunks}) {
  const trace=[];
  const state={status:'ready',messages:structuredClone(messages),snapshot:x=>structuredClone(x),
    pushMessage(m){this.messages.push(m);},popMessage(){this.messages.pop();},
    replaceMessage(i,m){this.messages[i]=m;}};
  const transport={sendMessages:async({messages,id,chatId,trigger,messageId})=>{
    trace.push(structuredClone({messages,id:chatId,trigger,messageId}));
    return ReadableStream.from(chunks);
  }};
  const chat=new sdk.AbstractChat({id:'chat',state,transport,generateId:()=>'fallback'});
  for(const action of actions) {
    if('approved' in action)await chat.addToolApprovalResponse(action);
    else await chat.addToolOutput(action);
    trace.push(structuredClone(state.messages));
  }
  if(chunks) {
    await chat.sendMessage();
    trace.push(state.status,structuredClone(state.messages));
  }
  return trace;
}

export async function testChatTools(compareAsync) {
  const cases=[];
  for(const initial of states) for(const dynamic of [false,true]) {
    const part=dynamic?{...initial,type:'dynamic-tool',toolName:'run'}:initial;
    const duplicate=message(part);
    duplicate.parts.push({...part,title:'duplicate'});
    for(const messages of [[user,message(part)],[duplicate,message(part,'other')],[message(part),user]]) {
      for(const actions of [[granted],[denied,granted],[{...granted,id:'unknown'}],[output],[failure],
        [granted,output],[denied,failure],[failure,output],[output,failure],[{...output,output:null}],
        [{...output,toolCallId:'unknown'}]]) cases.push({messages,actions});
    }
  }
  for(const messages of [[],[user],[message(submitted)],[message(submitted),user],
    [message(submitted),message(answer(true),'other')],[message(answer(false)),user],
    [message(answer(true)),user,message(answer(false),'other'),{...user,id:'later'}]]) {
    for(const actions of [[],[granted],[denied],[granted,output],[failure]]) {
      for(const chunks of [[],text,[{type:'start',messageId:'other-id'},...text],
        [{type:'tool-output-available',toolCallId:'c',output:'done'},...text],
        [{type:'tool-output-denied',toolCallId:'c'}]]) cases.push({messages,actions,chunks});
    }
  }
  for(const sdk of [ai,ui]) await compareAsync('chat-tools',cases,input=>expected(sdk,input));
}
