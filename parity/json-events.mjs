import * as ai from 'ai';

const schema = {
  any:ai.jsonSchema({}),
  string:ai.jsonSchema({}, {validate:async x=>typeof x==='string'
    ? {success:true,value:'['+x+']'} : {success:false,error:new Error('Expected a string')}}),
  object:ai.jsonSchema({}, {validate:async x=>typeof x?.key==='string'
    ? {success:true,value:{key:x.key}} : {success:false,error:new Error('Invalid event')}}),
};

async function expected({chunks,schema:kind='any',maxEventSize}) {
  const stream = ai.parseJsonEventStream({
    stream:ReadableStream.from(chunks.map(chunk=>Uint8Array.from(chunk))),
    schema:schema[kind],maxEventSize,
  });
  const result = [];
  try {
    for await (const event of stream) {
      result.push(event.success ? [event] : [event,event.error.message]);
    }
  } catch (error) {
    if (error.type !== 'max-buffer-size-exceeded') throw error;
    result.push({...error,message:error.message});
  }
  return result;
}

const bytes = s=>Array.from(Buffer.from(s));
function splits(data) {
  return [[data],data.map(byte=>[byte]),...data.map((_,i)=>[data.slice(0,i),[],data.slice(i)])];
}

export async function testJsonEvents(compareAsync) {
  const clean = [
    '\ufeff: hello\r\nid: 2\r\nevent: test\r\ndata: {"key":\r\ndata: "🌺","extra":1}\r\n\r\n',
    'data: null\n\ndata: [DONE]\n\ndata: "ok"\n\ndata: [1,2]\n\ndata: false\n\n',
    'id: 2\nretry: nope\nx: unknown\n\ndata\n\ndata:\n\ndata: true\n\n',
    'data: 1\r\rdata: 2\r\rdata: 3\r\r',
    'data: []\r\ndata:\r\n\r\ndata: incomplete',
    'data: {"key":"A","z":true}\n\ndata: {"key":null}\n\ndata: "a"\n\n',
    'data: "雪"\n\ndata: "é"\n\ndata: [DONE]\n\ndata:  42\n\n',
  ];
  for (const kind of Object.keys(schema)) {
    const cases = clean.flatMap(text=>splits(bytes(text)).map(chunks=>({chunks,schema:kind})));
    await compareAsync('json-events',cases,expected);
  }
  const invalid = ['{','[','bad','undefined','{"a":1,}','[0,]','[DONE] ','["a" "b"]',
    '{"__proto__":{}}','[{"constructor":{"prototype":null}}]','{"constructor":null}','"\\q"','1a','nul','0.'];
  const malformed = invalid.flatMap(x=>splits(bytes('data: '+x+'\n\ndata: 2\n\n')).map(chunks=>({chunks})));
  await compareAsync('json-events',malformed,expected);

  const corrupt = [[128],[192,175],[224,128,128],[237,160,128],[240,159],[226,130,65],
    [244,144,128,128],[255],[239,187,191],[226,130,172],[240,159,146,153]];
  const utf8 = corrupt.flatMap(b=>splits([...bytes('data: "a'),...b,...bytes('b"\n\n')]).map(chunks=>({chunks})));
  await compareAsync('json-events',utf8,expected);
  const limits = [];
  for (const text of ['data: 12\n\n','data: "🌻"\n\n','data: [\ndata: 1]\n\n','data: 1\r\n\r\n',
    'data: 1\n\ndata: 2\n\ntrailer',': abc\ndata: 1\n\n','data: "é"\r\r\n']) {
    for (const maxEventSize of [0,1,2,3,4,5,6,7,8,9,10,11,12]) {
      for (const chunks of splits(bytes(text))) limits.push({chunks,maxEventSize});
    }
  }
  for(const maxEventSize of [1,2,3]) limits.push({chunks:[[49,50,240,159]],maxEventSize});
  await compareAsync('json-events',limits,expected);
}
