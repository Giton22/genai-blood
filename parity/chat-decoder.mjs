import * as ai from 'ai';
import * as ui from 'ai/ui';

const extensions = {extra:42,providerMetadata:{x:{test:true}}};
const url = {type:'source',sourceType:'url',id:'s',url:'https://example.invalid/',...extensions};
const document = {type:'source',sourceType:'document',id:'d',mediaType:'text/plain',title:'Doc',...extensions};
const running = {type:'tool-result',toolCallId:'c',toolName:'run',extra:true,providerOptions:{a:{test:true}},
  output:{type:'text',value:'running',extra:false}};
export const nestedCases = [
  ...[url,document].flatMap(source=>[{}, {startIndex:0,endIndex:1,citedText:'x'}, {endIndex:2}].map(fields=>({
    type:'text-end',id:'a',...extensions,citations:[{source,extra:'strip',...fields},{source:url}],
  }))),
  ...[[],[running],[running,running]].map(runningToolResults=>({
    type:'finish-step',runningToolResults,lateToolCallIds:['c'],...extensions,
  })),
];

const bytes = s=>Array.from(Buffer.from(s));
function splits(data,all) {
  const cases = [[data],data.map(byte=>[byte])];
  for(let i=0;i<data.length;i+=all ? 1 : 17) cases.push([data.slice(0,i),[],data.slice(i)]);
  return cases;
}

async function expected(sdk,{chunks,text}) {
  const Transport = text ? sdk.TextStreamChatTransport : sdk.DefaultChatTransport;
  const transport = new Transport({
    fetch:async()=>new Response(ReadableStream.from(chunks.map(chunk=>Uint8Array.from(chunk)))),
  });
  const result=[];
  const stream=await transport.sendMessages({chatId:'test',trigger:'submit-message',messages:[]});
  try {
    for await(const part of stream) result.push(part);
  } catch(error) {
    if(error.name==='AI_TypeValidationError') result.push(error.name,error.value);
    else if(error.name==='AI_JSONParseError') result.push({...error,message:error.message});
    else throw error;
  }
  return result;
}

export async function testChatDecoder(compareAsync) {
  const event = data=>'data: '+JSON.stringify(data)+'\n\n';
  const first = event({type:'start',messageId:'m'});
  const last = event({type:'finish'});
  const payloads = [bytes(first+'data: [DONE]\n\n'+last),bytes('data: {"type":"start"}\r\r'),
    bytes('\ufeff'+first+last),bytes(first+'data: {\n\n'+last),bytes(first+'data: {"__proto__":{}}\n\n'),
    bytes('data: {"type":"start"}\r\rdata: {"type":"start-step"}\r\r\n'),
    ...[null,{},'bad',{type:'text-delta',id:'t'},{type:'unknown'},...nestedCases,
      {type:'data-x',data:null,extra:'retained'},{type:'finish-step',runningToolResults:[{}]},
      {type:'text-end',id:'x',citations:[{source:url,startIndex:-1}]}].map(chunk=>bytes(first+event(chunk)+last))];
  const cases = [{chunks:[]},{chunks:[],text:true}];
  for(const data of payloads) for(const chunks of splits(data,false)) cases.push({chunks});
  for(const input of [[],bytes('\ufeffHi 🌺!'),bytes('a\ufeffb'),[239],[239,187],[240,159,146],
    [128,191],[192,175],[224,128,128],[237,160,128],[226,130,65],[244,144,128,128],[255,32,97],[0,9,13,10]]) {
    for(const chunks of splits(input,true)) cases.push({chunks,text:true});
    const eventBytes = [...bytes('data: {"type":"text-delta","id":"a","delta":"'),...input,...bytes('"}\n\n')];
    for(const chunks of splits(eventBytes,true)) cases.push({chunks});
  }
  for(const sdk of [ai,ui]) await compareAsync('chat-decoder',cases,input=>expected(sdk,input));
}
