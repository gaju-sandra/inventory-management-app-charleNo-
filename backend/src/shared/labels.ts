// Records are stored with a plain number (1, 2, 3...).
// People see a short label with a letter: S-1001, R-201, C-1, B-101, K-101.
export const saleLabel = (n: number) => `S-${1000 + n}`;
export const stockLabel = (n: number) => `R-${200 + n}`;
export const receivableLabel = (n: number) => `C-${n}`;
export const payableLabel = (n: number) => `B-${100 + n}`;
export const cashLabel = (n: number) => `K-${100 + n}`;

// "RWF 12,500"
export const rwf = (amount: number) => `RWF ${amount.toLocaleString('en-US')}`;
