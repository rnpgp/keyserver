export type OpenPgpErrorCode =
  | "empty"
  | "key_too_large"
  | "not_openpgp"
  | "invalid_armor"
  | "armor_crc_mismatch"
  | "unsupported_armor_type"
  | "invalid_packet"
  | "truncated_packet"
  | "trailing_garbage"
  | "secret_key_rejected"
  | "unsupported_packet"
  | "no_public_key"
  | "invalid_packet_order"
  | "invalid_key_packet"
  | "unsupported_key_version"
  | "invalid_uid";

/** Structural OpenPGP validation failure with a stable machine code. */
export class OpenPgpError extends Error {
  readonly code: OpenPgpErrorCode;

  constructor(code: OpenPgpErrorCode, message: string) {
    super(message);
    this.name = "OpenPgpError";
    this.code = code;
  }
}
