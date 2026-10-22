const { isIP } = require('node:net');

const CLIENT_IP_SOURCE_SETTING = 'wecooked client ip source';

function getClientIp(req) {
  // With Express proxy trust disabled, the socket is the conservative fallback.
  // It can group clients behind Render's ingress, but caller headers cannot
  // select an arbitrary identity when the trusted header is unavailable.
  const socketIp = req.socket?.remoteAddress || req.ip || '';
  if (req.app?.get(CLIENT_IP_SOURCE_SETTING) !== 'cloudflare') return socketIp;

  // Render's public ingress overwrites CF-Connecting-IP. Only use a single,
  // valid IP; a missing or malformed header falls back to the socket peer.
  const ingressIp = req.get?.('CF-Connecting-IP');
  return typeof ingressIp === 'string' && isIP(ingressIp) ? ingressIp : socketIp;
}

module.exports = { CLIENT_IP_SOURCE_SETTING, getClientIp };
