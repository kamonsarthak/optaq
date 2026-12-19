import os from 'node:os';
import bonjourPkg from 'bonjour-service';

export const MDNS_HOST = 'optaq.local';

const VIRTUAL = /vethernet|wsl|hyper-v|virtualbox|vbox|vmware|vmnet|docker|^br-|veth|utun|^tun|^tap|tailscale|zerotier|wireguard|vpn/i;

/** LAN IPv4 addresses, the one a phone is most likely to reach first. */
export function lanAddresses(): string[] {
  const found: { address: string; score: number }[] = [];
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    for (const a of addrs ?? []) {
      if (a.family !== 'IPv4' || a.internal || a.address.startsWith('169.254.')) continue;
      let score = 0;
      if (VIRTUAL.test(name)) score -= 10;
      if (/wi-?fi|wlan|wlp|^en0$/i.test(name)) score += 4;
      else if (/ethernet|^eth|^en/i.test(name)) score += 2;
      if (/^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address)) score += 1;
      found.push({ address: a.address, score });
    }
  }
  found.sort((a, b) => b.score - a.score);
  // Only fall back to virtual adapters when there is nothing else.
  const real = found.filter((f) => f.score > 0);
  return (real.length ? real : found).map((f) => f.address);
}

/** Host names this server answers to. Anything else is a DNS-rebinding attempt or a mistake. */
export function allowedHost(hostHeader: string | undefined): boolean {
  if (!hostHeader) return false;
  const host = hostHeader.replace(/:\d+$/, '').toLowerCase();
  const own = os.hostname().toLowerCase();
  if ([MDNS_HOST, 'localhost', '127.0.0.1', own, `${own}.local`].includes(host)) return true;
  return Object.values(os.networkInterfaces()).some((addrs) => addrs?.some((a) => a.address === host));
}

/** Announce optaq.local, and re-announce when the laptop changes network. */
export function advertise(port: number): () => Promise<void> {
  let current: { address: string; stop: () => Promise<void> } | undefined;

  const start = (address: string) => {
    // mDNS is a convenience: the LAN IP still works, so failures are ignored.
    const bonjour = new bonjourPkg.Bonjour({ interface: address, bind: '0.0.0.0' } as never, () => {});
    const service = bonjour.publish({
      name: `optaq on ${os.hostname()} (${port})`,
      type: 'http',
      port,
      host: MDNS_HOST,
      disableIPv6: true,
      txt: { path: '/m/' },
    });
    // By default every adapter is announced, including WSL and VPN ones that a
    // phone can't reach. Keep only the LAN address.
    const all = service.records.bind(service);
    service.records = () => all().filter((r) => r.type !== 'A' || r.data === address);
    return {
      address,
      stop: () =>
        new Promise<void>((resolve) => {
          const timeout = setTimeout(resolve, 500);
          bonjour.unpublishAll(() =>
            bonjour.destroy(() => {
              clearTimeout(timeout);
              resolve();
            }),
          );
        }),
    };
  };

  const check = () => {
    const address = lanAddresses()[0];
    if (address === current?.address) return;
    void current?.stop();
    current = undefined;
    try {
      if (address) current = start(address);
    } catch {}
  };

  check();
  const timer = setInterval(check, 10_000);
  return async () => {
    clearInterval(timer);
    await current?.stop();
  };
}
