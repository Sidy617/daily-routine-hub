function decodeBase64Url(value: string): Uint8Array {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - value.length % 4) % 4);
  const decoded = atob(padded);
  return Uint8Array.from(decoded, (character) => character.charCodeAt(0));
}

function encodeBase64Url(value: Uint8Array): string {
  let binary = '';
  for (const byte of value) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export async function vapidKeyPairMatches(publicKey: string, privateKey: string): Promise<boolean> {
  try {
    const publicBytes = decodeBase64Url(publicKey);
    const privateBytes = decodeBase64Url(privateKey);
    if (publicBytes.length !== 65 || publicBytes[0] !== 4 || privateBytes.length !== 32) return false;

    const x = encodeBase64Url(publicBytes.subarray(1, 33));
    const y = encodeBase64Url(publicBytes.subarray(33, 65));
    const d = encodeBase64Url(privateBytes);
    const algorithm: EcKeyImportParams = { name: 'ECDSA', namedCurve: 'P-256' };
    const verifyKey = await crypto.subtle.importKey(
      'jwk',
      { kty: 'EC', crv: 'P-256', x, y, ext: true },
      algorithm,
      false,
      ['verify'],
    );
    const signKey = await crypto.subtle.importKey(
      'jwk',
      { kty: 'EC', crv: 'P-256', x, y, d, ext: true },
      algorithm,
      false,
      ['sign'],
    );
    const challenge = crypto.getRandomValues(new Uint8Array(32));
    const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, signKey, challenge);
    return crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, verifyKey, signature, challenge);
  } catch {
    return false;
  }
}
