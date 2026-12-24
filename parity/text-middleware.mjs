import { MockLanguageModelV4 } from 'ai/test';
import assert from 'node:assert/strict';
import * as ai from 'ai';

const metadata = {demo:{key:'value'}};
const response = {id:'r',modelId:'fixture',headers:{a:'x'},timestamp:'2026-01-01T00:00:00Z'};
const request = {body:{input:'hello'}};
const finishReason = {unified:'stop',raw:'stop'};
const usage = {inputTokens:{total:1},outputTokens:{total:5}};
const passthrough = [
  {type:'tool-call',toolName:'run',toolCallId:'c',input:'{}'},
  {type:'tool-result',toolName:'run',toolCallId:'c',result:{ok:true}},
  {type:'source',sourceType:'url',id:'s',url:'https://example.invalid/'},
  {type:'file',mediaType:'image/png',data:'AA=='},
  {type:'custom',kind:'fixture.event',providerMetadata:metadata},
];

export async function testSimulation(compareAsync) {
  const cases = [];
  for (const envelope of [{},{request},{response},{request,response,providerMetadata:metadata}]) {
    const base = {...envelope,usage,finishReason,warnings:[{type:'other',message:'fixture'}]};
    cases.push({...base,content:[]},{...base,content:passthrough});
    for (const text of ['','hello','🌺']) for (const providerMetadata of [undefined,null,metadata]) {
      for (const citations of [undefined,null,[],[{id:'source-1'}]]) {
        const part = {type:'text',text,providerMetadata,citations};
        cases.push({...base,content:[part,...passthrough,{type:'reasoning',text,providerMetadata},part,
          {type:'text',text:'final'}]});
      }
    }
  }
  await compareAsync('simulation',cases,async result=>{
    let calls=0;
    const simulated = await ai.simulateStreamingMiddleware().wrapStream({
      doGenerate:async()=>{calls++;return result;},
      doStream:async()=>assert.fail('native streaming is not required'),
    });
    const stream = await Array.fromAsync(simulated.stream);
    assert.equal(calls,1);
    return {...simulated,stream};
  });
}

// A passthrough marker after every source part checks exactly when buffered
// material is released, as well as the final list of transformed parts.
const start = id=>({type:'text-start',id,providerMetadata:metadata});
const delta = (id,delta)=>({type:'text-delta',id,delta,providerMetadata:metadata});
const end = id=>({type:'text-end',id,citations:[{id:'one'}]});
const block = (id,pieces)=>[start(id),...pieces.map(piece=>delta(id,piece)),end(id)];
const marked = chunks=>chunks.flatMap((chunk,i)=>[chunk,{type:'raw',rawValue:{marker:i}}]);
const divide = text=>{
  const chars = Array.from(text);
  return [[text],chars,...chars.map((_,i)=>[chars.slice(0,i).join(''),chars.slice(i).join('')])];
};
function interleaved(a,b) {
  const events=[];
  for(let i=0;i<Math.max(a.length,b.length);i++) {
    if(a[i]) events.push(a[i]);
    if(b[i]) events.push(b[i]);
  }
  return events;
}
function streams(texts) {
  const values = texts.flatMap(text=>divide(text).map(pieces=>block('t',pieces)));
  for (const id of ['','__proto__','constructor','toString','t0']) {
    values.push(block(id,[]),[delta(id,'unmatched'),end(id)],
      [start(id),delta(id,'partial'),...passthrough],
      [start(id),start(id),delta(id,'ok'),end(id),end(id)],
      [...block(id,['a']),...block(id,['b'])],
      interleaved(block(id,Array.from(texts[0])),block('other',Array.from(texts[1]))));
  }
  return values;
}
function generated(texts) {
  const cases = [];
  for (const text of texts) for (const extra of [{},{structuredOutputText:text},{structuredOutputText:null}]) {
    const part = {type:'text',text,providerMetadata:metadata,citations:[{id:'one'}]};
    cases.push({content:[part,...passthrough,{type:'reasoning',text:'r'},part],request,response,finishReason,usage,...extra});
  }
  return cases;
}
async function expectedTransform({chunks,result},middleware) {
  if (result) return middleware.wrapGenerate({doGenerate:async()=>result});
  const transformed = await middleware.wrapStream({
    doStream:async()=>({stream:ReadableStream.from(marked(chunks)),request,response}),
  });
  assert.deepEqual(transformed.request,request);
  assert.deepEqual(transformed.response,response);
  return Array.fromAsync(transformed.stream);
}
export async function testJsonExtraction(compareAsync) {
  const texts = ['```json\n{"x":1}\n```','```\r\n🌺\n```','plain','', '  a  ', 'a\n`  ', 'a ``  ', 'b\n```  ',
    'a \n````  ', '```JSON\n{}\n```','```json{}\n```', '```\n\n  \n  x  ','```','`','``','`🌺',
    '\ufeff```json\n{}\n```\u00a0','\u2005a\u2028', '```json\t \r\n\t \n[1]\r\n```', '```json\n\n```'];
  const cases = [];
  for (const custom of [true,false]) {
    for (const chunks of streams(texts)) cases.push({custom,chunks});
    for (const result of generated(texts)) cases.push({custom,result});
  }
  await compareAsync('json-middleware',cases,input=>expectedTransform(input,
    ai.extractJsonMiddleware(input.custom ? {transform:text=>'['+text+']'} : {})));
}

async function expectedStream({pieces,transforms}) {
  const handlers = {reason:ai.extractReasoningMiddleware({tagName:'think'}),json:ai.extractJsonMiddleware(),custom:ai.extractJsonMiddleware({transform:t=>'['+t+']'})};
  const source = new MockLanguageModelV4({
    doStream:async()=>({stream:ReadableStream.from([
      {type:'stream-start',warnings:[]}, ...block('t0',pieces), {type:'finish',finishReason,usage},
    ])}),
  });
  const model = ai.wrapLanguageModel({model:source,middleware:transforms.toReversed().map(t=>handlers[t])});
  const result = ai.streamText({model,prompt:'Hello',onError:({error})=>{throw error;}});
  return {text:await result.text,reasoning:await result.reasoningText,finish:await result.finishReason};
}
export async function testTransformStream(compareAsync) {
  const cases = [];
  for (const text of ['```json\n{"ok":true}\n```','  🌺   ','```json{}','```\n\n```','```\n \n  42 \n```']) {
    for (const pieces of divide(text)) for (const transforms of [['json'],['custom'],['json','custom'],['custom','json']]) {
      cases.push({pieces,transforms});
    }
  }
  await compareAsync('transform-stream',cases,expectedStream);
  const tagged = [];
  for (const text of ['<think>note</think>```json\n{"x":1}\n```','a<think>x</think>b<think>y</think>c',
    '<think></think>','<think>🌻</think>','start<thi','<think>open','</think>ok']) {
    for (const pieces of divide(text)) for (const transforms of [['reason'],['reason','json'],['json','reason'],['reason','custom']]) {
      tagged.push({pieces,transforms});
    }
  }
  await compareAsync('transform-stream',tagged,expectedStream);
}

export async function testReasoningExtraction(compareAsync) {
  function expected(input) {
    try {
      return expectedTransform(input,ai.extractReasoningMiddleware(input));
    } catch (error) {
      return {name:error.name,message:error.message,parameter:error.parameter,value:error.value};
    }
  }
  await compareAsync('reasoning-middleware',[{opening:'',closing:'a'},{opening:'a',closing:''},{opening:'',closing:''}]
    .map(tagName=>({tagName,chunks:[]})),expected);
  for (const [tagName,separator] of [['think',undefined],[{opening:'[x]|',closing:'|[/x]'},' ~ '],
    [{opening:'🌺[',closing:']🌺'},''],['a.b*','\r\n'],[{opening:'ababa',closing:'bab'},'!']]) {
    const [a,b] = typeof tagName === 'string' ? ['<'+tagName+'>','</'+tagName+'>'] : [tagName.opening,tagName.closing];
    const texts = [a+'r'+b+'answer','a'+a+'x'+b+'b'+a+'y'+b+'c','', 'plain','\n🌺\n',a+b,b,a,
      a+'open',a+'r\n2'+b+a+'z'+b,'start'+a+b+a+b+'end',a+'abc'+b+a+b+'tail',b+a+'x'+b+'y',
      a+a+'z'+b+b,Array.from(a).slice(0,-1).join(''),a+'x'+Array.from(b).slice(0,-1).join('')];
    for (const startWithReasoning of [false,true]) {
      const options = {tagName,separator,startWithReasoning};
      const cases = [...streams(texts).map(chunks=>({...options,chunks})),
        ...generated(texts).map(result=>({...options,result}))];
      await compareAsync('reasoning-middleware',cases,expected);
    }
  }
}

export async function testTextStream(compareAsync) {
  const cases = [];
  const reset = {type:'reset-step'};
  const d = (id,text)=>({type:'text-delta',id,text});
  const ends = [[],[end('a')],[{type:'start-step'}],[{type:'finish-step'}],[reset]];
  const ignore = [{type:'reasoning-delta',id:'a',text:'private'},...passthrough,{type:'ping'},{type:'error',error:'failure'}];
  cases.push([],ignore);
  for (const id of ['a','__proto__','constructor','']) {
    for (const original of ['','ab','🌺','e\u0301','one two']) {
      const first = [start(id),d(id,original),end(id),reset,start(id)];
      for (const chunks of [[],[original],Array.from(original),[''],['a'],['b','c'],['🌺'],['','ab'],
        [original+'!'],[original,'!'],[original,reset,original]]) {
        const events = chunks.map(c=>typeof c==='string' ? d(id,c) : c);
        cases.push([...first,...events,...ignore,end(id),d(id,'tail')]);
      }
    }
  }
  for (const terminal of ends) for (const replay of ['ab','a','aa','abc','🌺','']) {
    const initial = [d('a','a'),d('b','one'),d('a','b'),d('c','three'),reset];
    const pending = [d('c','t'),d('b','o'),d('d','live'),d('a',replay)];
    cases.push([...initial,...pending,...terminal],
      [...initial,...pending,...terminal,d('a','b'),d('c','hree'),end('b')],
      [...initial,...pending,...terminal,reset,...pending]);
  }
  // An unrelated one-shot id distinguishes immediate output from delayed flushes.
  const inputs = cases.map(parts=>parts.flatMap((p,i)=>[p,d('marker-'+i,'@'+i)]));
  await compareAsync('text-stream',inputs,parts=>Array.fromAsync(ai.toTextStream({stream:ReadableStream.from(parts)})));
}
