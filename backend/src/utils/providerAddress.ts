/**
 * Whether an address of the sign-in provider may be used on this server: it
 * must be http:// or https:// (addressRefusal), and plain http:// only where
 * the traffic stays on the machine or the private network (plainHttpAdvice).
 *
 * Over plain HTTP the person's credentials at the provider, the client secret
 * and the code cross the network readable, and the provider's signing keys can
 * be swapped on the way, which defeats every check on its tokens. In
 * production an address must be https://, except one the backend reaches
 * without leaving the machine or the private network: a loopback address, a
 * private address, or a single-label name such as a Docker service. The
 * authorization endpoint is opened by each person's browser, so only loopback
 * is excused there. Link-local addresses (169.254.0.0/16, fe80::/10) are not
 * excused: cloud metadata services answer there.
 *
 * Judged by the host written in the address, with no lookup. Outside
 * production every http:// address is allowed, for development and tests.
 */

import { BlockList, isIPv4, isIPv6 } from 'net';

/** Who opens the address: the backend, or each person's browser (the authorization endpoint). */
export type AddressUse = 'server' | 'browser';

/** Who opens each of the provider's addresses, by the setting that holds it. */
export const OPENED_BY = {
  issuerUrl: 'server',
  authorizationEndpoint: 'browser',
  tokenEndpoint: 'server',
  userinfoEndpoint: 'server',
  jwksUri: 'server',
} as const satisfies Record<string, AddressUse>;

const loopback = new BlockList();
loopback.addSubnet('127.0.0.0', 8, 'ipv4');
loopback.addAddress('::1', 'ipv6');

const privateNetworks = new BlockList();
privateNetworks.addSubnet('10.0.0.0', 8, 'ipv4');
privateNetworks.addSubnet('172.16.0.0', 12, 'ipv4');
privateNetworks.addSubnet('192.168.0.0', 16, 'ipv4');
privateNetworks.addSubnet('fc00::', 7, 'ipv6');

/** An address literal's family, or null for a name. `URL` keeps an IPv6 host in brackets. */
function ipOf(hostname: string): { ip: string; family: 'ipv4' | 'ipv6' } | null {
  const ip = hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;
  if (isIPv4(ip)) return { ip, family: 'ipv4' };
  if (isIPv6(ip)) return { ip, family: 'ipv6' };
  return null;
}

function isLoopback(hostname: string): boolean {
  const ip = ipOf(hostname);
  return ip === null ? hostname === 'localhost' : loopback.check(ip.ip, ip.family);
}

function isInternal(hostname: string): boolean {
  if (isLoopback(hostname)) return true;
  const ip = ipOf(hostname);
  if (ip !== null) return privateNetworks.check(ip.ip, ip.family);
  return hostname !== '' && !hostname.includes('.');
}

const ADVICE: Record<AddressUse, string> = {
  server: 'Put the provider behind HTTPS. Plain http:// is only for a provider on this machine, at a private network address, or reached by a Docker service name.',
  browser: 'Put the provider behind HTTPS. Plain http:// is only for localhost, since each person\'s browser opens this address.',
};

/**
 * What to do about `value`, when it is a plain http:// address this server
 * refuses for `use`; null when it is allowed (or is no http:// address at all,
 * which the caller judges).
 */
export function plainHttpAdvice(value: string, use: AddressUse, env: NodeJS.ProcessEnv = process.env): string | null {
  if (env.NODE_ENV !== 'production') return null;
  const url = URL.parse(value);
  if (url === null || url.protocol !== 'http:') return null;
  const allowed = use === 'browser' ? isLoopback(url.hostname) : isInternal(url.hostname);
  return allowed ? null : ADVICE[use];
}

/**
 * Why this server will not use `value` as a provider address opened by
 * `use`, as a phrase that follows the setting's name ("must be ..."); null
 * when it may. Anything but an http:// or https:// address with no user name
 * or password in it is refused everywhere (javascript:, file:, data:, a
 * relative address); a plain http:// one as plainHttpAdvice says. An empty
 * value is left to the caller, since some addresses are optional.
 */
export function addressRefusal(value: string, use: AddressUse, env: NodeJS.ProcessEnv = process.env): string | null {
  if (value === '') return null;
  const url = URL.parse(value);
  if (url === null || (url.protocol !== 'https:' && url.protocol !== 'http:') || url.username !== '' || url.password !== '') {
    return 'must be an http:// or https:// address';
  }
  const advice = plainHttpAdvice(value, use, env);
  return advice ? `must be an https:// address. ${advice}` : null;
}
