import {generateText,tool,jsonSchema} from 'ai';
import {outputFixture} from './output.mjs';
import {outputModel} from './output-wire.mjs';

export const toolset={work:tool({inputSchema:jsonSchema({type:'object'})})};
export const specs=[
  [{kind:'text'},'hello'],[{kind:'json'},'null'],[{kind:'object'},'"ok"'],
  [{kind:'choice',options:['cat','catalog','dog']},'{"result":"dog"}'],
  [{kind:'array',minItems:1,maxItems:3},'{"elements":["abc","d"]}'],
];
export const summarize=result=>({text:result.text,finish:result.finishReason,
  calls:result.toolCalls.map(c=>c.toolName),...(result.finishReason==='tool-calls'?{}:{value:result.output})});

async function generate(entry){
  const model=outputModel(entry,async()=>Response.json(entry.reply));
  try{
    const result=await generateText({model,prompt:'hello',maxRetries:0,
      tools:entry.tool?toolset:undefined,output:outputFixture(entry)});
    try{return summarize(result)}
    catch(e){return {...e,message:e.message}}
  }catch({name:error,message,text,finishReason,cause}){return {error,message,text,finishReason,cause}}
}

export async function testOutputResults(compare){
  const cases=[];
  for(const [spec,valid] of specs)for(const text of [valid,'{}','{','null','false','[]','']) {
    for(const finish_reason of ['stop','length','content_filter']){
      cases.push({...spec,key:'chat',id:'gpt-4.1-mini',reply:{choices:[{index:0,finish_reason,message:{role:'assistant',content:text}}]}});
    }
  }
  await compare('output-result',cases,generate);
  const toolCases=[];
  for(const [spec,valid] of specs.slice(3))for(const value of [JSON.parse(valid),{}, {result:'cat'}, {elements:['a','b','c','d']}]){
    for(const order of [['json'],['work'],['work','json'],['json','work'],[]]){
      const content=[{type:'text',text:valid},...order.map((name,i)=>({type:'tool_use',name,id:'id'+i,input:name==='json'?value:{}}))];
      toolCases.push({...spec,tool:true,key:'anthropic',id:'claude-3-haiku-20240307',
        reply:{id:'r',model:'claude-3-haiku-20240307',type:'message',role:'assistant',usage:{input_tokens:2,output_tokens:1},
          content,stop_reason:order.length?'tool_use':'end_turn'}});
      const parts=[{text:valid},...order.map((name,i)=>({functionCall:{name,id:'id'+i,args:name==='json'?value:{}}}))];
      toolCases.push({...spec,tool:true,key:'google',id:'gemini-2.5-flash',
        reply:{candidates:[{index:0,finishReason:'STOP',content:{role:'model',parts}}]}});
    }
  }
  await compare('output-result',toolCases,generate);
}
