// Minimal libp2p NAT-traversal probe.
//
// Research question: can two nodes on DIFFERENT networks establish a p2p
// connection, and is the result a DIRECT connection (hole punch worked) or a
// RELAYED one (fallback)?
//
// Modes:
//   PUBLIC (default — no VM needed):
//     node node.js                        # join the public libp2p network,
//                                         # auto-reserve a relay, print circuit addr
//     node node.js --dial <circuit-addr>  # dial a peer via its circuit address
//   EXPLICIT RELAY (e.g. your own cloud VM — controlled experiment):
//     node node.js --relay <relay-addr>
//     node node.js --relay <relay-addr> --dial <circuit-addr>
//
// The dialer logs `==> DIAL SUCCESS ... result=DIRECT|RELAYED`, or `DIAL FAILED`.

import { createLibp2p } from 'libp2p'
import { tcp } from '@libp2p/tcp'
import { circuitRelayTransport } from '@libp2p/circuit-relay-v2'
import { identify } from '@libp2p/identify'
import { dcutr } from '@libp2p/dcutr'
import { autoNAT } from '@libp2p/autonat'
import { ping } from '@libp2p/ping'
import { noise } from '@libp2p/noise'
import { yamux } from '@libp2p/yamux'
import { bootstrap } from '@libp2p/bootstrap'
import { kadDHT } from '@libp2p/kad-dht'
import { multiaddr } from '@multiformats/multiaddr'

// Current public libp2p bootstrap peers (Helia-curated list; confirmed against
// the live _dnsaddr.bootstrap.libp2p.io TXT records). These seed the DHT so the
// node can discover a relay-capable peer and reserve through it.
const PUBLIC_BOOTSTRAP = [
  '/dnsaddr/bootstrap.libp2p.io/p2p/QmNnooDu7bfjPFoTZYxMNLWUQJyrVwtbZg5gBMjTezGAJN',
  '/dnsaddr/bootstrap.libp2p.io/p2p/QmbLHAnMoJPWSCR5Zhtx6BHJX9KiKNN6tpvbUcqanj75Nb',
  '/dnsaddr/bootstrap.libp2p.io/p2p/QmcZf59bWwK5XFi76CZX8cbJ4BhTzzA3gU1ZjYZcYW3dwt',
  '/dnsaddr/va1.bootstrap.libp2p.io/p2p/12D3KooWKnDdG3iXw9eTFijk3EWSunZcFi54Zka4wmtqtt6rPxc8',
  '/ip4/104.131.131.82/tcp/4001/p2p/QmaCpDMGvV2BGHeYERUEnRQAwe3N8SzbUtfsmvsqQLuvuJ'
]

const argv = process.argv.slice(2)
const getArg = (flag) => {
  const i = argv.indexOf(flag)
  return i >= 0 && argv[i + 1] ? argv[i + 1] : null
}
const relayAddr = getArg('--relay')
const dialAddr = getArg('--dial')
const publicMode = !relayAddr // no explicit relay => join the public network

const ts = () => new Date().toISOString().slice(11, 23)
const log = (m) => console.log(`[${ts()}] ${m}`)
// A relayed connection carries resource limits; a direct one does not.
const kind = (conn) => (conn.limits != null ? 'RELAYED' : 'DIRECT')

log(publicMode
  ? 'mode: PUBLIC (bootstrap + DHT relay discovery — no VM required)'
  : `mode: EXPLICIT RELAY (${relayAddr})`)

const node = await createLibp2p({
  addresses: {
    listen: [
      '/ip4/0.0.0.0/tcp/0',
      '/p2p-circuit'
    ]
  },
  transports: [
    tcp(),
    circuitRelayTransport()
  ],
  connectionEncrypters: [ noise() ],
  streamMuxers: [ yamux() ],
  peerDiscovery: publicMode ? [ bootstrap({ list: PUBLIC_BOOTSTRAP }) ] : [],
  services: {
    identify: identify(),
    dcutr: dcutr(),
    autoNAT: autoNAT(),
    ping: ping(),
    ...(publicMode ? { dht: kadDHT() } : {})
  }
})

log(`peerId: ${node.peerId.toString()}`)

// Report addresses whenever they change — a relay reservation landing is what
// adds the /p2p-circuit/ address that makes this node reachable.
let lastAddrs = ''
const reportAddrs = () => {
  const cur = node.getMultiaddrs().map((m) => m.toString())
  const key = cur.slice().sort().join('\n')
  if (key === lastAddrs) return
  lastAddrs = key
  log('addresses:')
  for (const a of cur.slice().sort()) {
    log(`  ${a}${a.includes('p2p-circuit') ? '   <-- RELAY/circuit address (reachable!)' : ''}`)
  }
}
reportAddrs()
setInterval(reportAddrs, 4000)

// --- connection logging -----------------------------------------------------
node.addEventListener('connection:open', (evt) => {
  const c = evt.detail
  log(`conn OPEN   ${c.remotePeer.toString()}  ${kind(c)}`)
})
node.addEventListener('connection:close', (evt) => {
  const c = evt.detail
  log(`conn CLOSE  ${c.remotePeer.toString()}`)
})

// --- explicit-relay mode: dial the relay to obtain a reservation ------------
if (relayAddr) {
  log(`dialing relay: ${relayAddr}`)
  try {
    await node.dial(multiaddr(relayAddr), { signal: AbortSignal.timeout(15000) })
  } catch (e) {
    log(`relay dial FAILED: ${e.message}`)
  }
}

// --- dial a peer and report the result -------------------------------------
if (dialAddr) {
  const ma = multiaddr(dialAddr)
  log(`dialing peer: ${dialAddr}`)
  try {
    const conn = await node.dial(ma, { signal: AbortSignal.timeout(25000) })
    log(`==> DIAL SUCCESS  peer=${conn.remotePeer.toString()}  result=${kind(conn)}`)
    for (const c of node.getConnections()) {
      if (c.remotePeer.toString() === conn.remotePeer.toString()) {
        log(`    connection: ${kind(c)}  addr=${c.remoteAddr?.toString?.() ?? '?'}`)
      }
    }
    // best-effort data-path proof via the built-in ping protocol (RTT in ms)
    try {
      const rtt = await Promise.race([
        node.services.ping.ping(conn.remotePeer),
        new Promise((_, rej) => setTimeout(() => rej(new Error('ping timed out')), 6000))
      ])
      log(`==> DATA PATH OK  ping RTT=${rtt}ms`)
    } catch (e) {
      log(`(ping probe failed: ${e.message})`)
    }
  } catch (e) {
    log(`==> DIAL FAILED: ${e.message}`)
  }
}

log('node running — press ctrl-c to stop')