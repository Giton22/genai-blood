import assert from 'node:assert/strict';
import * as ai from 'ai';
import {resolveProviderReference,loadApiKey,loadSetting} from '@ai-sdk/provider-utils';

export async function testInputs(compareAsync) {
  const cases=[...['key','setting'].flatMap(kind=>[null,'','explicit',false,{}].map(value=>[kind,value])),
    ...[{}, {a:'hello',b:'other'}, {a:''}].flatMap(ref=>['a','missing'].map(k=>['ref',ref,k])),
    ['version','v1'],['embed',1],['embed',2],
    ...[2,3,4].flatMap(limit=>[200,401,500].flatMap(status=>[null,3,5].map(length=>['download',limit,status,length])))];
  await compareAsync('inputs',cases,async ([kind,value,option,length])=>{
    const params={description:'Demo',environmentVariableName:'GENAI_BLOOD_FIXTURE_UNSET'};
    const model={provider:'demo',modelId:'test'};
    try {
      if(kind==='key') return loadApiKey({...params,apiKey:value});
      if(kind==='setting') return loadSetting({...params,settingName:'region',settingValue:value});
      if(kind==='ref') return resolveProviderReference({reference:value,provider:option});
      if(kind==='version') throw new ai.UnsupportedModelVersionError({...model,version:value});
      if(kind==='embed'){
        if(value>=2) return true;
        throw new ai.TooManyEmbeddingValuesForCallError({...model,values:['a','b'],maxEmbeddingsPerCall:value});
      }
      const download=ai.createDownload({maxBytes:value,fetch:async url=>{
        assert.equal(String(url),'https://example.com/fixture');
        const headers={'content-type':'application/octet-stream'};
        if(length!=null) headers['content-length']=String(length);
        return new Response(Uint8Array.of(0,1,255),{headers,status:option,statusText:'status'});
      }});
      const [skip,result]=await download([
        {url:new URL('https://example.com/pass'),isUrlSupportedByModel:true},
        {url:new URL('https://example.com/fixture'),isUrlSupportedByModel:false}]);
      assert.equal(skip,null);
      return {...result,data:Array.from(result.data)};
    } catch(error) {
      assert(ai.AISDKError.isInstance(error));
      return {...error,message:error.message};
    }
  });
}
