import {streamObject} from 'ai';
import {claude,google,responses} from './replay-agent.mjs';
import {promptCases,settings,specs} from './objects.mjs';
import {outputModel} from './output-wire.mjs';
import {wrapped} from './claude-blocks.mjs';

const sse=rows=>rows.map(row=>'data: '+JSON.stringify(row)+'\n\n').join('');
function chat(chunks){
  return sse(chunks.map((content,i)=>({
    id:'c',created:123,model:'real',choices:[{index:0,delta:{content},finish_reason:i===chunks.length-1?'stop':null}],
    ...(i===chunks.length-1?{usage:{prompt_tokens:2,completion_tokens:3}}:{}),
  })))+'data: [DONE]\n\n';
}

export async function capture(input){
  const trace=['object-stream'];
  const response=()=>new Response(input.frames,{
    status:input.status??200,headers:{'content-type':input.status?'application/json':'text/event-stream','x-test':'ok'},
  });
  const model=wrapped(outputModel(input,async(_,init)=>{
    trace.push(['post',JSON.parse(init.body)]);
    return response();
  }),input.middleware);
  const result=streamObject({model,...settings(input,trace),onError:({error})=>trace.push(['onError',{error}])});
  try{
    for await(const part of result.fullStream){
      if(part.type==='object')trace.push(['object',part.object]);
      if(part.type==='text-delta')trace.push(['text-delta',part.textDelta]);
      if(part.type==='finish')trace.push(['finish',{...part,type:undefined}]);
      if(part.type==='error')trace.push(['stream-error',part.error]);
    }
    if(input.kind==='array'){
      // streamObject's readers share a single consumable base stream.
      // Replay the identical response for an independent element reader.
      const copy=wrapped(outputModel(input,async()=>response()),input.middleware);
      const elements=streamObject({model:copy,...settings(input,[]),onError:()=>{}});
      for await(const item of elements.elementStream)trace.push(['element',item]);
    }
    if(input.unsettled){
      const settled=()=>trace.push(['settled']);
      result.object.then(settled,settled);
      await new Promise(done=>setTimeout(done,20));
      return trace;
    }
    const row={};
    for(const key of ['object','finishReason','request','response','usage','warnings','providerMetadata']){
      row[key]=await result[key];
    }
    trace.push(['result',row]);
  }catch(e){trace.push(['failed',{...e,message:e.message}])}
  return trace;
}

// Each reader and the callbacks run independently. Compare order within each.
export const project=trace=>{
  const parts=['object','text-delta','finish','stream-error'];
  return {
    parts:trace.filter(([name])=>parts.includes(name)),
    elements:trace.filter(([name])=>name==='element'),
    callbacks:trace.slice(1).filter(([name])=>name!=='element'&&!parts.includes(name)),
  };
};

export async function testObjectStreams(compare){
  const samples=[
    [0,'null'],[0,'true'],[0,'{"a":1,"b":{"text":"雪"}}'],[0,'[1,2,null]'],[0,'{'],
    [1,'{"result":"cat"}'],[1,'{"result":"catalog"}'],[1,'{"result":"dog"}'],[1,'{"result":"unknown"}'],
    [2,'{"x":1,"y":"test"}'],[3,'"hello"'],[3,'42'],
    [4,'{"elements":[]}'],[4,'{"elements":[1,true,null,{"a":"["}]}'],
    [4,'{"other":1,"elements":[1,2,3]}'],[4,'{"elements":[1,2],"x":42}'],
    [5,'{"elements":["abc","def"]}'],[5,'{"elements":["abc",1,"def"]}'],
    [5,'{"elements":["first","bad'],[5,'{"elements":false}'],[5,'{"elements":["a\\\"b","🌎"]}'],
  ];
  for(const [key,id] of [['anthropic','claude-sonnet-4-5'],['compatible','demo'],
    ['google','gemini-2.5-flash'],['responses','gpt-4.1-mini']]){
    const cases=[];
    for(const spec of specs)for(const text of ['{"result":"dog"}','{"elements":["abc"]}','"fixed"','null','{']){
      const chunks=[text.slice(0,2),text.slice(2)].filter(Boolean);
      const frames=key==='anthropic'?sse(claude(chunks)):key==='google'?sse(google(chunks.map(text=>({text})))):
        key==='responses'?sse([{type:'response.created',response:{id:'r',created_at:123,model:id}},...responses(chunks)]):
        chat(chunks);
      cases.push({...spec,key,id,frames});
    }
    await compare('stream-object',cases,capture,project);
    await compare('stream-object',promptCases(cases[0]),capture,project);
  }
  await compare('stream-object',promptCases({...specs[0],key:'chat',id:'gpt-4.1-mini',frames:chat(['true'])}),capture,project);
  const failures=[];
  for(const spec of specs)for(const text of ['','{','x','{"result":"dog"}']){
    for(const tail of ['data: [DONE]\n\n',sse([{error:{message:'bad',code:400}}]),sse([{error:{message:'busy',code:429}}])]){
      const frames=(text?sse([{choices:[{index:0,delta:{content:text},finish_reason:null}]}]):'')+tail;
      failures.push({...spec,key:'chat',id:'gpt-4.1-mini',frames});
    }
  }
  for(const spec of specs)for(const status of [400,401,429,503]){
    const frames=JSON.stringify({error:{message:'unavailable',type:'test',code:'test',param:null}});
    failures.push({...spec,key:'chat',id:'gpt-4.1-mini',frames,status});
  }
  await compare('stream-object',failures,capture,project);
  for(const repair of [null,'{"elements":["fixed"]}','"fixed"']){
    const cases=[];
    for(const [index,text] of samples){
      const chars=[...text];
      const splits=[chars,[text],...chars.slice(1).map((_,i)=>[chars.slice(0,i+1).join(''),chars.slice(i+1).join('')])];
      for(const [n,chunks] of splits.entries())cases.push({...specs[index],key:'chat',id:'gpt-4.1-mini',repair,
        frames:chat(chunks),sampling:n%2===0,throwHooks:n%9===0});
    }
    await compare('stream-object',cases,capture,project);
  }
}
