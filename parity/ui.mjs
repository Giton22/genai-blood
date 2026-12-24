import { Chat as VueChat } from '@ai-sdk/vue';
import { WorkflowChatTransport } from '@ai-sdk/workflow/client';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { DefaultChatTransport, TextStreamChatTransport, readUIMessageStream } from 'ai';
import { useChat } from '@ai-sdk/react';
import { createElement, act } from 'react';
import { create } from 'react-test-renderer';

async function endpoint(cwd, runner, run) {
  const child = spawn(runner, ['ui'], {cwd, timeout:10000, windowsHide:true, stdio:['ignore','pipe','inherit']});
  const exit = once(child, 'exit');
  try {
    const lines = createInterface({input:child.stdout});
    const result = await Promise.race([once(lines,'line'),exit]);
    assert.match(String(result[0]), /^[1-9]\d+$/);
    await run('http://127.0.0.1:' + result[0]);
    assert.equal((await exit)[0], 0);
  } finally { child.kill(); }
}

export async function testUI(cwd, runner) {
  const text = 'Hello "Blood" 🌍';
  for (const mode of ['plain','sse','workflow','tools']) {
    const plain = mode === 'plain';
    await endpoint(cwd,runner,async base => {
      const Transport = plain ? TextStreamChatTransport : mode === 'workflow' ? WorkflowChatTransport : DefaultChatTransport;
      const transport = new Transport({api: base + (plain ? '/plain' : mode === 'workflow' ? '/workflow' : mode === 'tools' ? '/tools' : '/api/chat')});
      const stream = await transport.sendMessages({
        chatId:'demo', trigger:'submit-message',
        messages:[{role:'user',id:'u',parts:[{type:'text',text}]}]
      });
      let message;
      for await (const item of readUIMessageStream({stream,terminateOnError:true})) message = item;
      assert.equal(message.parts.find(p => p.type === 'text').text,'Echo ' + text);
      if (!plain) {
        assert.equal(message.id,'assistant-1');
        assert.equal(message.metadata.model,'demo');
        if (mode === 'tools') {
          const tool = message.parts.find(p => p.type === 'tool-lookup');
          assert.equal(tool.state,'output-available');
          assert.equal(tool.output.weather,'sunny');
        }
        assert.equal(message.parts.find(p => p.type === 'data-progress').data,42);
      }
    });
  }

  await endpoint(cwd,runner,async base => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const transport = new DefaultChatTransport({api: base + '/api/chat'});
    let chat, root;
    function App() {
      chat = useChat({transport});
      return createElement('output',null,chat.messages.at(-1)?.parts.find(p => p.type==='text')?.text);
    }
    try {
      await act(async () => { root = create(createElement(App)); });
      await act(async () => { await chat.sendMessage({text}); });
      assert.ifError(chat.error);
      assert.equal(root.toJSON().children[0], 'Echo ' + text);
      assert.equal(chat.status, 'ready');
    } finally {
      if (root) await act(async () => root.unmount());
      delete globalThis.IS_REACT_ACT_ENVIRONMENT;
    }
  });
  await endpoint(cwd,runner,async base => {
    const chat = new VueChat({transport:new DefaultChatTransport({api: base + '/api/chat'})});
    await chat.sendMessage({text});
    assert.ifError(chat.error);
    assert.equal(chat.messages.at(-1).parts.find(p => p.type === 'text').text,'Echo ' + text);
  });
  console.log('Blood HTTP → readUIMessageStream (text and SSE) WorkflowChatTransport reconnect React useChat and Vue Chat passed');
}
