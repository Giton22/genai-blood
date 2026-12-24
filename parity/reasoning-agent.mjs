import {ids} from './provider-http.mjs';
import {run,project,google,claude,responses,events,buffered} from './replay-agent.mjs';

const tool={id:'a',args:['{"city":"Rome"}']};
const call={functionCall:{id:'a',name:'lookup',args:{city:'Rome'}}};
const thought={text:'summary',thought:true,thoughtSignature:'c2ln'};
const plain={text:'answer'};
const signed={type:'thinking',thinking:'summary',signature:'token'};
const redacted={type:'redacted_thinking',data:'opaque'};
const setup=(provider,first,second,extra={})=>({provider,id:ids[provider],inspectReasoning:true,
  first:{attempts:[first]},second:{attempts:[second]},...extra});

function anthropicFrames(blocks) {
  const frames=claude(blocks.filter(b=>!b.type));
  const items=[];
  for(const [index,block] of blocks.entries()) {
    if(!block.type) {
      items.push(...claude([block]).slice(1,-2).map(f=>({...f,index})));
      continue;
    }
    const content_block=block.type==='thinking'?{type:'thinking',thinking:''}:block;
    items.push({type:'content_block_start',index,content_block});
    if(block.type==='thinking') {
      const send=delta=>items.push({type:'content_block_delta',index,delta});
      for(const thinking of block.fragments??[block.thinking]) send({type:'thinking_delta',thinking,estimated_tokens:block.estimate});
      if(block.signature) send({type:'signature_delta',signature:block.signature});
    }
    items.push({type:'content_block_stop',index});
  }
  return [frames[0],...items,...frames.slice(-2)];
}
const anthropic=blocks=>events(anthropicFrames(blocks));

export async function testReasoningAgents(compare) {
  const cases=[];
  cases.push(setup('gemini',events(google([thought,plain,call])),events(google([thought,plain]))));
  cases.push(setup('anthropic',anthropic([{...signed,estimate:2},redacted,'answer',tool]),anthropic([signed,'ok'])));
  for(const provider of ['anthropic','gemini']) {
    const isClaude=provider==='anthropic';
    const reason=isClaude?signed:thought;
    const another=isClaude?redacted:{text:'note',thought:true};
    const request=isClaude?{type:'tool_use',id:'a',name:'lookup',input:{city:'Rome'}}:call;
    const text=isClaude?{type:'text',text:'answer'}:plain;
    for(const parts of [[reason],[reason,text],[reason,request],[reason,another,text,request],
      [text,reason,request],[reason,request,another,text],[another,reason,another,request]]) {
      const first=buffered(provider,parts.includes(request)?[tool]:['ok']);
      const body=JSON.parse(first.body);
      if(isClaude) body.content=parts;
      else body.candidates[0].content.parts=parts;
      first.body=JSON.stringify(body);
      cases.push(setup(provider,first,buffered(provider,['ok']),{buffered:true}));
    }
  }
  for(const sendReasoning of [true,false]) for(const noReplay of [true,false]) {
    const opts={sendReasoning,noReplay};
    const claudeEnd=anthropic([signed,'ok']);
    const fragments={...signed,fragments:['one','😀','two'],estimate:4};
    const unsigned={type:'thinking',thinking:'note'};
    for(const blocks of [[signed],[redacted],[signed,redacted,fragments,'ok'],['first',signed,'ok'],[fragments,tool],
      [signed,'one',tool,redacted,'two'],[tool,signed],[tool,fragments,'answer'],[unsigned,'ok']]) {
      cases.push(setup('anthropic',anthropic(blocks),claudeEnd,opts));
    }
    const note={text:'note',thought:true};
    const signature={text:'',thought:true,thoughtSignature:'c2ln'};
    for(const parts of [[thought],[note,signature],[thought,plain,call],[note,plain,note],[plain,thought,call],
      [thought,call,note,plain],[note,signature,plain,call],[note,call,thought],[plain,call,thought,plain],[thought,note,plain]]) {
      for(const split of [true,false]) cases.push(setup('gemini',events(google(parts,'STOP',undefined,split)),events(google([thought,plain])),opts));
    }
  }
  for(const provider of ['anthropic','gemini']) {
    const isClaude=provider==='anthropic';
    const failure=isClaude?{type:'error',error:{type:'invalid_request_error',message:'bad'}}:
      {error:{message:'failure',status:'INVALID_ARGUMENT',code:400}};
    const next=isClaude?anthropic([signed,'ok']):events(google([thought,plain]));
    for(const after of [[],[plain],[call]]) {
      const bad=isClaude?anthropicFrames([signed,...(after[0]===call?[tool]:after.length?['hi']:[])]).slice(0,-2):google([thought,...after]);
      if(!isClaude) delete bad[0].candidates[0].finishReason;
      for(const sendReasoning of [true,false]) {
        const input=setup(provider,events([...bad,failure]),next,{sendReasoning});
        input.first.attempts.push(next);
        cases.push(input);
      }
    }
  }
  await compare('replay-agent',cases,run,project);
}
