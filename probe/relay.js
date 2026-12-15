// Publicly-reachable circuit-relay-v2 node.
//
// Run this on a box that is reachable from the internet (a cloud VM with a
// public IP, or any host whose port is forwardable). Peers behind NAT dial
// THIS node to obtain a relay reservation, which makes them reachable.
//
// Usage:  node relay.js
// Then copy the advertised address and pass it to node.js via --relay.

import { createLibp2p } from 'libp2p'
import { tcp } from '@libp2p/tcp'
import { circuitRelayServer } from '@libp2p/circuit-relay-v2'
import { identify } from '@libp2p/identify'
import { noise } from '@libp2p/noise'
import { yamux } from '@libp2p/yamux'

const node = await createLibp2p({
  addresses: {
    listen: ['/ip4/0.0.0.0/tcp/0']
  },
  transports: [ tcp() ],
  connectionEncrypters: [ noise() ],
  streamMuxers: [ yamux() ],
  services: {
    identify: identify(),
    relay: circuitRelayServer()
  }
})

console.log(`relay peerId: ${node.peerId.toString()}`)
console.log('relay listening on:')
for (const ma of node.getMultiaddrs()) console.log(`  ${ma.toString()}`)
console.log('relay running — press ctrl-c to stop')