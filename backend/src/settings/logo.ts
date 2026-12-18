import { inflateSync } from 'node:zlib';
import PDFDocument from 'pdfkit';
import { AppError } from '../shared/errors';

const MAX_SIDE = 2000; // pixels

const bad = (why: string) => new AppError(400, 'VALIDATION', `${why}. Save the logo as a normal PNG or JPG and try again.`);

// Open the picture once when it is uploaded, so a broken file is refused here
// and can never break a receipt later. Returns the real type of the file.
export function checkLogo(data: Buffer): 'image/png' | 'image/jpeg' {
  const isPng = data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const isJpg = data[0] === 0xff && data[1] === 0xd8;
  if (!isPng && !isJpg) throw bad('This is not a PNG or JPG picture');

  let width: number;
  let height: number;
  try {
    if (isPng) {
      ({ width, height } = readPng(data));
    } else {
      const image = (new PDFDocument() as unknown as { openImage(d: Buffer): { width: number; height: number } }).openImage(data);
      ({ width, height } = image);
    }
  } catch {
    throw bad('This picture could not be opened');
  }
  if (!width || !height) throw bad('This picture could not be opened');
  if (width > MAX_SIDE || height > MAX_SIDE) throw bad(`The logo is too big: at most ${MAX_SIDE} x ${MAX_SIDE} pixels`);
  return isPng ? 'image/png' : 'image/jpeg';
}

// A PNG is a list of chunks: IHDR (the size), IDAT (the zipped pixels), IEND (the end)
function readPng(data: Buffer) {
  let at = 8;
  let head: Buffer | undefined;
  let ended = false;
  const pixels: Buffer[] = [];
  while (at + 12 <= data.length) {
    const length = data.readUInt32BE(at);
    const type = data.toString('latin1', at + 4, at + 8);
    const body = data.subarray(at + 8, at + 8 + length);
    if (type === 'IHDR') head = body;
    if (type === 'IDAT') pixels.push(body);
    if (type === 'IEND') { ended = true; break; }
    at += 12 + length;
  }
  if (!head || !ended) throw new Error('cut off');
  const width = head.readUInt32BE(0);
  const height = head.readUInt32BE(4);
  const bits = head[8];
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[head[9]];
  if (!channels || bits > 8 || head[12] !== 0) throw new Error('unusual PNG'); // 16-bit or interlaced
  if (width > MAX_SIDE || height > MAX_SIDE) return { width, height }; // refused by the caller

  const expected = height * (1 + Math.ceil((width * bits * channels) / 8));
  const raw = inflateSync(Buffer.concat(pixels), { maxOutputLength: expected + 1 });
  if (raw.length !== expected) throw new Error('pixels missing');
  return { width, height };
}
