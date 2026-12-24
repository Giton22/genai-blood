import * as ai from 'ai';
import * as ui from 'ai/ui';
import assert from 'node:assert/strict';

export async function testResponses(compareAsync) {
  const events=[{type:'start'},{type:'text-delta',id:'a',delta:'hey 🌍\n"\\'},{type:'finish'}];
  const wire=[...events,null,false,0,1.5,1e-8,[],{},'\u0001'];
  const options=[[200,'',{}],[201,'Created',{'X-Custom':' test ','Cache-Control':'private'}],
    [202,'OK',{'Connection':'close','CONTENT-TYPE':'text/example'}],[204,'',{}],[400,'Bad\nvalue',{}],
    [200,'',{'wrong:name':'x'}],[200,'',{'x':'foo\nbar'}]];
  options.push([202,'Ok',[['X-Test','a'],['x-test','b']]], [201,'OK',{'X-Value':'\r\n ok \n'}],
    [200,'OK',{'X':'🌟'}], [200,'OK',[['x']]], [202,'OK',{'x':''}]);
  // A rejected Response constructor never consumes the SDK timer stream.
  // Exercise heartbeat opening only with valid headers and status.
  const cases=options.flatMap((opts,index)=>[
    [[],false,...opts],[events,false,...opts,index<3?60000:undefined],[wire,false,...opts],
    [[],true,...opts],[['hello','\n🌍'],true,...opts]
  ]);
  assert.deepEqual(ai.UI_MESSAGE_STREAM_HEADERS,ui.UI_MESSAGE_STREAM_HEADERS);
  await compareAsync('http-body',[...cases,...[0,2147483648].map(n=>[[],false,200,'',{},n])],
    async ([values,plain,status,statusText,headers,keepAliveMs])=>{
      const create=plain?ai.createTextStreamResponse:ai.createUIMessageStreamResponse;
      const stream=ReadableStream.from(values);
      let result;
      try {result=create({stream,status,statusText,headers,keepAliveMs});}
      catch {return null}
      const frames=await Array.fromAsync(result.body,bytes=>new TextDecoder().decode(bytes));
      if(!plain&&!keepAliveMs) {
        const transform=ReadableStream.from(values).pipeThrough(new ai.JsonToSseTransformStream());
        assert.deepEqual(frames,await Array.fromAsync(transform));
      }
      return [ui.UI_MESSAGE_STREAM_HEADERS,result.status,result.statusText,Object.fromEntries(result.headers),frames];
    });

  // Exercise the official helper using a host FileReader backed by real Node File bytes.
  class Files extends Array {}
  class Reader {
    async readAsDataURL(file) {
      const encoded=Buffer.from(await file.arrayBuffer()).toString('base64');
      this.onload({target:{result:'data:'+(file.type||'application/octet-stream')+';base64,'+encoded}});
    }
  }
  const old=[globalThis.FileList,globalThis.FileReader];
  try {
    globalThis.FileList=Files;
    globalThis.FileReader=Reader;
    for(const sdk of [ai,ui]) {
      await compareAsync('file-parts',[null,{},[],[['hi.txt','text/plain',[]]],
        [['🫛','',[0,1,255]],['a/b','image/png',[255,253,4,0]]]],async files=>{
        const list=Array.isArray(files)?Files.from(files,([name,type,bytes])=>new File([Uint8Array.from(bytes)],name,{type})):files;
        try {return await sdk.convertFileListToFileUIParts(list);}
        catch(error){return {...error,message:error.message};}
      });
    }
  } finally {
    for(const [i,key] of ['FileList','FileReader'].entries()) {
      if(old[i]===undefined) delete globalThis[key];
      else globalThis[key]=old[i];
    }
  }
}
