// Average purchase cost. Example: 10 shirts at 5,000 + 10 more at 6,000 -> 20 at 5,500.
export function addToAverage(qty: number, cost: number, addQty: number, addCost: number): number {
  const total = qty + addQty;
  return total > 0 ? Math.round((qty * cost + addQty * addCost) / total) : addCost;
}

// The opposite: take an earlier delivery back out of the average (used when it is corrected or reversed)
export function removeFromAverage(qty: number, cost: number, remQty: number, remCost: number): number {
  const left = qty - remQty;
  if (left <= 0) return cost; // nothing left to average: keep the last cost
  return Math.max(0, Math.round((qty * cost - remQty * remCost) / left));
}
