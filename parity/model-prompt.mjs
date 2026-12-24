import {DirectChatTransport,ToolLoopAgent,generateText,streamText,tool,jsonSchema} from 'ai';
import {outputModel} from './output-wire.mjs';
import {promptCases} from './objects.mjs';
import {claude,google,responses} from './replay-agent.mjs';

function reply(key,id,stream){
  const text='ok';
  if(stream){
    const rows=key==='anthropic'?claude([text]):key==='google'?google([{text}]):
      key==='responses'?responses([text]):[{choices:[{index:0,delta:{content:text},finish_reason:'stop'}]}];
    return {body:rows.map(row=>'data: '+JSON.stringify(row)+'\n\n').join(''),
      headers:{'content-type':'text/event-stream'}};
  }
  const body=key==='anthropic'?{id:'m',model:id,type:'message',role:'assistant',
    content:[{type:'text',text}],stop_reason:'end_turn',usage:{input_tokens:2,output_tokens:3}}:
    key==='google'?{candidates:[{index:0,finishReason:'STOP',content:{role:'model',parts:[{text}]}}]}:
    key==='responses'?{id:'r',model:id,status:'completed',created_at:123,
      output:[{id:'m',type:'message',role:'assistant',content:[{type:'output_text',text,annotations:[]}]}]}:
    {choices:[{index:0,message:{role:'assistant',content:text},finish_reason:'stop'}]};
  return {body:JSON.stringify(body),headers:{'content-type':'application/json'}};
}

async function capture(input){
  const {source,mode,attempts,trusted}=input;
  const trace=['prompt'];
  const model=outputModel(input,async(url,init)=>{
    trace.push(['post',{url:String(url),body:JSON.parse(init.body)}]);
    return new Response(attempts[0].body,attempts[0]);
  });
  const config={model,maxRetries:0,allowSystemInMessages:trusted,onError:()=>{}};
  const tools=input.registered?{weather:tool({inputSchema:jsonSchema(input.schema)})}:undefined;
  const agent=new ToolLoopAgent({...config,tools,instructions:source.instructions??source.system});
  const args=source.messages?{messages:source.messages}:{prompt:source.prompt};
  try{
    if(mode==='direct'){
      const client=new DirectChatTransport({agent,generateMessageId:()=> 'a'});
      for await(const part of await client.sendMessages({messages:source}))trace.push(['ui',part]);
      trace.push(['done',null]);
    }else{
      const result=mode==='generate'?await generateText({...config,...source}):
        mode==='stream'?streamText({...config,...source}):
        mode==='agent'?await agent.generate(args):await agent.stream(args);
      if(result.fullStream){
        for await(const part of result.fullStream)if(part.type==='error')throw part.error;
      }
      trace.push(['result',await result.text]);
    }
  }catch(error){trace.push(['failed',{...error,message:error.message}])}
  return trace;
}

function uiCases(){
  const text=text=>({type:'text',text});
  const user=(...parts)=>({id:'u',role:'user',parts});
  const answer=(...parts)=>({id:'previous',role:'assistant',parts});
  const first=user(text('First'));
  const next={...user(text('Next')),id:'next'};
  const tool={type:'tool-weather',state:'output-available',toolCallId:'a',input:{city:'Rome'},output:{c:23}};
  return [
    [first,answer(text('continue'))],[first,answer(tool)],
    [first],[user(text('a'),text('b'))],
    [user(text('image'),{type:'file',url:'data:image/png;base64,AAEC',mediaType:'image/png'})],
    [first,answer(text('a'),text('b')),next],
    [first,answer(text('a'),{type:'step-start'},text('b')),next],
    [first,answer({type:'source-url',sourceId:'src',url:'https://example.com'},text('a')),next],
    [first,answer(tool),next],
    [first,answer(text('Checking'),tool,{type:'step-start'},text('fine')),next],
    [first,answer({...tool,type:'dynamic-tool',toolName:'weather'}),next],
    [first,answer({...tool,output:undefined,state:'output-error',errorText:'unavailable'}),next],
  ];
}

// The in-process sink and the injected fetch are observed independently.
function project(trace){
  return {requests:trace.filter(([k])=>k==='post'),events:trace.slice(1).filter(([k])=>k!=='post')};
}

export async function testModelPrompts(compare){
  for(const [key,id] of [['chat','gpt-4.1-mini'],['compatible','demo'],['responses','gpt-4.1-mini'],
    ['anthropic','claude-sonnet-4-5'],['google','gemini-2.5-flash']]){
    const cases=[];
    for(const mode of ['generate','stream','agent','agent-stream','direct']){
      const base={key,id,mode,attempts:[reply(key,id,!['generate','agent'].includes(mode))]};
      if(mode==='direct'){
        const schema={type:'object',properties:{city:{type:'string'}},required:['city'],additionalProperties:false};
        for(const registered of [false,true])cases.push(...uiCases().map(source=>({...base,source,registered,schema})));
        for(const state of ['input-available','input-streaming']){
          const part={type:'tool-removed',toolCallId:'x',input:{city:'Rome'},state};
          cases.push({...base,source:[{id:'prev',role:'assistant',parts:[part]}]});
        }
      }
      else cases.push(...promptCases(base));
    }
    await compare('model-prompt',cases,capture,project);
  }
}
