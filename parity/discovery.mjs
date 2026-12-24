import * as ai from 'ai';
import {MockLanguageModelV4} from 'ai/test';

const direct='AI_SDK_DIRECT_TOOL_CALL';
const search='discover';
const tool=()=>ai.tool({inputSchema:ai.jsonSchema({type:'object'})});
const call=(toolName,toolCallId,input)=>({type:'tool-call',toolName,toolCallId,input});
const text={type:'text',value:'ok'};
const value={tools:[{name:'hidden'}]};
const found={type:'json',value};

async function run({history,active,callers,announce=true,ask,second,order,additional=[]}) {
  const events=['discovery'];
  const base={...tool(),deferLoading:true,description:'find'};
  const local=ai.experimental_toolCaller(tool(),{type:'local',bind:()=>tool(),
    prepareModelMessage:announce?targets=>'sees '+Object.keys(targets):undefined});
  const remote=ai.experimental_toolCaller(tool(),{type:'provider',prepareProviderOptions:()=>({})});
  const tools={local,remote,hidden:base,other:{...base},...Object.fromEntries(additional.map(name=>[name,tool()])),discover:ai.toolSearch()};
  if(second) tools.lookup=ai.toolSearch({maxResults:1});
  const messages=[{role:'user',content:'Hi'}];
  if(history) {
    const {name,output}=history;
    messages.push({role:'assistant',content:[call(name,'prior',{})]},
      {role:'tool',content:[{type:'tool-result',toolName:name,toolCallId:'prior',output}]});
  }
  const model=new MockLanguageModelV4({doGenerate:async ({tools,prompt})=>{
    const names=(tools??[]).map(t=>t.name);
    const announcements=prompt.filter(m=>m.role==='user'&&m.content[0]?.text?.startsWith('sees ')).map(m=>m.content[0].text);
    const query=ask&&events.length===1;
    events.push(['step',names,announcements]);
    const input=JSON.stringify({query:'find'});
    const calls=[call(search,'query',input)];
    if(second) calls.push(call('lookup','extra',input));
    return {content:query?calls:[{type:'text',text:'done'}],
      finishReason:{unified:query?'tool-calls':'stop'},warnings:[],usage:{inputTokens:{},outputTokens:{}}};
  }});
  try {
    const result=await ai.generateText({model,tools,messages,activeTools:active,toolOrder:order,
      experimental_toolCallers:callers,stopWhen:ai.stepCountIs(2)});
    if(ask) for(const part of result.steps[0].toolResults) events.push(['matches',part.output]);
  } catch(error) {
    if(!ai.InvalidArgumentError.isInstance(error)) throw error;
    events.push(['error',{...error,message:error.message}]);
  }
  return events;
}

export async function testDiscovery(compare) {
  const cases=[];
  for(const name of ['hidden',search]) {
    const outputs=[text,{type:'content',value:[{type:'text',text:'ok'}]},found,
      {type:'error-json',value},{type:'error-text',value:'failed'},{type:'execution-denied',reason:'no'},
      {type:'json',value:{tools:[null,1,{}, {name:'other',description:1},{name:'hidden'}]}},
      {type:'json',value:{tools:[{name:1},{name:'other'}]}},{type:'json',value:{tools:'bad'}}];
    for(const output of outputs) for(const active of [undefined,['hidden','discover'],['other'],[]]) {
      cases.push({history:{name,output},active});
    }
  }
  for(const hidden of [[],[direct],['local'],['local',direct],['remote'],['missing']]) {
    for(const discover of [[direct],[direct,'local'],[direct,'remote']]) {
      for(const active of [undefined,['discover','hidden','other'],['discover','local','hidden'],['discover']]) {
        for(const announce of [false,true]) cases.push({ask:true,active,announce,callers:{hidden,discover}});
      }
    }
  }
  for(const order of [[],['other'],['discover','local','other','local'],['unknown','hidden']]) {
    for(const active of [undefined,['discover','hidden','other']]) cases.push({ask:true,order,active});
  }
  const additional=['\uE000','☀','\uFFFF','💫','a','À','b','aa','A','𐐀'];
  for(const order of [undefined,[],['☀','a','local','☀'],['b','other','\uE000']]) {
    cases.push({ask:true,additional,order});
  }
  for(const hidden of [[],[direct],['local'],['local',direct]]) {
    for(const lookup of [[direct,'local'],[direct],[direct,'remote']]) {
      for(const discover of [[direct],[direct,'local']]) {
        for(const active of [undefined,['discover','lookup','hidden','other'],['discover','lookup','local','hidden']]) {
          cases.push({ask:true,second:true,active,callers:{hidden,discover,lookup}});
        }
      }
    }
  }
  for(const name of ['lookup','discover','unknown']) for(const output of [found,{type:'error-json',value}]) {
    cases.push({second:true,history:{name,output}});
  }
  await compare('discovery',cases,run);
}
