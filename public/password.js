// Shared by the homepage and the journal.
const MIN_PASSWORD_LENGTH = 8;
const KEY_ROUNDS = 600000;

// Turns the password into the key we send, so the password itself never leaves
// this device. Changing the salt or the rounds locks out existing accounts.
async function derivePasswordKey(username, password) {
  const encoder = new TextEncoder();
  const material = await crypto.subtle.importKey(
    "raw", encoder.encode(password.normalize("NFKC")), "PBKDF2", false, ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: encoder.encode(`first-bites:${username}`), iterations: KEY_ROUNDS },
    material,
    256
  );
  return Array.from(new Uint8Array(bits), b => b.toString(16).padStart(2, "0")).join("");
}
