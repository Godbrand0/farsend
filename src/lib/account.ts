import {
  createUserKeyringFromIkm,
  getPayAddressFromKeyring,
  initSdk,
  type UserKeyring,
} from "@anomaorg/anoma-app-sdk";

/*
 * An account is 32 secret bytes. The passkey reproduces them on demand through
 * the WebAuthn PRF extension, and the recovery code is the same bytes in hex.
 * Nothing secret is ever written to storage.
 *
 * These two strings decide every address. Changing either one locks people out.
 */
const PRF_INPUT = new TextEncoder().encode("farsend/account/v1");
const KEYRING_SALT = "farsend:keyring:v1";
const SECRET_BYTES = 32;

export type Account = { keyring: UserKeyring; payAddress: string; recoveryCode: string };

export class PasskeyError extends Error {}

let sdk: Promise<unknown> | undefined;
export const prepareSdk = () =>
  (sdk ??= Promise.resolve(initSdk()).catch((error: unknown) => {
    sdk = undefined;
    throw error;
  }));

const random = (length: number) => crypto.getRandomValues(new Uint8Array(length));

export async function accountFromSecret(secret: Uint8Array<ArrayBuffer>): Promise<Account> {
  if (secret.length !== SECRET_BYTES) throw new Error("An account secret must be 32 bytes");
  await prepareSdk();
  const keyring = createUserKeyringFromIkm(secret, KEYRING_SALT);
  return { keyring, payAddress: getPayAddressFromKeyring(keyring), recoveryCode: formatRecoveryCode(secret) };
}

export const formatRecoveryCode = (secret: Uint8Array) =>
  Array.from(secret, byte => byte.toString(16).padStart(2, "0"))
    .join("")
    .replace(/(.{4})(?=.)/g, "$1-");

export function parseRecoveryCode(code: string): Uint8Array<ArrayBuffer> {
  const hex = code.replace(/[\s-]/g, "").toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(hex)) throw new Error("That isn't a full recovery code. It has 64 letters and numbers.");
  return Uint8Array.from(hex.match(/../g)!, pair => parseInt(pair, 16));
}

type PrfResults = { prf?: { enabled?: boolean; results?: { first?: BufferSource } } };

function readSecret(credential: PublicKeyCredential): Uint8Array<ArrayBuffer> | undefined {
  const first = (credential.getClientExtensionResults() as PrfResults).prf?.results?.first;
  if (!first) return undefined;
  const view = ArrayBuffer.isView(first)
    ? new Uint8Array(first.buffer as ArrayBuffer, first.byteOffset, first.byteLength)
    : new Uint8Array(first);
  return Uint8Array.from(view);
}

const prf = { prf: { eval: { first: PRF_INPUT } } } as AuthenticationExtensionsClientInputs;

async function askPasskey(run: () => Promise<Credential | null>): Promise<PublicKeyCredential> {
  if (!window.PublicKeyCredential) throw new PasskeyError("This browser doesn't support passkeys. Try Chrome or Safari.");
  try {
    const credential = await run();
    if (!credential) throw new PasskeyError("No passkey was chosen.");
    return credential as PublicKeyCredential;
  } catch (error) {
    if (error instanceof DOMException && error.name === "NotAllowedError")
      throw new PasskeyError("The passkey request was cancelled or timed out. Try again.");
    throw error;
  }
}

async function secretFromPasskey(allow?: BufferSource): Promise<Uint8Array<ArrayBuffer>> {
  const credential = await askPasskey(() =>
    navigator.credentials.get({
      publicKey: {
        challenge: random(32),
        userVerification: "required",
        allowCredentials: allow ? [{ type: "public-key", id: allow }] : [],
        extensions: prf,
      },
    })
  );
  const secret = readSecret(credential);
  if (!secret)
    throw new PasskeyError("This passkey can't hold an account. Save it with iCloud Keychain or Google Password Manager instead.");
  return secret;
}

export async function signUp(name: string): Promise<Account> {
  const credential = await askPasskey(() =>
    navigator.credentials.create({
      publicKey: {
        challenge: random(32),
        rp: { name: "Farsend" },
        user: { id: random(32), name, displayName: name },
        pubKeyCredParams: [
          { type: "public-key", alg: -7 },
          { type: "public-key", alg: -257 },
        ],
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
        extensions: prf,
      },
    })
  );
  // Many passkey providers only give the secret on sign-in, so ask again if it's missing.
  return accountFromSecret(readSecret(credential) ?? (await secretFromPasskey(credential.rawId)));
}

export const signIn = async () => accountFromSecret(await secretFromPasskey());
export const restore = async (code: string) => accountFromSecret(parseRecoveryCode(code));
