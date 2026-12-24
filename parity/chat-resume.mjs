import * as ai from 'ai';
import * as ui from 'ai/ui';

const user={role:'user',id:'u',parts:[{type:'text',text:'Question'}]};
const text={type:'text',text:'Earlier',state:'done'};
const start=messageId=>({type:'start',messageId});
const delta=delta=>({type:'text-delta',id:'t',delta});
const end={type:'text-end',id:'t'};
const beginning={type:'text-start',id:'t'};
const body=[beginning,delta('fresh'),end];
const tool={type:'tool-run',toolCallId:'c',input:{x:1}};
const output={type:'tool-output-available',toolCallId:'c',output:'answer'};
const messages=part=>[user,{id:'a',role:'assistant',metadata:{prior:true},parts:part?[text,part]:[text]}];
async function expected(sdk,{messages=[],prefix,replay,chunks}) {
  const trace=[];
  let observing=false;
  const state={status:'ready',messages:structuredClone(messages),snapshot:x=>structuredClone(x),
    pushMessage(m){this.messages.push(m);if(observing)trace.push(this.status,structuredClone(this.messages));},
    popMessage(){this.messages.pop();},
    replaceMessage(i,m){this.messages[i]=m;if(observing)trace.push(this.status,structuredClone(this.messages));}};
  const transport={resumeStreamIsReplay:replay,
    sendMessages:async()=>ReadableStream.from((async function*(){
      yield* prefix;
      throw new TypeError('network disconnected');
    })()),
    reconnectToStream:async()=>chunks===null?null:ReadableStream.from(chunks)};
  const chat=new sdk.AbstractChat({id:'chat',state,transport,generateId:()=>'fallback'});
  if(prefix) await chat.sendMessage(user);
  observing=true;
  await chat.resumeStream();
  trace.push(state.status,structuredClone(state.messages));
  return trace;
}

export async function testChatResume(compareAsync) {
  const cases=[];
  for(const replay of [true,false]) {
    const saved=[[],[user],messages(),messages({...tool,state:'input-available'}),
      messages({...tool,state:'input-available',providerExecuted:true}),
      messages({...tool,state:'approval-responded',approval:{id:'app',approved:true}}),
      messages({...tool,state:'input-streaming',input:{},rawInput:'{"x":'}),
      [...messages(),{id:'later',role:'assistant',parts:[text]}]];
    for(const messages of saved) {
      for(const chunks of [null,[],[output],[{type:'tool-input-delta',toolCallId:'c',inputTextDelta:'1}'}],
        body,[start('a')],[start()],[start('a'),output],[start('a'),...body],
        [start('a'),...body,start('a'),...body],[start('a'),...body,start('new'),...body],
        [start(),...body,start(),...body],[{type:'start',messageMetadata:{new:1}},...body]]) {
        cases.push({messages,chunks,replay});
      }
    }
    const prefix=[start('a'),beginning,delta('earlier ')];
    for(const chunks of [null,[],[delta('more'),end],[start('a'),delta('more'),end],
      [start(),...body],[start('a'),...body],[start('new'),...body],[start('a'),...body,start(),...body]]) {
      cases.push({user,prefix,chunks,replay});
    }
  }
  for(const sdk of [ai,ui]) await compareAsync('chat-resume',cases,input=>expected(sdk,input));
}
