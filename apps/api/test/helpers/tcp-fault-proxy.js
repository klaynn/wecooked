'use strict';

const net = require('node:net');

// Loopback-only TCP proxy for wire-level fault injection in isolated QA. It
// forwards bytes unchanged except that the server's response to a
// commitTransaction command is swallowed (and the client socket destroyed) for
// the first `dropCommitResponses` commits it sees, AFTER the server has
// answered. That is a genuine post-commit lost acknowledgement: the commit is
// durable on the server, but the driver never receives the reply.
function startCommitAckDropProxy({ listenPort, targetPort, dropCommitResponses }) {
  const state = { commitsSeen: 0, dropped: 0, connections: new Set() };
  const server = net.createServer((client) => {
    const upstream = net.connect({ host: '127.0.0.1', port: targetPort });
    state.connections.add(client);
    state.connections.add(upstream);
    let awaitingCommitResponse = false;
    client.on('data', (chunk) => {
      if (chunk.includes('commitTransaction')) {
        state.commitsSeen += 1;
        awaitingCommitResponse = state.dropped < dropCommitResponses;
      }
      upstream.write(chunk);
    });
    upstream.on('data', (chunk) => {
      if (awaitingCommitResponse) {
        awaitingCommitResponse = false;
        state.dropped += 1;
        client.destroy();
        upstream.destroy();
        return;
      }
      client.write(chunk);
    });
    const close = () => { client.destroy(); upstream.destroy(); };
    client.on('error', close); upstream.on('error', close);
    client.on('close', close); upstream.on('close', close);
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(listenPort, '127.0.0.1', () => resolve({
      state,
      close: () => new Promise((done) => {
        for (const socket of state.connections) socket.destroy();
        server.close(() => done());
      }),
    }));
  });
}

module.exports = { startCommitAckDropProxy };
