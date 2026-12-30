// Accept the same compact or spaced number from a keyboard, a pasted card or a link.
export function parseWasdNumber(input: unknown): string {
  if (typeof input !== 'string' || input.length > 64) return ''
  const digits = input.replace(/[０-９]/g, ch => String(ch.charCodeAt(0) - 0xff10)).replace(/\s+/g, '')
  return /^[1-9]\d{7}$/.test(digits) ? digits : ''
}

export function formatWasdNumber(input: unknown): string {
  const digits = parseWasdNumber(input)
  return digits ? digits.slice(0, 4) + ' ' + digits.slice(4) : ''
}
