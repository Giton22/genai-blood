import {createOpenAI} from '@ai-sdk/openai';
import {ToolLoopAgent,tool,dynamicTool,jsonSchema} from 'ai';

function reply(id){
  const message=id?{role:'assistant',content:null,tool_calls:[
    {type:'function',id,function:{name:'work',arguments:'{}'}},
  ]}:{role:'assistant',content:'Done'};
  return {choices:[{index:0,message,finish_reason:id?'tool_calls':'stop'}]};
}

async function capture(fixture){
  const {first,second,end,normalize,schema,dynamic,global,contexts,runtime,next}=fixture;
  const trace=['context'];
  const event=(type,value,extra)=>{trace.push([type,{value,extra}])};
  const replies=[first,second,end];
  const model=createOpenAI({apiKey:'fixture',fetch:async (_url,init)=>{
    trace.push(['post',JSON.parse(init.body)]);
    return Response.json(replies.shift());
  }}).chat('gpt-4.1-mini');
  const validate=value=>{
    if(schema&&(!value||typeof value!=='object'||Array.isArray(value))){
      return {success:false,error:new Error('Context does not match the tool schema.')};
    }
    if(!normalize)return {success:true,value};
    event('validate',value);
    if(value==='invalid')return {success:false,error:new Error('bad context')};
    return {success:true,value:{normalized:value===undefined?'default':value}};
  };
  const factory=dynamic?dynamicTool:tool;
  const work=factory({
    inputSchema:jsonSchema({type:'object'}),
    description:({context})=>context===undefined?'missing':context===null?'null':context.label??'',
    contextSchema:normalize||schema?jsonSchema({},{validate}):undefined,
    onInputStart:({context})=>event('start',context),
    onInputDelta:({context,inputTextDelta})=>event('delta',context,inputTextDelta),
    onInputAvailable:({context})=>event('available',context),
    execute:async (_,{context})=>{event('execute',context);return true},
  });
  const toolApproval=global?({runtimeContext,toolsContext})=>{
    event('global',toolsContext,runtimeContext);
    return 'not-applicable';
  }:{work:(_,{toolContext,runtimeContext})=>{
    event('approval',toolContext,runtimeContext);
    return 'not-applicable';
  }};
  const agent=new ToolLoopAgent({
    model,tools:{work},toolApproval,toolsContext:contexts,runtimeContext:runtime,
    maxRetries:0,maxOutputTokens:1024,toolCallConcurrency:1,
    prepareStep:({stepNumber,toolsContext,runtimeContext})=>{
      event('prepare',toolsContext,runtimeContext);
      if(stepNumber===1&&next)return {toolsContext:next,runtimeContext:'second-runtime'};
    },
  });
  try {
    const result=await agent.generate({prompt:'hello'});
    for(const step of result.steps)event('step',step.toolsContext,step.runtimeContext);
  } catch(error){
    if(error.name!=='AI_TypeValidationError')throw error;
    trace.push(['failure',{...error,message:error.message}]);
  }
  return trace;
}

export async function testAgentContext(compareAsync){
  const cases=[];
  for(const contexts of [undefined,{}, {work:null},{work:0},{work:false},{work:'invalid'},{work:['a']},
      {work:{label:'work',key:'private-token'},ignored:{label:'ignored'}}]){
    for(const global of [false,true])for(const dynamic of [true,false]){
      for(const flags of [{},{normalize:true},{schema:true},{schema:true,normalize:true}]){
        const common={first:reply('first-id'),second:reply('second-id'),end:reply(),contexts,global,dynamic,...flags};
        cases.push(common,{...common,runtime:{trace:'private-token'},next:{work:{label:'fresh'}}},
          {...common,next:{}},{...common,next:{work:'invalid'}});
      }
    }
  }
  await compareAsync('agent-context',cases,capture);
}
