const ALGORITHM_NAMES: Record<number, string> = {
  1: "RSA",
  2: "RSA Encrypt-Only",
  3: "RSA Sign-Only",
  16: "ElGamal",
  17: "DSA",
  18: "ECDH",
  19: "ECDSA",
  22: "EdDSA",
  25: "X25519",
  26: "X448",
  27: "Ed25519",
  28: "Ed448",
};

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export function algorithmName(algorithm: number): string {
  return ALGORITHM_NAMES[algorithm] ?? `Algorithm ${algorithm}`;
}

/** Groups an uppercase hex fingerprint into four-character groups. */
export function formatFingerprint(fingerprint: string): string {
  const upper = fingerprint.toUpperCase();
  const groups: string[] = [];
  for (let i = 0; i < upper.length; i += 4) {
    groups.push(upper.slice(i, i + 4));
  }
  return groups.join(" ");
}

export function formatDate(unixSeconds: number): string {
  if (!Number.isFinite(unixSeconds) || unixSeconds <= 0) return "unknown";
  const date = new Date(unixSeconds * 1000);
  if (Number.isNaN(date.getTime())) return "unknown";
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]!} ${date.getUTCFullYear()}`;
}

export function formatByteLimit(bytes: number): string {
  if (bytes >= 1024 * 1024 && bytes % (1024 * 1024) === 0) return `${bytes / (1024 * 1024)} MiB`;
  if (bytes >= 1024 && bytes % 1024 === 0) return `${bytes / 1024} KiB`;
  return `${bytes} bytes`;
}
