import { createHmac } from 'node:crypto';
import { verifyGatewayWebhook, GatewayWebhookVerificationError } from 'ai';

export async function testWebhook(compareAsync) {
  const secret = 'fixture🔏';
  const payload = JSON.stringify({type:'batch.completed',data:{jobId:'id',status:'completed'}});
  const signed = (text=payload,t='0')=>{
    const body = Buffer.from(text);
    const digest = createHmac('sha256', secret).update(t+'.').update(body).digest('hex');
    return {body:[...body],secret,signature:'t='+t+',v1='+digest};
  };
  const good = signed();
  const cases = [good,signed(' { "emoji" : "😀" } '),signed('[]'),signed('null'),signed('\uFEFF{}'),
    signed([255]),signed('{'),signed('{"nested":[{"__proto__":{}}]}'),
    signed('{"constructor":{"prototype":false}}'),signed('{"constructor":{}}'),
    ...['1','000','300','301','9007199254740991','9007199254740992','0.1','-1','+1'].map(t=>signed(payload,t)),
    ...[{}, {max:8}, {used:true}, {length:'100000'}, {length:'false'}, {secret:''}, {secret:'bad'},
      {body:[]},{max:good.body.length}, {age:0}].map(opts=>({...good,...opts})),
    ...['','t=0',',','v1=ab',good.signature+',','t=0,'+good.signature,'=z,'+good.signature,
      'v2=bad,v1=bad,'+good.signature,'v1='+'0'.repeat(64)+','+good.signature,
      good.signature.replace('t=0,',' t = 0 , ').replace(/v1=.*/,s=>'v1='+s.slice(3).toUpperCase())]
      .map(signature=>({...good,signature}))];
  const now = Date.now;
  try {
    Date.now = ()=>0;
    await compareAsync('webhook', cases, async ({body,signature,secret,max,age,length,used})=>{
      const headers = {'x-ai-gateway-signature':signature};
      if (length!=null) headers['content-length'] = length;
      const request = new Request('https://example.invalid/',{method:'POST',headers,body:Uint8Array.from(body)});
      if (used) await request.arrayBuffer();
      try {
        return await verifyGatewayWebhook({request,secret,maxBodyBytes:max,maxAgeSeconds:age});
      } catch (error) {
        if (!GatewayWebhookVerificationError.isInstance(error)) throw error;
        return [error.statusCode,error.message];
      }
    });
  } finally { Date.now = now; }
}
