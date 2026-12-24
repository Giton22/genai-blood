import * as ai from 'ai';
import * as ui from 'ai/ui';

const data = [{type:'start'},{type:'text-start',id:'t'},{type:'text-delta',id:'t',delta:'Hi 🌍'},
  {type:'text-delta',id:'t',delta:'!'}, {type:'text-end',id:'t'},{type:'finish'}]
  .map(part=>'data: '+JSON.stringify(part)+'\r\n\r\n').join('')+'data: [DONE]\n\n';
const messages=[{id:'m',role:'user',parts:[{type:'text',text:'Hi'}]}];

export async function testHttp(compareAsync) {
  const cases=['send','reconnect','completion'].flatMap(op=>[true,false].flatMap(text=>
    ['/chat','/chat/','https://example.invalid/chat/?q=1#test'].flatMap(api=>
      [{id:'abc'},{id:"a/🌏!*'()",trigger:'regenerate-message',messageId:'m'}].map(fields=>({
        op,text,api,messages,...fields,baseBody:{extra:1,nested:{a:1},messageId:'old'},
        baseHeaders:{'X-a':'first','X-b':'keep'},headers:{'X-A':'last'},body:{nested:{b:2}},
        response:text?'\uFEFFHi 🌍!':data,
      })))));
  for(const sdk of [ai,ui]) {
    await compareAsync('chat-http',cases,async input=>{
      const {api,baseBody,baseHeaders,id:chatId,trigger='submit-message',messageId,body,headers,op,text}=input;
      let trace;
      const fetch=async (url,options)=>{
        const headers=[...new Headers(options.headers)].filter(([k])=>k!=='user-agent').map(([k,v])=>k+': '+v);
        trace={url,headers,body:options.body?JSON.parse(options.body):undefined};
        const bytes=new TextEncoder().encode(input.response);
        return new Response(ReadableStream.from(Array.from(bytes,b=>Uint8Array.of(b))));
      };
      if (op==='completion') {
        const noop=()=>{};
        const result=await sdk.callCompletionApi({api,fetch,prompt:'example',body:baseBody,headers:baseHeaders,
          streamProtocol:text?'text':'data',setCompletion:noop,setLoading:noop,setError:noop,setAbortController:noop});
        return {...trace,result};
      }
      const Transport=text?sdk.TextStreamChatTransport:sdk.DefaultChatTransport;
      const client=new Transport({api,body:baseBody,headers:baseHeaders,fetch});
      const options={chatId,trigger,messageId,messages,body,headers};
      const response=op==='send'?await client.sendMessages(options):await client.reconnectToStream(options);
      return {...trace,result:await Array.fromAsync(response)};
    });
  }
}
