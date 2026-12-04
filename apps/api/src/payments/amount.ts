const MAX_UNITS = 9_000_000_000_000_000_000n;
/** Converts unsigned decimal text exactly; no rounding or floating-point arithmetic. */
export function parseUnits(value: string, decimals = 6): bigint {
  if (
    !Number.isInteger(decimals) ||
    decimals < 0 ||
    decimals > 18 ||
    !/^(0|[1-9]\d{0,18})(\.\d+)?$/.test(value)
  )
    throw new Error('Invalid decimal amount');
  const [whole = '', fraction = ''] = value.split('.');
  if (fraction.length > decimals)
    throw new Error('Amount has excess precision');
  const units =
    BigInt(whole) * 10n ** BigInt(decimals) +
    BigInt(fraction.padEnd(decimals, '0') || '0');
  if (units <= 0n || units > MAX_UNITS)
    throw new Error('Amount is outside supported limits');
  return units;
}
/** Formats base units as decimal text, retaining catalog precision. */
export function formatUnits(units: bigint, decimals = 6): string {
  const scale = 10n ** BigInt(decimals);
  return `${units / scale}${decimals ? `.${(units % scale).toString().padStart(decimals, '0')}` : ''}`;
}
