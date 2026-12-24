import * as ai from 'ai';
import { MockLanguageModelV4 } from 'ai/test';

export async function testCatalog(compare, compareAsync) {
  const available = [['lookup'],['sendMail','Send your message'],['lookupSender','Email lookup'],
    ['get_time','Look up a time'],['weather-v2','Lookup time'],['find','Weather'],['weather','Weather']];
  const cases = ['lookup', 'send mail', 'time time time','lookupSender', 'LOOKUP + TIME', 'none',
    'weather', 'time send mail lookup weather', 'weather-v2', '!!!'].flatMap(query =>
    [1,2,5,10].map(limit=>[available,query,limit,false]));
  cases.push([available,'foo',2,true], [[], 'send', 5, false]);
  await compareAsync('search', cases, async ([entries,query,maxResults,custom])=>{
    let definition;
    const model = new MockLanguageModelV4({ doGenerate:async ({tools})=>{
      definition = tools.find(t=>t.name==='tool_search');
      return {content:[{type:'tool-call',toolCallId:'x',toolName:'tool_search',input:JSON.stringify({query})}],
        finishReason:{unified:'tool-calls'},warnings:[],usage:{inputTokens:{},outputTokens:{}}};
    }});
    const tools = Object.fromEntries(entries.map(([name,description])=>[name,
      {description,deferLoading:true,inputSchema:ai.jsonSchema({type:'object'})}]));
    const search = custom ? ()=>['unknown','sendMail','sendMail','lookup','nope'] : undefined;
    tools.tool_search = ai.toolSearch({maxResults,search});
    const result = await ai.generateText({model,prompt:'go',tools});
    return [definition.description,definition.inputSchema,result.toolResults[0].output];
  });

  const schema = { type:'object', properties:{ x:{type:'string', enum:['a','b']}, а:{type:'integer', minimum:-2} } };
  const lookup = {inputSchema:schema,description:'Weather 🌍'};
  const variants = [{}, {lookup}, {lookup:{...lookup,type:'dynamic',title:'Weather'}},
    {lookup:{inputSchema:{properties:schema.properties,type:'object'},description:'Weather 🌍'}},
    {lookup:{...lookup,description:''}, other:{inputSchema:{},type:'function'}},
    {provider:{type:'provider',inputSchema:{}},lookup}, {constructor:{inputSchema:{}}}];
  const resolve = catalog => Object.fromEntries(Object.entries(catalog).map(([key,tool])=>
    [key,{...tool,inputSchema:ai.jsonSchema(tool.inputSchema)}]));
  await compareAsync('catalog',variants.flatMap(a=>variants.map(b=>[a,b])),async ([a,b])=>{
    const current = await ai.fingerprintTools(resolve(a));
    const baseline = await ai.fingerprintTools(resolve(b));
    return [current,ai.detectToolDrift(current,baseline),
      await ai.experimental_getRealtimeToolDefinitions({tools:resolve(a)})];
  });
}
