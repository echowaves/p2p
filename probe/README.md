# p2p NAT-traversal probe

A minimal libp2p prototype that answers one research question:

> **Can two nodes on different networks establish a p2p connection — and is the
> result a `DIRECT` connection (hole punch worked) or a `RELAYED` one (fallback)?**

It deliberately does *not* build the typing-sync app yet. It isolates the hard
part — discovery + NAT traversal + connection — and instruments the outcome.

## Status

Built and **verified live** against `libp2p@3.5.6` / Node 24:

- `node test-local.js` → all pass: direct TCP (`DIRECT`), relay reservation +
  reach-via-circuit (`RELAYED`), data path (`ping`).
- Standalone 3-process flow (relay + two peers) → `DIAL SUCCESS result=RELAYED`.
- **Public mode on a NAT'd Mac (no VM):** joined the public libp2p network
  (72 peer connections, 0 errors) and **auto-reserved a relay in ~4s** — a
  `/p2p-circuit/` address appeared, proving a NAT'd node became reachable.

## Files

| file | role |
|---|---|
| `node.js` | a peer: TCP + circuit-relay + identify + DCUtR + AutoNAT + ping. In **public mode** it also joins the libp2p DHT (bootstrap + kad-dht) to auto-discover a relay. Logs every connection `DIRECT`/`RELAYED`. |
| `relay.js` | a self-hosted circuit-relay-v2 node (only needed for the explicit-relay/VM mode). |
| `test-local.js` | loopback harness — validates the wiring without a second machine. |

## Verify locally (no second machine)

```bash
cd probe
npm install
node test-local.js        # expect: ALL TESTS PASSED
```

## The real test — two laptops, two networks

### Mode A — PUBLIC (default; no VM, no relay to run)

Each laptop joins the public libp2p network and auto-reserves a relay:

```bash
# Laptop A (listener): join, get a reservation, print its circuit address
node node.js
#   wait for a line marked "<-- RELAY/circuit address (reachable!)" and copy it

# Laptop B (dialer): join, then dial A through the relay
node node.js --dial '<A-circuit-address>'
```

Watch B's log:

- `==> DIAL SUCCESS ... result=DIRECT` → hole punch worked; bytes flow
  peer-to-peer, no relay in the data path.
- `==> DIAL SUCCESS ... result=RELAYED` → connected, but traffic (and the DCUtR
  coordination) traverses a public relay.
- `==> DIAL FAILED` → no path; this is the "CGNAT defeated you" finding.

### Mode B — EXPLICIT RELAY (controlled experiment; needs a reachable box)

For a clean, isolated test (and to control *which* relay is used), run
`relay.js` on a cloud VM or any port-forwardable host, then:

```bash
node node.js --relay <relay-addr>                      # listener → copy /p2p-circuit/ addr
node node.js --relay <relay-addr> --dial <that-addr>   # dialer → watch DIRECT vs RELAYED
```

## Reading the output

- `conn OPEN/CLOSE <peer> DIRECT|RELAYED` — every connection and its type as it
  forms; watch DCUtR attempt an upgrade from `RELAYED` toward `DIRECT`.
- `result=DIRECT` means `conn.limits == null` (no relay resource limits);
  `result=RELAYED` means limits are present.
- `==> DATA PATH OK ping RTT=…ms` — confirms streams actually carry bytes.

## Caveats / notes

- **The public relay may be IPv6.** The reservation observed here landed on an
  IPv6 relay (`quic-v1`/`webtransport`/`webrtc`). A tethered laptop (public IPv6)
  is fine; an IPv4-only peer may need a relay reachable over IPv4. The two-laptop
  test will show which relay each node reserves through.
- **Public infra is shared and rate-limited.** Fine for a research probe; for a
  product you'd run your own relay fleet (the "no SPOF" question — anycast,
  multi-operator — is a separate decision this probe doesn't resolve).
- On loopback DCUtR does not upgrade to `DIRECT`; whether a punch beats real
  consumer CGNAT is exactly what the two-machine test reveals.

## What this is NOT yet

- No typing/payload sync (next layer, once the connection path is proven on real
  networks).
- No persistent identity / invite signing / anonymity (deferred by the scope
  reset — see `_bmad-output/forge-p2p-typing-sync/`).