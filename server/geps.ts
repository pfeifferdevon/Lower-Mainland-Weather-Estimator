import openjpeg from "@cornerstonejs/codec-openjpeg/decodewasmjs";

/**
 * Reads single grid points from Environment Canada's global ensemble files (GRIB2, one message per ensemble
 * member, JPEG 2000 packing, 0.5 degree grid from 90 S, 0 E).
 */
const WIDTH = 720;
const HEIGHT = 361;

export const gridIndex = (lat: number, lon: number) => (lat + 90) * 2 * WIDTH + ((lon + 360) % 360) * 2;

let codec: ReturnType<typeof openjpeg> | undefined;

/** GRIB stores signed integers as sign and magnitude. */
const signed16 = (n: number) => (n & 0x8000 ? -(n & 0x7fff) : n);

/** Values at the given grid points, by ensemble member (0 is the control run). */
export async function readMembers(file: Uint8Array, points: number[]): Promise<number[][]> {
  const j2k = await (codec ??= openjpeg({ print: () => {} }));
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const members: number[][] = [];
  for (let at = 0; at < file.length; ) {
    if (view.getUint32(at) !== 0x47524942 || view.getUint8(at + 7) !== 2) throw new Error("Not a GRIB2 file");
    const end = at + Number(view.getBigUint64(at + 8));
    let member = -1;
    let scale = { reference: 0, binary: 0, decimal: 0 };
    let data: Uint8Array | undefined;
    for (let s = at + 16; s < end - 4; s += view.getUint32(s)) {
      const section = view.getUint8(s + 4);
      if (section === 3 && (view.getUint32(s + 30) !== WIDTH || view.getUint32(s + 34) !== HEIGHT || view.getUint8(s + 71) !== 0x40)) {
        throw new Error("Unexpected forecast grid");
      }
      // Templates 4.1 and 4.11 (ensemble member) both hold the member number in octet 36.
      if (section === 4) member = view.getUint8(s + 35);
      if (section === 5) {
        if (view.getUint16(s + 9) !== 40) throw new Error("Unexpected forecast packing");
        scale = { reference: view.getFloat32(s + 11), binary: signed16(view.getUint16(s + 15)), decimal: signed16(view.getUint16(s + 17)) };
      }
      if (section === 7) data = file.subarray(s + 5, s + view.getUint32(s));
    }
    if (member < 0 || !data) throw new Error("Incomplete forecast message");
    const at10 = 10 ** scale.decimal;
    if (data.length === 0) {
      // A field with one value everywhere has no packed data.
      members[member] = points.map(() => scale.reference / at10);
    } else {
      const decoder = new j2k.J2KDecoder();
      try {
        decoder.getEncodedBuffer(data.length).set(data);
        decoder.decode();
        const { width, height, bitsPerSample } = decoder.getFrameInfo();
        if (width !== WIDTH || height !== HEIGHT) throw new Error("Unexpected forecast image");
        const raw = decoder.getDecodedBuffer();
        const value = (i: number) => (bitsPerSample > 8 ? raw[2 * i]! | (raw[2 * i + 1]! << 8) : raw[i]!);
        members[member] = points.map((i) => (scale.reference + value(i) * 2 ** scale.binary) / at10);
      } finally {
        decoder.delete();
      }
    }
    at = end;
    // Unpacking takes a moment, so let waiting requests through between members.
    await new Promise(setImmediate);
  }
  return members;
}
