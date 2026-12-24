import {anthropic} from '@ai-sdk/anthropic';
import {openai} from '@ai-sdk/openai';
import {google} from '@ai-sdk/google';

const sample={model:'claude-opus-4-6',vectorStoreIds:['vs_1'],serverLabel:'s',serverUrl:'https://a.com',displayWidthPx:1024,displayHeightPx:768};
const factories=new Map([anthropic,openai,google].flatMap(provider=>Object.values(provider.tools)).map(create=>[create(sample).id,create]));

/** Late results take extra steps, so each request gets the next reply. The last one repeats. */
export function hostedReply(input,counters){
  const index=counters.hosted??0;
  counters.hosted=index+1;
  return index===0?input.first.attempts[0]:input.second.attempts[Math.min(index,input.second.attempts.length)-1];
}

// Claude's Bash tool runs in an SDK sandbox by default. A null execute leaves its calls to the host.
const execution=(input,name,id)=>input.outputs&&Object.hasOwn(input.outputs,name)?{execute:async()=>structuredClone(input.outputs[name])}:
  id.startsWith('anthropic.bash_')?{execute:null}:{};

/** The SDK's own provider tools for input.hosted, as {name:{id,args}}. Those in input.outputs run and return that value. */
export function hostedTools(input,options={}){
  return Object.fromEntries(Object.entries(input.hosted??{}).map(([name,{id,args}])=>[name,factories.get(id)({...args,...options,...execution(input,name,id)})]));
}
