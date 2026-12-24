import * as ai from 'ai';
import * as ui from 'ai/ui';
import assert from 'node:assert/strict';

async function expected(sdk,input) {
  const {api,baseBody,baseHeaders,credentials,headers,body,metadata,messages=[],id:chatId='test',
    messageId,trigger='submit-message',reconnect,text,prepared,status=200,present=true,errorBody=''}=input;
  const order=[];
  const resolve=(label,value)=>async()=>{order.push(label);return value;};
  let trace;
  const fetch=async (url,options)=>{
    order.push('fetch');
    trace={url:url.startsWith('{')?JSON.parse(url):url,method:options.method,credentials:options.credentials,
      body:options.body?JSON.parse(options.body):undefined,
      headers:[...new Headers(options.headers)].map(([k,v])=>k+': '+v)};
    const empty=!present||[204,205,304].includes(status);
    return new Response(empty?null:status>=300?errorBody:'',{status});
  };
  const prepare=async context=>{
    order.push('prepare');
    if(prepared==='echo') return reconnect?{api:JSON.stringify(context)}:{body:context};
    return prepared;
  };
  const Transport=text?sdk.TextStreamChatTransport:sdk.DefaultChatTransport;
  const transport=new Transport({api,fetch,body:resolve('body',baseBody),headers:resolve('headers',baseHeaders),
    credentials:resolve('credentials',credentials),resumeStreamIsReplay:input.replay,
    prepareSendMessagesRequest:prepare,prepareReconnectToStreamRequest:prepare});
  const options={chatId,body,headers,metadata,messages,messageId,trigger};
  try {
    const stream=reconnect?await transport.reconnectToStream(options):await transport.sendMessages(options);
    if(stream) await Array.fromAsync(stream);
    assert.deepEqual(order,['body','headers','credentials','prepare','fetch']);
    return {...trace,active:stream!==null,replay:transport.resumeStreamIsReplay};
  } catch (error) {
    if(!['AI_APICallError','AI_EmptyResponseBodyError','AI_InvalidArgumentError'].includes(error.name)) throw error;
    assert.equal(error.requestBodyValues,undefined);
    return {...error,message:error.message};
  }
}

export async function testChatFetch(compareAsync) {
  const cases=[];
  const base={api:'/chat/?mode=fast#here',baseHeaders:{'X-a':' first ','X-test':'T',skip:null},
    headers:[['X-A','second'],['x-a','last'],['X-b','  three  ']],baseBody:{old:true,data:{one:1},messageId:'stale'},
    body:{data:{two:2},id:'stale'},credentials:'same-origin',metadata:{source:'test'},messages:[
      {role:'user',id:'u',parts:[{type:'text',text:'private message'}]}]};
  for(const text of [false,true]) for(const reconnect of [false,true]) {
    const variants=[{},base,{...base,replay:false,trigger:'regenerate-message',messageId:'u',metadata:null},
      {...base,headers:{'Content-Type':'application/x-test'},credentials:'include',baseHeaders:null}];
    for(const settings of variants) for(const id of ['id/🌻','..','.','a?b#c']) {
      for(const prepared of [undefined,'echo',{body:{custom:true},headers:{}},
        {api:'/alternate',credentials:'omit',headers:[['X-replace','1'],['x-replace','2']],body:{}}]) {
        cases.push({...settings,id,text,reconnect,prepared});
      }
    }
    for(const status of [200,201,204,205,301,304,400,401,404,408,409,429,500,503]) {
      for(const errorBody of ['','not available','雪']) for(const prepared of [undefined,{api:'/custom',body:{}}]) {
        cases.push({...base,text,reconnect,status,errorBody,prepared});
      }
    }
    cases.push({...base,text,reconnect,present:false},{...base,text,reconnect,present:false,status:404,errorBody:'unreadable'});
  }
  for(const sdk of [ai,ui]) await compareAsync('chat-fetch',cases,input=>expected(sdk,input));
}
