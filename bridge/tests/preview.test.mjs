import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { WebSocketServer } from 'ws';
import { createGateway } from '@ai-sdk/gateway';
import * as mocks from 'ai/test';
import { execute } from '../sdk.mjs';

const run = (api,operation,input) => execute({
  provider:'fixture',model:'openai/gpt-4.1-mini',operation,input,
}, new Map([['fixture',api]]), AbortSignal.timeout(5000));

test('Gateway sends a V4 model request through its official client', async () => {
  let calls = 0;
  const gateway = createGateway({apiKey:'synthetic',baseURL:'https://mock.invalid/v4/ai',
    fetch:async (url, init) => {
      calls++;
      assert.equal(url,'https://mock.invalid/v4/ai/language-model');
      assert.equal(new Headers(init.headers).get('authorization'),'Bearer synthetic');
      assert.equal(JSON.parse(init.body).prompt[0].content[0].text,'hi');
      return Response.json({content:[{type:'text',text:'ok'}],warnings:[],
        finishReason:{unified:'stop',raw:'stop'},usage:{inputTokens:{total:1},outputTokens:{total:2}}});
    }});
  const reply = await run(gateway,'text',{messages:[{role:'user',content:'hi'}]});
  assert.equal(reply.text,'ok');
  assert.equal(calls,1);
});

test('preview decisions, evaluation and extraction produce typed answers',async () => {
  const decision = () => new mocks.Experimental_DecisionMockModelV4({
    doDecide:async () => ({answers:{ok:{type:'boolean',probability:1}},warnings:[]})});
  const api = {decisionModel:decision,evaluationModel:decision,
    extractionModel:() => new mocks.Experimental_ExtractionMockModelV4({
      doExtract:async () => ({answers:{name:{type:'text',value:'Ada'}},warnings:[]})})};
  for (const operation of ['decision','evaluation']) {
    const result = await run(api,operation,{state:'Ready',questions:{ok:{type:'boolean',instructions:'Ready?'}}});
    assert.equal(result.answers.ok.probability,1);
  }
  const result = await run(api,'extraction',{state:'Ada',fields:{name:{type:'text',instructions:'name'}}});
  assert.equal(result.answers.name.value,'Ada');
});

test('video worker preserves opaque binary fixtures and passes the audio choice on',async () => {
  const audio = [];
  const api = {videoModel:() => new mocks.MockVideoModelV4({
    doGenerate:async args => {
      audio.push(args.generateAudio);
      return {videos:[{type:'binary',data:Uint8Array.of(0,255),mediaType:'video/mp4'}],
        warnings:[],response:{timestamp:new Date(),modelId:'fixture'}};
    },
    doStart:async () => ({operation:{id:'video1'},warnings:[]}),
    doStatus:async ({operation}) => ({status:'pending',operation}),
  })};
  assert.equal((await run(api,'video',{prompt:'fixture'})).data,'AP8=');
  for (const generateAudio of [false,true]) await run(api,'video',{prompt:'fixture',generateAudio});
  // Without a choice the provider decides, as in the SDK.
  assert.deepEqual(audio,[undefined,false,true]);
  const started = await run(api,'video-start',{prompt:'fixture'});
  const status = await run(api,'video-status',{operation:started.operation});
  assert.equal(status.status,'pending');
});

test('batch lifecycle retains provider and job ID',async () => {
  const api = {experimental_batch:() => ({
    provider:'fixture.batch',supportedUrls:{},
    doStartBatch:async ({requests}) => {
      assert.equal(requests[0].id,'row-1');
      return {batchId:'job-1',status:'pending',warnings:[]};
    },
    doGetBatchStatus:async ({batchId}) => {
      assert.equal(batchId,'job-1');
      return {status:'completed'};
    },
    doListBatches:async () => ({batches:[{batchId:'job-1',status:'completed'}]}),
    doGetBatchResults:async () => mocks.convertArrayToReadableStream([]),
    doCancelBatch:async () => ({status:'cancelled'}),
  })};
  const batch = await run(api,'batch-start',{requests:[{type:'text',id:'row-1',model:'demo',prompt:'hi'}]});
  assert.equal(batch.id,'job-1');
  assert.equal((await run(api,'batch-status',{batch})).status,'completed');
  assert.equal((await run(api,'batch-list',{})).batches[0].id,'job-1');
  assert.deepEqual(await run(api,'batch-results',{batch}),[]);
  assert.equal((await run(api,'batch-cancel',{batch})).status,'cancelled');
});

test('real-time client connects, receives its terminal event and closes',async () => {
  const server = new WebSocketServer({host:'127.0.0.1',port:0});
  await once(server,'listening');
  try {
    const url = 'ws://127.0.0.1:' + server.address().port;
    server.on('connection', socket => socket.on('message', raw => {
      socket.send(JSON.stringify({type:'done',value:JSON.parse(raw).type}));
    }));
    const provider = {experimental_realtime:() => ({
      getServerWebSocketConfig:async () => ({url}),serializeClientEvent:e=>e,parseServerEvent:e=>e,
    })};
    const events = await run(provider,'realtime',{events:[{type:'ping'}],until:'done',sessionConfig:false});
    assert.deepEqual(events,[{type:'done',value:'ping'}]);
  } finally {
    for (const client of server.clients) client.terminate();
    server.close();
  }
});
