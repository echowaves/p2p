// Local validation harness — runs entirely on loopback, no second machine needed.
// Verifies the libp2p wiring that node.js/relay.js depend on:
//   TEST 1: two peers connect DIRECTLY over TCP; identify + ping work.
//   TEST 2: a relay node hands out reservations; a peer is reachable via its
//           /p2p-circuit/ address (the relay path NAT'd nodes will fall back to).
//
// Run: node test-local.js

import { createLibp2p } from 'libp2p'
import { tcp } from '@libp2p/tcp'
import { circuitRelayTransport, circuitRelayServer } from '@libp2p/circuit-relay-v2'
import { identify } from '@libp2p/identify'
import { dcutr } from '@libp2p/dcutr'
import { autoNAT } from '@libp2p/autonat'
import { ping } from '@libp2p/ping'
import { noise } from '@libp2p/noise'
import { yamux } from '@libp2p/yamux'
import { multiaddr } from '@multiformats/multiaddr'

// never let a stray async rejection kill the run before every test reports
process.on('unhandledRejection', (e) => console.error('[unhandledRejection]', e?.message || e))

const kind = (conn) => (conn.limits != null ? 'RELAYED' : 'DIRECT')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const makePeer = () => createLibp2p({
  addresses: { listen: ['/ip4/127.0.0.1/tcp/0', '/p2p-circuit'] },
  transports: [ tcp(), circuitRelayTransport() ],
  connectionEncrypters: [ noise() ],
  streamMuxers: [ yamux() ],
  services: { identify: identify(), dcutr: dcutr(), autoNAT: autoNAT(), ping: ping() }
})

const makeRelay = () => createLibp2p({
  addresses: { listen: ['/ip4/127.0.0.1/tcp/0'] },
  transports: [ tcp() ],
  connectionEncrypters: [ noise() ],
  streamMuxers: [ yamux() ],
  services: { identify: identify(), relay: circuitRelayServer() }
})

const tcpAddr = (node) => node.getMultiaddrs()
  .map((m) => m.toString())
  .find((s) => s.includes('/tcp/') && !s.includes('p2p-circuit'))

const circuitAddr = (node) => node.getMultiaddrs()
  .map((m) => m.toString())
  .find((s) => s.includes('p2p-circuit'))

let failures = 0
const check = (name, ok, detail) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`)
  if (!ok) failures++
}

// ---- TEST 1: direct TCP connection between two peers ----------------------
{
  const a = await makePeer()
  const b = await makePeer()
  const bAddr = tcpAddr(b)
  const conn = await a.dial(multiaddr(bAddr), { signal: AbortSignal.timeout(15000) })
  check('TEST1 direct connect', kind(conn) === 'DIRECT', `result=${kind(conn)} remoteAddr=${conn.remoteAddr}`)

  // data-path proof: ping(peer) resolves to a number — round-trip time in ms
  try {
    const rtt = await Promise.race([
      a.services.ping.ping(conn.remotePeer),
      sleep(6000).then(() => { throw new Error('ping timed out') })
    ])
    check('TEST1 ping (data path)', typeof rtt === 'number', `RTT=${rtt}ms`)
  } catch (e) {
    check('TEST1 ping (data path)', false, e.message)
  }

  await a.stop().catch(() => {})
  await b.stop().catch(() => {})
}

// ---- TEST 2: relay reservation + reachability via /p2p-circuit/ ------------
{
  const r = await makeRelay()
  const rAddr = r.getMultiaddrs()[0].toString()
  const a = await makePeer()
  const b = await makePeer()

  // both peers dial the relay to obtain reservations
  await a.dial(multiaddr(rAddr), { signal: AbortSignal.timeout(15000) })
  await b.dial(multiaddr(rAddr), { signal: AbortSignal.timeout(15000) })
  await sleep(2500) // let reservations propagate into advertised addresses

  const bCircuit = circuitAddr(b)
  check('TEST2 relay reservation', !!bCircuit, bCircuit || 'no /p2p-circuit/ address acquired')

  if (bCircuit) {
    const conn = await a.dial(multiaddr(bCircuit), { signal: AbortSignal.timeout(20000) })
    // on loopback DCUtR may upgrade to DIRECT; either result proves the path works
    check('TEST2 reach via circuit', !!conn, `result=${kind(conn)} remoteAddr=${conn.remoteAddr}`)
  }

  await a.stop().catch(() => {})
  await b.stop().catch(() => {})
  await r.stop().catch(() => {})
}

console.log(failures === 0 ? '\nALL TESTS PASSED' : `\n${failures} TEST(S) FAILED`)
process.exit(failures === 0 ? 0 : 1)