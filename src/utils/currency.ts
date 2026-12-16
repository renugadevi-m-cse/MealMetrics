const inrFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatINR(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return inrFormatter.format(safe);
}

export function formatINRDiff(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  if (safe > 0) {
    return `+${inrFormatter.format(safe)}`;
  }
  if (safe < 0) {
    return `-${inrFormatter.format(Math.abs(safe))}`;
  }
  return inrFormatter.format(0);
}
