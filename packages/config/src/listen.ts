import { networkInterfaces } from "node:os";

/**
 * The address to listen on so that every network can reach the service. "::" takes IPv6 and
 * IPv4 together, and Railway's private network uses both. It fails where IPv6 is switched off.
 */
export function listenHost(): "::" | "0.0.0.0" {
  const addresses = Object.values(networkInterfaces()).flat();
  return addresses.some((a) => a?.family === "IPv6") ? "::" : "0.0.0.0";
}
