import * as ai from 'ai';
import {MockLanguageModelV4} from 'ai/test';

const describe=({context})=>context===undefined?'missing':context===null?'null':context.label;
async function run({entries,contexts,order}) {
  const tools=Object.fromEntries(entries.map(([name,description,dynamic])=>[name,{
    type:dynamic?'dynamic':'function',
    inputSchema:ai.jsonSchema({type:'object',properties:{'\uE000':{type:'string'},'😀':{type:'boolean'}}}),
    description:description===true?describe:description,
  }]));
  const realtime=await ai.experimental_getRealtimeToolDefinitions({tools,toolsContext:contexts});
  const fingerprints=await ai.fingerprintTools(tools);
  let declarations;
  const model=new MockLanguageModelV4({doGenerate:async ({tools})=>{
    declarations=(tools??[]).map(t=>[t.name,t.description]);
    return {content:[{type:'text',text:'done'}],warnings:[],finishReason:{unified:'stop'},usage:{inputTokens:{},outputTokens:{}}};
  }});
  await ai.generateText({model,prompt:'Hi',tools,toolsContext:contexts,toolOrder:order});
  const deferred=Object.fromEntries(Object.entries(tools).map(([name,t])=>[name,{...t,deferLoading:true}]));
  const searchModel=new MockLanguageModelV4({doGenerate:async ()=>({
    content:[{type:'tool-call',toolName:'discover',toolCallId:'1',input:'{"query":"find missing null"}'}],
    warnings:[],finishReason:{unified:'tool-calls'},usage:{inputTokens:{},outputTokens:{}}
  })});
  const result=await ai.generateText({model:searchModel,prompt:'go',tools:{...deferred,discover:ai.toolSearch()},
    toolsContext:contexts,toolOrder:order});
  return [realtime,fingerprints,declarations,result.toolResults[0].output];
}

export async function testContextTools(compare) {
  const cases=[];
  for(const entries of [[],[['other'],['find',''],['lookup',true,true]],[['find',true],['lookup',true],['z','find']],
    [['b','b'],['10',true],['4','find'],['01','find'],['0',true],['4294967294'],['4294967295','z']],
    [['look','find',true],['constructor','name'],['toString','find']], [['😀','find'],['\uE000',true],['🌸','']]]) {
    for(const contexts of [undefined,{}, {lookup:null,find:{label:''}}, {lookup:{label:'find nearby'},find:{label:'no'}},
      {lookup:{label:'Mañana'},'0':{label:'find'},'10':{label:'find'},'\uE000':{label:'find'}}]) {
      for(const order of [undefined,[],['lookup','4','b','lookup']]) cases.push({entries,contexts,order});
    }
  }
  await compare('context-tools',cases,run);
  const casesByType=[];
  const base={inputSchema:{type:'object',properties:{x:{type:'number'}}}};
  for(const type of [undefined,'function','dynamic','provider','unsupported','',null]) {
    for(const context of [undefined,null,{label:''},{label:'lookup 🌺'}]) {
      for(const callback of [false,true]) {
        const catalog={skip:{type:'provider'},lookup:{...base,type,description:'static'},final:{...base,description:''}};
        casesByType.push({catalog,contexts:{lookup:context},callback});
      }
    }
  }
  await compare('realtime-definitions',casesByType,async ({catalog,contexts,callback})=>{
    const tools=Object.fromEntries(Object.entries(catalog).map(([name,item])=>[name,
      {...item,inputSchema:item.inputSchema?ai.jsonSchema(item.inputSchema):undefined}]));
    tools.skip.description=()=>{throw new Error('provider description evaluated')};
    if(callback) tools.lookup.description=describe;
    try {
      return await ai.experimental_getRealtimeToolDefinitions({tools,toolsContext:contexts});
    } catch (issue) { return String(issue); }
  });
}
