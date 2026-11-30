import assert from 'node:assert/strict';
import zlib from 'node:zlib';

/** An 8-bit, non-interlaced PNG as `{ width, height, channels, data }`, rows unfiltered. */
export function decodePng(buf) {
    assert.equal(buf.readUInt32BE(0), 0x89504e47, 'not a PNG');
    let off = 8;
    let width = 0; let height = 0; let depth = 0; let colour = 0; let interlace = 0;
    const idat = [];
    while (off < buf.length) {
        const len = buf.readUInt32BE(off);
        const tag = buf.toString('ascii', off + 4, off + 8);
        const data = buf.subarray(off + 8, off + 8 + len);
        if (tag === 'IHDR') {
            width = data.readUInt32BE(0);
            height = data.readUInt32BE(4);
            depth = data[8]; colour = data[9]; interlace = data[12];
        } else if (tag === 'IDAT') idat.push(data);
        else if (tag === 'IEND') break;
        off += 12 + len;
    }
    assert.equal(depth, 8, `unsupported bit depth ${depth}`);
    assert.equal(interlace, 0, 'unsupported interlaced PNG');
    const channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[colour];
    assert.ok(channels, `unsupported colour type ${colour}`);

    const raw = zlib.inflateSync(Buffer.concat(idat));
    const stride = width * channels;
    const out = Buffer.alloc(height * stride);
    let p = 0;
    for (let y = 0; y < height; y++) {
        const filter = raw[p++];
        const line = raw.subarray(p, p + stride);
        p += stride;
        const cur = out.subarray(y * stride, (y + 1) * stride);
        const prev = y ? out.subarray((y - 1) * stride, y * stride) : null;
        for (let x = 0; x < stride; x++) {
            const a = x >= channels ? cur[x - channels] : 0;
            const b = prev ? prev[x] : 0;
            const c = prev && x >= channels ? prev[x - channels] : 0;
            let v = line[x];
            if (filter === 1) v += a;
            else if (filter === 2) v += b;
            else if (filter === 3) v += (a + b) >> 1;
            else if (filter === 4) {
                const guess = a + b - c;
                const pa = Math.abs(guess - a); const pb = Math.abs(guess - b); const pc = Math.abs(guess - c);
                v += (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c);
            }
            cur[x] = v & 0xff;
        }
    }
    return { width, height, channels, data: out };
}
