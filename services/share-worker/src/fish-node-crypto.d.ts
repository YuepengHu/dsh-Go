// Workers provides this streaming digest API through the existing nodejs_compat flag.
declare module 'node:crypto' {
  export function createHash(algorithm: 'sha256'): {
    update(bytes: Uint8Array): void;
    digest(encoding: 'hex'): string;
  };
}
