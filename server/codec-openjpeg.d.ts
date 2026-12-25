declare module "@cornerstonejs/codec-openjpeg/decodewasmjs" {
  interface J2KDecoder {
    getEncodedBuffer(length: number): Uint8Array;
    decode(): void;
    getFrameInfo(): { width: number; height: number; bitsPerSample: number };
    getDecodedBuffer(): Uint8Array;
    delete(): void;
  }
  export default function openjpeg(options?: { print?: (line: string) => void }): Promise<{ J2KDecoder: new () => J2KDecoder }>;
}
