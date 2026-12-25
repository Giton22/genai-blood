import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { streamText } from 'ai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';

const frame = (text, finish_reason = null) =>
  'data: ' + JSON.stringify({choices:[{index:0, delta:{content:text}, finish_reason}]}) + '\r\n\r\n';
const first = frame('🌍');
const final = frame('!', 'stop') + 'data: [DONE]\n\n';
const headers = {'Content-Type':'text/event-stream'};
// Larger than the 16 MiB that Blood once allowed. The SDK has no limit.
const padding = 'x'.repeat(18*2**20);
const modelId = 'gpt-4.1-mini';
const prompt = 'Hello';

export async function testStream(cwd, runner) {
  await testBinary(cwd, runner);
  await testCheckedRetries(cwd,runner);
  let sdkRequest, reply=first+final;
  const provider = createOpenAICompatible({name:'demo', apiKey:'synthetic',
    baseURL:'http://127.0.0.1/v1', fetch:async (url, init) => {
      sdkRequest = JSON.parse(init.body);
      return new Response(reply, {headers});
    }});
  const sdk = streamText({model:provider(modelId), prompt, maxRetries:0, maxOutputTokens:1024});
  const deltas = [];
  for await (const delta of sdk.textStream) deltas.push(delta);
  assert.deepEqual(deltas, ['🌍','!']);

  async function scenario(mode, expected, count, error) {
    const attempts = [];
    let release, firstBeforeEnd = false;
    const closed = [];
    const server = createServer(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      attempts.push({path:req.url, auth:req.headers.authorization,
        body:JSON.parse(Buffer.concat(chunks).toString())});
      closed.push(new Promise(resolve => res.on('close', resolve)));
      if ((mode === 'retry' || mode.startsWith('buffered')) && attempts.length === 1) {
        res.writeHead(429).end('busy');
      } else if (mode === 'responses-grace') {
        const sse = value => 'data: '+JSON.stringify(value)+'\n\n';
        res.writeHead(200,headers);
        res.write(sse({type:'response.in_progress',response:{id:'r',model:'returned',created_at:123}}));
        release = () => {
          firstBeforeEnd = true;
          res.end(sse({type:'error',sequence_number:1,code:'invalid_request_error',message:'failure',param:null}));
        };
      } else if (mode === 'unauthorized') {
        res.writeHead(401).end('private');
      } else if (mode.startsWith('buffered')) {
        res.end(JSON.stringify({...(mode==='buffered-large'&&{padding}),choices:[{message:{content:'ok'},finish_reason:'stop'}]}));
      } else {
        res.writeHead(200,headers);
        res.flushHeaders();
        if (mode === 'timeout') return;
        const bytes = Buffer.from(first);
        const cut = bytes.indexOf(Buffer.from('🌍')) + 1;
        res.write(bytes.subarray(0,cut));
        setTimeout(() => res.write(bytes.subarray(cut)), 15);
        if (mode === 'success' || mode === 'retry') {
          // Deliberately withhold the next frame until the application emits stdout.
          release = () => { firstBeforeEnd = true; res.end(final); };
        } else if (mode.startsWith('recover')) {
          setTimeout(() => res.end(reply.slice(first.length)), 50);
        } else if (mode === 'truncated') {
          setTimeout(() => res.end(), 50);
        }
        // Keep the response open on cancel, callback failure and idle timeout.
      }
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const base = 'http://127.0.0.1:' + server.address().port + '/v1';
    const child = spawn(runner, [base, mode], {cwd, timeout:20000, windowsHide:true,
      env:{...process.env, NO_PROXY:'127.0.0.1', no_proxy:'127.0.0.1'}});
    let stdout = '', stderr = '';
    child.stdout.setEncoding('utf8').on('data', data => {
      stdout += data;
      if (stdout === (mode === 'responses-grace' ? 'accepted' : deltas[0]) && release) {
        release();
        release = null;
      }
    });
    child.stderr.setEncoding('utf8').on('data', data => { stderr += data; });
    try {
      const [code] = await once(child, 'close');
      assert.equal(code, error ? 1 : 0, mode + ' ' + stderr);
      assert.equal(stdout, expected, mode + ' ' + stderr);
      if (error) assert.match(stderr, error, mode);
      assert.equal(attempts.length, count, mode);
      for (const a of attempts) {
        assert.equal(a.auth,'Bearer synthetic');
        if (mode === 'responses-grace') {
          assert.equal(a.path,'/v1/responses');
          assert.equal(a.body.stream,true);
          continue;
        }
        assert.equal(a.path,'/v1/chat/completions');
        const body = {...sdkRequest};
        if (mode.startsWith('buffered')) delete body.stream;
        assert.deepEqual(a.body, body);
      }
      if (!error && !mode.startsWith('buffered') && !mode.startsWith('recover')) assert.ok(firstBeforeEnd);
      // Child exit and the socket close notification can arrive in either order.
      await Promise.race([
        Promise.all(closed),
        new Promise((_, reject) => setTimeout(() => reject(
          new Error(mode + ' socket still open')), 1000).unref()),
      ]);
      console.log(mode, 'passed, attempts', count);
    } finally {
      server.closeAllConnections();
      server.close();
    }
  }

  const text = deltas.join('');
  await scenario('success', text + '\n' + text, 1);
  await scenario('retry', text + '\n' + text, 2);
  await scenario('buffered', 'ok', 2);
  await scenario('buffered-large', 'ok', 2);
  await scenario('responses-grace', 'acceptedAI_StreamProviderError\n', 1);
  await scenario('unauthorized', '', 1, /401/);
  await scenario('pre-cancel', '', 0, /Cancelled/);
  await scenario('cancel', '🌍', 1, /Cancelled/);
  await scenario('fail', '🌍', 1, /ConsumerFailed/);
  await scenario('truncated', '🌍', 1, /InvalidResponse/);
  for(const [mode,tail] of [['recover-eof',''],['recover-done','data: [DONE]\n\n'],
      ['recover-stop',frame('!', 'stop')],
      ['recover-large',': '+padding+'\n\n'+'data: '+JSON.stringify({padding,choices:[]})+'\n\n'+frame('!', 'stop')]]) {
    reply=first+tail;
    const result=streamText({model:provider(modelId),prompt,maxRetries:0,maxOutputTokens:1024,onError:()=>{}});
    const errors=[];
    for await(const part of result.fullStream) if(part.type==='error') errors.push(part.error.name);
    await scenario(mode,[await result.text,await result.text,await result.finishReason,...errors].join('\n'),1);
  }
  await scenario('idle', '🌍', 1, /Timeout/);
  await scenario('timeout', '', 2, /Timeout/);
}

async function testBinary(cwd,runner) {
  const received=[];
  const server = createServer(async (req,res)=>{
    const chunks = [];
    for await(const chunk of req) chunks.push(chunk);
    received.push([req.method,req.headers.authorization,req.headers['content-type'],...Buffer.concat(chunks)]);
    res.writeHead(201,{'X-Upload':'seen'}).end("ok");
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  try {
    const child = spawn(runner,['binary','http://127.0.0.1:'+server.address().port],{cwd,timeout:8000,windowsHide:true});
    let err='';
    child.stderr.on('data',data=>{err+=data});
    const [exit] = await once(child,'close');
    assert.equal(exit,0,err);
    const expected=['POST','Bearer synthetic','application/octet-stream',0,255,1,13,10];
    assert.deepEqual(received,[expected,expected]);
    console.log("Matched binary POST over curl");
  } finally { server.close(); }
}

async function testCheckedRetries(cwd,runner) {
  for (const streaming of [false,true]) for (const mode of ['success','denied','exhausted']) {
    const attempts = [];
    const server = createServer(async (req,res)=>{
      const body = [];
      for await (const part of req) body.push(part);
      attempts.push(JSON.parse(Buffer.concat(body)));
      res.writeEarlyHints({link:'</style.css>; rel=preload; as=style','x-provisional':'ignore'});
      res.setHeader('X-Sequence',String(attempts.length));
      res.setHeader('X-Joined',['a','b']);
      if (mode === 'denied') res.writeHead(401,'Rejected').end('plain failure');
      else if (streaming && mode==='success' && attempts.length===2) {
        res.writeHead(200,{...headers,'Retry-After-Ms':'1','Retry-After':'50'})
          .end('data: {"error":{"message":"Busy","code":503}}\n\n');
      } else if (mode === 'exhausted' || attempts.length < 3) {
        res.writeHead(429,'Busy',{'Retry-After-Ms':'1','Retry-After':'50'})
          .end(JSON.stringify({error:{message:'wait'}}));
      } else if (streaming) res.writeHead(200,headers).end(frame('ok','stop')+'data: [DONE]\n\n');
      else res.end(JSON.stringify({choices:[{message:{content:'ok'},finish_reason:'stop'}]}));
    });
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    try {
      const base = 'http://127.0.0.1:'+server.address().port+'/v1';
      const child = spawn(runner,[base,(streaming?'sdk-stream-':'checked-')+mode],{cwd,timeout:5000,windowsHide:true,
        env:{...process.env,NO_PROXY:'127.0.0.1',no_proxy:'127.0.0.1'}});
      let stdout='',stderr='';
      child.stdout.setEncoding('utf8').on('data',data=>{stdout+=data});
      child.stderr.on('data',data=>{stderr+=data});
      const [code] = await once(child,'close');
      assert.equal(code,0,mode+' '+stderr);
      const result = JSON.parse(stdout);
      assert.equal(attempts.length,mode==='denied'?1:3);
      for (const body of attempts) assert.deepEqual(body,{model:modelId,messages:[{role:'user',content:prompt}],...(streaming?{stream:true}:{})});
      assert.ok(!stdout.includes('synthetic'));
      if (mode==='success') assert.equal(result[0],'ok');
      else if (mode==='denied') {
        assert.equal(result.message,'Rejected');
        assert.equal(result.responseBody,'plain failure');
      } else {
        assert.equal(result.reason,'maxRetriesExceeded');
        assert.deepEqual(result.errors.map(e=>e.responseHeaders['x-sequence']),['1','2','3']);
        assert.equal(result.lastError.message,'wait');
      }
      const fields = mode==='success'?result[1]:(result.lastError??result).responseHeaders;
      assert.equal(fields['x-joined'],'a, b');
      assert.equal(fields['x-sequence'],String(attempts.length));
      assert.ok(!('x-provisional' in fields));
      console.log(streaming?'SDK stream curl':'Checked curl',mode,'passed, attempts',attempts.length);
    } finally { server.closeAllConnections();server.close(); }
  }
}
