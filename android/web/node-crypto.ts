/** `node:crypto` for the Android UI page: only randomBytes, which src/main/party.ts uses (as bytes and as hex). */
export function randomBytes(n: number) {
  const b = crypto.getRandomValues(new Uint8Array(n))
  return Object.assign(b, {
    toString(enc?: string) {
      if (enc === 'hex') return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
      return Array.prototype.join.call(b, ',')
    }
  })
}
