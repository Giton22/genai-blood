// Random requests and response bytes for the HTTP chat transports. The body is
// compared as text, so the order of its keys counts.
import * as ai from 'ai';

const random = seed => () => {
  seed = (seed+0x6D2B79F5)|0;
  let t = Math.imul(seed^(seed>>>15),1|seed);
  t = (t+Math.imul(t^(t>>>7),61|t))^t;
  return ((t^(t>>>14))>>>0)/4294967296;
};
const tools = seed => {
  const next = random(seed), pick = list => list[Math.floor(next()*list.length)], chance = odds => next() < odds;
  return {next,pick,chance,maybe:(odds,fields)=>chance(odds) ? fields : {},many:(max,make)=>Array.from({length:Math.floor(next()*(max+1))},make)};
};

function requestCases(count) {
  const {next,pick,chance,maybe,many} = tools(51);
  const text = () => many(5,()=>pick(['a','Z','9','-','_','.','!','~','*',"'",'(',')','/','\\','?','#','%','%2e','&','=','+',' ','é','🌻','\u0001','"',':','@'])).join('');
  const scalar = () => pick(['x','',' é ',0,-1.5,1e21,1e-7,true,false,null]);
  const value = () => pick([scalar,scalar,()=>({b:scalar(),a:[scalar(),{}]}),()=>[scalar(),[]]])();
  const record = () => Object.fromEntries(many(5,()=>[pick(['a','b','c','10','2','01','4294967295','id','messages','trigger','messageId','toString','é']),value()]));
  const body = () => pick([record,record,record,()=>many(3,value),()=>'zé',()=>null,()=>7])();
  const name = () => pick(['X-A','x-a','X-B','Content-Type','content-type','ACCEPT','7','authorization-x','toString']);
  const field = () => pick(['one',' two\t','a, b','',0,12.5,Number(((chance(0.5) ? 1 : -1)*(next()+0.01)*10**Math.floor(next()*(chance(0.8) ? 34 : 318)-10)).toPrecision(1+Math.floor(next()*17))) || 1,pick([1e21,1e20,123456789012345680000,1.5e300,1e-6,1e-7,5e-324,-2.5e-9,0.1+0.2,9007199254740993,1.7976931348623157e308]),true,null,['l',['m',null]],{o:1}]);
  const headers = () => pick([()=>Object.fromEntries(many(4,()=>[name(),field()])),()=>many(4,()=>[name(),field(),...(chance(0.1) ? ['third'] : [])]),()=>null])();
  const user = id => ({id,role:'user',parts:[{type:'text',text:text()}],...maybe(0.3,{metadata:record()})});
  return Array.from({length:count},()=>{
    const status = pick([200,200,200,200,201,204,205,226,299,300,304,400,404,429,500,599]);
    return {what:'audit-fetch',raw:true,id:pick([text(),text(),'chat','.','..','...']),text:chance(0.3),reconnect:chance(0.5),status,present:chance(0.9),
      ...maybe(0.8,{api:pick(['','/chat','/chat/','/a//','?q=/x','#/y?z','/c?a=1#b?c','/c#b?c/','https://h.invalid','https://h.invalid/?u=http://x/','/é b/'])}),
      ...maybe(0.7,{baseBody:body()}),...maybe(0.7,{body:body()}),...maybe(0.7,{baseHeaders:headers()}),...maybe(0.7,{headers:headers()}),...maybe(0.4,{credentials:pick(['include','omit','same-origin',''])}),
      ...maybe(0.4,{metadata:value()}),...maybe(0.5,{messageId:text()}),...maybe(0.5,{trigger:'regenerate-message'}),...maybe(0.3,{replay:chance(0.5)}),messages:many(2,()=>user(text())),
      ...maybe(0.6,{prepared:chance(0.3) ? 'echo' : {...maybe(0.4,{api:pick(['/other','',null])}),...maybe(0.5,{headers:headers()}),...maybe(0.5,{body:value()}),...maybe(0.3,{credentials:pick(['omit',null])})}}),
      errorBody:pick(['','gone','{"error":"é"}',' \n','雪'])};
  });
}

async function sdkRequest(input) {
  let sent;
  const prepare = async context => input.prepared === 'echo' ? (input.reconnect ? {api:JSON.stringify(context)} : {body:context}) : input.prepared;
  const transport = new (input.text ? ai.TextStreamChatTransport : ai.DefaultChatTransport)({api:input.api,body:async()=>input.baseBody,headers:()=>input.baseHeaders,credentials:async()=>input.credentials,
    resumeStreamIsReplay:input.replay,prepareSendMessagesRequest:prepare,prepareReconnectToStreamRequest:prepare,
    fetch:async(url,options)=>{
      sent = {url:url.startsWith('{') ? JSON.parse(url) : url,method:options.method,credentials:options.credentials,headers:[...new Headers(options.headers)].map(([k,v])=>k+': '+v),
        ...(options.body === undefined ? {} : {body:JSON.parse(options.body),raw:options.body})};
      const empty = !input.present || [204,205,304].includes(input.status);
      return new Response(empty ? null : input.status >= 300 ? input.errorBody : '',{status:input.status});
    }});
  const options = {chatId:input.id,body:input.body,headers:input.headers,metadata:input.metadata,messages:input.messages,messageId:input.messageId,trigger:input.trigger ?? 'submit-message'};
  try {
    const stream = await (input.reconnect ? transport.reconnectToStream(options) : transport.sendMessages(options));
    if (stream) await Array.fromAsync(stream);
    return {...sent,active:stream !== null,replay:transport.resumeStreamIsReplay};
  } catch (error) {
    if (!['AI_APICallError','AI_EmptyResponseBodyError','AI_InvalidArgumentError'].includes(error.name)) throw error;
    return {...error,message:error.message};
  }
}

function streamCases(count) {
  const {next,pick,chance,many} = tools(52);
  const chunk = () => pick([{type:'start'},{type:'start',messageId:'m',messageMetadata:{a:[1]}},{type:'start-step'},{type:'text-start',id:'t'},{type:'text-delta',id:'t',delta:pick(['Hi','',' é🌻','\u2028\n"'])},{type:'text-end',id:'t'},
    {type:'data-x',data:{b:1,a:null},extra:1},{type:'tool-input-available',toolCallId:'c',toolName:'run',input:{x:1e2}},{type:'error',errorText:'bad'},{type:'finish',finishReason:'stop'},
    ...(chance(0.08) ? [{type:'later'},{type:'text-delta',id:'t'},null,7,[],'text',{type:'finish',finishReason:'other-reason'}] : [])]);
  const json = () => { const text = JSON.stringify(chunk()); return chance(0.05) ? pick([text.slice(0,Math.floor(next()*text.length)),text+'}',text.replace('"',"'"),'','{"type":"start",}','{"type":"start"} x','\u00a0'+text,'NaN','[1,]','{"a":01}','"\\x"','tru']) : text; };
  const event = end => {
    if (chance(0.06)) return [pick(['data: [DONE]','data:[DONE]','data: [DONE] ','data:  [DONE]','data','data:']),''].map(line=>line+end).join('');
    const text = json(), lines = [];
    if (chance(0.1)) lines.push(pick([': note',':','event: ping','id: 4','id: a\0b','retry: 5','retry: x','other: 1','other',' data: {}','DATA: {}']));
    // A payload can cover several data lines when it splits between tokens.
    const cut = text.indexOf(',"');
    if (cut > 0 && chance(0.1)) lines.push('data: '+text.slice(0,cut+1),'data:'+text.slice(cut+1)); else lines.push((chance(0.8) ? 'data: ' : 'data:')+text);
    return [...lines,''].map(line=>line+end).join('');
  };
  return Array.from({length:count},()=>{
    // Node drops a byte order mark inside the text for some splits, so it is only at the start.
    const text = chance(0.25), end = pick(['\n','\n','\n','\r\n','\r']);
    let body = Buffer.from(text ? (chance(0.2) ? '\ufeff' : '')+many(6,()=>pick(['a','é','🌻','\r\n','\0'])).join('') : (chance(0.1) ? '\ufeff' : '')+many(7,()=>event(chance(0.05) ? '\n' : end)).join(''));
    if (chance(0.15)) body = body.subarray(0,Math.floor(next()*body.length));
    const bytes = [...body];
    if (chance(0.05)) bytes.splice(Math.floor(next()*(bytes.length+1)),chance(0.5) ? 1 : 0,pick([0xff,0xc3,0xf0,0x80,0xed]));
    const chunks = [], size = pick([1,2,5,30,1000]);
    for (let at=0;at<bytes.length;) { const end = at+1+Math.floor(next()*size); chunks.push(bytes.slice(at,end)); at = end; if (chance(0.05)) chunks.push([]); }
    return {chunks,text};
  });
}

async function sdkStream({chunks,text}) {
  const transport = new (text ? ai.TextStreamChatTransport : ai.DefaultChatTransport)({fetch:async()=>new Response(ReadableStream.from(chunks.map(chunk=>Uint8Array.from(chunk))))});
  const result = [];
  try { for await (const part of await transport.sendMessages({chatId:'test',trigger:'submit-message',messages:[]})) result.push(part); }
  catch (error) {
    // Zod's text has no equivalent. The value that it refused is compared.
    if (error.name === 'AI_TypeValidationError') result.push(error.name,error.value);
    else if (error.name === 'AI_JSONParseError') result.push({...error,message:error.message});
    else throw error;
  }
  return result;
}

export async function testUITransportAudit(compareAsync) {
  await compareAsync('chat-fetch',requestCases(4000),sdkRequest);
  const streams = streamCases(4000);
  for (let at=0;at<streams.length;at+=2000) await compareAsync('chat-decoder',streams.slice(at,at+2000),sdkStream);
  // The event parser also drops the bytes of a byte order mark that were read as Latin-1, once and only at the start.
  const mark = '\u00ef\u00bb\u00bf', start = 'data: {"type":"start"}\n\n', step = 'data: {"type":"start-step"}\n\n';
  const marked = [mark+start,mark+start+step,mark+mark+start+step,'\ufeff'+mark+start+step,mark+'\ufeff'+start+step,start+mark+step,'\n'+mark+start+step,mark.slice(0,2)+start+step,mark,mark+': note\n'+start,mark+'\r\n'+start];
  await compareAsync('chat-decoder',marked.flatMap(body=>[false,true].flatMap(text=>[1,2,7,1000].map(size=>{
    const bytes = [...Buffer.from(body)];
    return {text,chunks:Array.from({length:Math.ceil(bytes.length/size)},(_,at)=>bytes.slice(at*size,(at+1)*size))};
  }))),sdkStream);
}
