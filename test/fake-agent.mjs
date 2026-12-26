// ACP agent without a model: calls each tool named in the prompt, then answers.
import { Readable, Writable } from 'node:stream';
import { agent, methods, ndJsonStream, PROTOCOL_VERSION } from '@agentclientprotocol/sdk';

let server, cancelled;
agent({ name: 'fake' })
  .onRequest(methods.agent.initialize, () => ({
    protocolVersion: PROTOCOL_VERSION, agentCapabilities: { mcpCapabilities: { http: true } },
  }))
  .onRequest(methods.agent.session.new, ({ params }) => { server = params.mcpServers[0]; return { sessionId: 's1' }; })
  .onNotification(methods.agent.session.cancel, () => { cancelled?.abort(); })
  .onRequest(methods.agent.session.prompt, async ({ params, client }) => {
    cancelled = new AbortController();
    const words = params.prompt[0].text.split(' ');
    if (words[0] === 'crash') process.exit(3);
    for (const name of words.filter((w) => w.includes('_'))) {
      const res = await fetch(server.url, {
        method: 'POST',
        headers: Object.fromEntries(server.headers.map((h) => [h.name, h.value])),
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: {} } }),
      });
      await res.text();
      if (cancelled.signal.aborted) return { stopReason: 'cancelled' };
    }
    await client.notify(methods.client.session.update, {
      sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ok' } },
    });
    return { stopReason: 'end_turn' };
  })
  .connect(ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)));
