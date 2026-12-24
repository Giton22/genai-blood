import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import WebSocket, { WebSocketServer } from 'ws';
import { WebSocketChatTransport, readUIMessageStream } from 'ai';

export async function testSocket(cwd,runner) {
  const server = new WebSocketServer({host:'127.0.0.1',port:0});
  await once(server,'listening');
  let error;
  server.on('connection', socket=>socket.on('message', data=>{
    try {
      const request = JSON.parse(data.toString());
      const output = execFileSync(runner,['native','ws'],{
        cwd,input:JSON.stringify([request]),encoding:'utf8',timeout:5000,
      });
      for(const frame of JSON.parse(output)) socket.send(JSON.stringify(frame));
    } catch (e) { error = e; socket.terminate(); }
  }));
  const transport = new WebSocketChatTransport({
    url:'ws://127.0.0.1:'+server.address().port, webSocket:WebSocket,
  });
  try {
    const stream = await transport.sendMessages({
      chatId:'demo',trigger:'submit-message',abortSignal:AbortSignal.timeout(8000),
      messages:[{role:'user',id:'u',parts:[{type:'text',text:'Hi'}]}],
    });
    let reply;
    for await(const message of readUIMessageStream({stream,terminateOnError:true})) reply = message;
    assert.ifError(error);
    assert.equal(reply.id,'native-ws');
    assert.equal(reply.parts.find(p=>p.type==='text').text,'hello 🌏');
    console.log('Official WebSocketChatTransport accepted Blood frames');
  } finally {
    for(const socket of server.clients) socket.terminate();
    await new Promise(resolve=>server.close(resolve));
  }
}
