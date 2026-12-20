import type { EmailBindingLike, EmailMessageLike } from "./env";

export interface VerificationEmailInput {
  to: string;
  fingerprint: string;
  verifyUrl: string;
  serviceName: string;
  tokenTtlHours: number;
}

export function buildVerificationEmail(input: VerificationEmailInput): Omit<EmailMessageLike, "from"> {
  const subject = `Confirm ${input.to} for your OpenPGP key`;
  const text = [
    `Someone (hopefully you) published an OpenPGP public key on ${input.serviceName}`,
    "with this email address in one of its User IDs.",
    "",
    `Key fingerprint: ${input.fingerprint}`,
    "",
    "Open this link to confirm the address:",
    input.verifyUrl,
    "",
    `The link works once and expires in ${input.tokenTtlHours} hours.`,
    "",
    "If you did not publish this key, ignore this message. The address stays",
    "unverified and is not shown in public search results.",
    "",
    `— ${input.serviceName}`,
  ].join("\n");
  return { to: input.to, subject, text };
}

/** Sends one verification message. Never throws; returns whether delivery was accepted. */
export async function sendVerificationEmail(
  binding: EmailBindingLike | null,
  from: string | null,
  message: Omit<EmailMessageLike, "from">,
): Promise<boolean> {
  if (!binding || !from) return false;
  try {
    await binding.send({ from, ...message });
    return true;
  } catch {
    return false;
  }
}
