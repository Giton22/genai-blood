import {experimental_toolCaller,tool,generateText} from 'ai';
import {MockLanguageModelV4} from 'ai/test';
import {z} from 'zod';

const make=description=>tool({description,inputSchema:z.object({})});
const direct='AI_SDK_DIRECT_TOOL_CALL';
export async function testCaller(compareAsync) {
  const cases=[true,false].flatMap(announce=>[
    ['local'],['remote'],['unknown'],[],[direct],['local','remote'],['local',direct],['remote','local']
  ].flatMap(callers=>['Hi','sees hidden','sees '].map(text=>[announce,callers,text])));
  await compareAsync('caller',cases,async ([announce,callers,prompt])=>{
    let bound,result;
    const local=experimental_toolCaller(make('local'),{type:'local',bind:tools=>{
      bound='calls '+Object.entries(tools).map(([name,{providerOptions}])=>name+(providerOptions?JSON.stringify(providerOptions):''));
      return make(bound);
    },prepareModelMessage:announce?tools=>'sees '+Object.keys(tools):undefined});
    const remote=experimental_toolCaller(make('remote'),{type:'provider',
      prepareProviderOptions:()=>({anthropic:{allowedCallers:['code_execution_20260120']}})});
    const model=new MockLanguageModelV4({doGenerate:async ({tools,prompt})=>{
      result=[tools.map(t=>[t.name,t.description,t.providerOptions]),prompt.map(m=>m.content[0].text),bound];
      return {content:[{type:'text',text:'Hi'}],usage:{inputTokens:{total:1},outputTokens:{total:1}},
        warnings:[],finishReason:{unified:'stop',raw:'stop'}};
    }});
    await generateText({model,prompt,tools:{local,remote,hidden:make('hidden')},
      experimental_toolCallers:{hidden:callers}});
    return result;
  });
}
