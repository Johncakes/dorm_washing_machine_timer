import "server-only";

/** A server key is 32 bytes as 64 lowercase hex characters. */
export const isValidSessionKey = (key: string | undefined): boolean => key !== undefined && /^[0-9a-f]{64}$/.test(key);

function base64url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}

function fromBase64url(value: string): Uint8Array<ArrayBuffer> {
  return new Uint8Array(Buffer.from(value, "base64url"));
}

async function importKey(secret: string): Promise<CryptoKey> {
  if (!isValidSessionKey(secret)) throw new Error("Invalid LAUNDRY_SESSION_KEY");

  return crypto.subtle.importKey("raw", Buffer.from(secret, "hex"), "AES-GCM", false, ["encrypt", "decrypt"]);
}

/**
 * Encrypts `plain` with AES-GCM as `iv.ciphertext` (base64url). `purpose` is bound
 * as additional data, so a value sealed for one purpose never opens as another.
 */
export async function sealText(plain: string, secret: string, purpose: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const additionalData = new TextEncoder().encode(purpose);

  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData },
    await importKey(secret),
    new TextEncoder().encode(plain),
  );

  return `${base64url(iv)}.${base64url(new Uint8Array(cipher))}`;
}

/** Decrypts a value from `sealText`, or returns null if it is malformed, tampered with, or sealed for another purpose or key. */
export async function openText(value: string, secret: string, purpose: string): Promise<string | null> {
  try {
    const [iv, cipher, ...rest] = value.split(".");

    if (rest.length || !iv || !cipher) return null;

    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: fromBase64url(iv), additionalData: new TextEncoder().encode(purpose) },
      await importKey(secret),
      fromBase64url(cipher),
    );

    return new TextDecoder().decode(plain);
  } catch {
    return null;
  }
}
