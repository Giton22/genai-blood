import { test } from 'node:test';
import assert from 'node:assert/strict';
import { catalog } from './fixture.mjs';
import { execute, Unsupported } from '../sdk.mjs';
const request = (operation,input) => execute({operation,input,provider:'fixture',model:'test'},catalog);
const file = {data:'AP8BAg==',mediaType:'audio/pcm;rate=24000',filename:'file.bin'};

test('embedding order and relevance scores', async () => {
  assert.deepEqual(await request('embed',{values:['abc','x']}),[[3,1],[1,1]]);
  assert.deepEqual(await request('rerank',{documents:['a','b'],query:'b',topN:1}),[{index:1,score:0.75}]);
});
test('binary transport preserves opaque fixture bytes',async () => {
  assert.equal((await request('image',{prompt:'test'})).data,file.data);
  assert.equal((await request('speech',{text:'test'})).data,file.data);
  assert.equal(await request('transcribe',file),'transcript');
  assert.equal(await request('translate',{...file,targetLanguage:'fr'}),'bonjour');
});
test('uploads and unsupported operations',async () => {
  assert.equal((await request('file',file)).byteSize,4);
  assert.equal((await request('skill',{files:[{path:'SKILL.md',data:file.data}]})).path,'SKILL.md');
  await assert.rejects(request('unknown',{}),Unsupported);
});
