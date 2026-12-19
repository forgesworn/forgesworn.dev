import { QrCapacityError } from './errors.js';
export { QrCapacityError } from './errors.js';
import { ALIGNMENT_CENTRES, EC_BLOCKS } from './tables.js';
/** True if the module at column `x`, row `y` is dark; false outside the symbol (the quiet zone is light). */
export function isDark(qr, x, y) {
    return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < qr.size && y < qr.size &&
        qr.modules[y * qr.size + x] === 1;
}
export const ALPHANUMERIC = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';
export const EC_ORDER = ['L', 'M', 'Q', 'H'];
const EC_FORMAT_BITS = { L: 1, M: 0, Q: 3, H: 2 };
const MODES = ['numeric', 'alphanumeric', 'byte'];
const MODE_BITS = { numeric: 1, alphanumeric: 2, byte: 4 };
export const COUNT_BITS = {
    numeric: [10, 12, 14],
    alphanumeric: [9, 11, 13],
    byte: [8, 16, 16],
};
const ECI_MODE = 7;
const ECI_UTF8 = 26;
/** Encodes text (as UTF-8 where byte mode is needed) or bytes as one QR code. */
export function encode(data, options = {}) {
    if (typeof data !== 'string' && !isBytes(data)) {
        throw new TypeError(`encode takes a string or a Uint8Array, not ${describe(data)}`);
    }
    // null means no options, as undefined does.
    if (options === null)
        options = {};
    const ecc = options.ecc ?? 'M';
    if (!EC_ORDER.includes(ecc))
        throw new RangeError(`Unknown error correction level: ${String(ecc)}`);
    const mask = options.mask;
    if (mask !== undefined && !(Number.isInteger(mask) && mask >= 0 && mask <= 7)) {
        throw new RangeError('Mask must be an integer from 0 to 7');
    }
    const fixedVersion = options.version;
    if (fixedVersion !== undefined && !validVersion(fixedVersion)) {
        throw new RangeError('Version must be an integer from 1 to 40');
    }
    const minVersion = options.minVersion ?? 1;
    if (!validVersion(minVersion))
        throw new RangeError('minVersion must be an integer from 1 to 40');
    if (fixedVersion !== undefined && fixedVersion < minVersion)
        throw new RangeError('Version is below minVersion');
    checkMode(data, options.mode);
    // Input no version can hold is refused before anything is built from it.
    if (data.length > maxInput(data, options.mode, ecc, fixedVersion ?? 40)) {
        throw new QrCapacityError(fixedVersion === undefined
            ? `Data does not fit any version at level ${ecc}`
            : `Data does not fit version ${fixedVersion} at level ${ecc}`);
    }
    // One segment for bytes or a named mode; otherwise the cheapest mix, which
    // can differ by count field band, so it is worked out per band as needed.
    const single = singlePart(data, options.mode);
    const text = single ? undefined : analyse(data);
    const plans = [];
    const plan = (version) => {
        const band = countBand(version);
        return (plans[band] ??= text ? optimalParts(text, band) : [single]);
    };
    const fits = (version) => {
        const capacity = dataCodewords(version, ecc) * 8;
        // The data bits alone, at each character's cheapest mode, bound every segmentation from below.
        if (text && text.floor > capacity)
            return false;
        return streamLength(plan(version), version, options.eci === true) <= capacity;
    };
    let version = fixedVersion ?? 0;
    if (fixedVersion === undefined) {
        for (let v = minVersion; v <= 40 && version === 0; v++)
            if (fits(v))
                version = v;
        if (version === 0)
            throw new QrCapacityError(`Data does not fit any version at level ${ecc}`);
    }
    else if (!fits(version)) {
        throw new QrCapacityError(`Data does not fit version ${version} at level ${ecc}`);
    }
    const parts = plan(version);
    const band = countBand(version);
    const capacity = dataCodewords(version, ecc) * 8;
    const codewords = writeParts(parts, band, capacity / 8, options.eci === true);
    const stream = interleave(codewords, version, ecc);
    let chosen;
    let modules;
    if (mask === undefined) {
        ({ chosen, modules } = selectMask(version, ecc, stream));
    }
    else {
        const grid = new Grid(version);
        grid.placeData(stream);
        chosen = mask;
        modules = grid.render(ecc, mask);
    }
    const segments = parts.map((p) => ({ mode: p.mode, count: p.data.length }));
    const mode = MODES[Math.max(...parts.map((p) => MODES.indexOf(p.mode)))];
    return { version, ecc, mask: chosen, mode, segments, size: 17 + 4 * version, modules };
}
/** A Uint8Array (a Buffer is one), also from another realm, where instanceof would say no. */
function isBytes(value) {
    return Object.prototype.toString.call(value) === '[object Uint8Array]';
}
/** A short name for a wrong argument, for error messages. */
function describe(value) {
    if (value === null || value === undefined)
        return String(value);
    if (Array.isArray(value))
        return 'an array';
    const name = typeof value === 'object' ? Object.prototype.toString.call(value).slice(8, -1) : typeof value;
    return `${/^[AEIOU]/.test(name) ? 'an' : 'a'} ${name}`;
}
function validVersion(v) {
    return Number.isInteger(v) && v >= 1 && v <= 40;
}
export function countBand(version) {
    return version <= 9 ? 0 : version <= 26 ? 1 : 2;
}
/** Rejects a mode name that is not one, and a mode other than byte for bytes. */
function checkMode(data, requested) {
    if (requested !== undefined && !MODES.includes(requested))
        throw new RangeError(`Unknown mode: ${String(requested)}`);
    if (typeof data !== 'string' && requested !== undefined && requested !== 'byte') {
        throw new RangeError('Bytes can only be encoded in byte mode');
    }
}
/**
 * The most bytes (for bytes) or UTF-16 code units (for text) that any version
 * up to `highest` can hold at level `ecc`; longer input cannot fit, whatever
 * its characters. Only a lower bound on the bits is used, so nothing that
 * fits is refused:
 *
 * - After the 4-bit mode indicator and a count field, a byte costs 8 bits, a
 *   digit at least 10/3, an alphanumeric character 5.5. A text character that
 *   needs more than one UTF-16 code unit or UTF-8 byte costs more than that
 *   per unit, so units and bytes bound the characters from above.
 * - The count field is taken at the highest version's band, and the capacity
 *   at the highest version. Capacity grows by at least 6 codewords (48 bits)
 *   a version and the count field by at most 8 bits across the bands (byte
 *   mode, 8 to 16), so what fits at a lower version fits within the bound
 *   for the highest.
 * - Text with no named mode is bounded at the cheapest mode and the
 *   narrowest count field, 10/3 bits a unit.
 */
function maxInput(data, requested, ecc, highest) {
    const available = dataCodewords(highest, ecc) * 8 - 4;
    const band = countBand(highest);
    const mode = typeof data === 'string' ? requested : 'byte';
    if (mode === 'byte')
        return Math.floor((available - COUNT_BITS.byte[band]) / 8);
    if (mode === 'numeric')
        return Math.floor(((available - COUNT_BITS.numeric[band]) * 3) / 10);
    if (mode === 'alphanumeric')
        return Math.floor(((available - COUNT_BITS.alphanumeric[band]) * 2) / 11);
    return Math.floor(((available - Math.min(...MODES.map((m) => COUNT_BITS[m][band]))) * 3) / 10);
}
/** The one segment for bytes or a requested mode, or undefined when the encoder should choose. */
function singlePart(data, requested) {
    if (typeof data !== 'string')
        return { mode: 'byte', data };
    if (requested === 'numeric') {
        if (!/^[0-9]*$/.test(data))
            throw new RangeError('Numeric mode takes digits only');
        return { mode: requested, data };
    }
    if (requested === 'alphanumeric') {
        for (const c of data)
            if (!ALPHANUMERIC.includes(c))
                throw new RangeError(`Not in the alphanumeric set: ${c}`);
        return { mode: requested, data };
    }
    // No competing segmentation can save bits for either of these inputs.
    if (requested === 'byte' || !/[0-9A-Z $%*+./:-]/.test(data))
        return { mode: 'byte', data: utf8(data) };
    if (/^[0-9]+$/.test(data))
        return { mode: 'numeric', data };
    return undefined;
}
/** Bits of the whole stream before the terminator: one ECI designator if any, then each segment. */
function streamLength(parts, version, eci) {
    const band = countBand(version);
    let total = eci && parts.some((p) => p.mode === 'byte') ? 12 : 0;
    for (const { mode, data } of parts) {
        const countBits = COUNT_BITS[mode][band];
        if (data.length >= 2 ** countBits)
            return Infinity;
        total += 4 + countBits + dataLength(mode, data.length);
    }
    return total;
}
function dataLength(mode, n) {
    if (mode === 'numeric')
        return Math.floor(n / 3) * 10 + [0, 4, 7][n % 3];
    if (mode === 'alphanumeric')
        return Math.floor(n / 2) * 11 + (n % 2) * 6;
    return n * 8;
}
function writeParts(parts, band, capacity, eci) {
    // A field of at most 16 bits starting at any bit offset spans at most
    // three bytes. Two spare bytes let the final write use the same window.
    const words = new Uint8Array(capacity + 2);
    let offset = 0;
    function write(value, length) {
        const i = offset >>> 3;
        const field = value << (24 - (offset & 7) - length);
        words[i] |= field >>> 16;
        words[i + 1] = field >>> 8;
        words[i + 2] = field;
        offset += length;
    }
    if (eci && parts.some(p => p.mode === 'byte'))
        write((ECI_MODE << 8) | ECI_UTF8, 12);
    for (const { mode, data } of parts) {
        write(MODE_BITS[mode], 4);
        write(data.length, COUNT_BITS[mode][band]);
        if (typeof data !== 'string') {
            for (let i = 0; i < data.length; i++)
                write(data[i], 8);
        }
        else if (mode === 'numeric') {
            for (let i = 0; i < data.length; i += 3) {
                const count = Math.min(data.length - i, 3);
                let value = data.charCodeAt(i) - 48;
                if (count > 1)
                    value = value * 10 + data.charCodeAt(i + 1) - 48;
                if (count > 2)
                    value = value * 10 + data.charCodeAt(i + 2) - 48;
                write(value, count * 3 + 1);
            }
        }
        else {
            for (let i = 0; i < data.length; i += 2) {
                const a = ALPHANUMERIC.indexOf(data[i]);
                if (i + 1 < data.length)
                    write(a * 45 + ALPHANUMERIC.indexOf(data[i + 1]), 11);
                else
                    write(a, 6);
            }
        }
    }
    // The zero-filled tail already holds the terminator (up to four bits)
    // and byte alignment. Only the alternating pad codewords remain.
    for (let i = Math.ceil((offset + 4) / 8), pad = 0xec; i < capacity; i++, pad ^= 0xec ^ 0x11)
        words[i] = pad;
    return words;
}
function analyse(text) {
    // Every byte of a multi-byte character requires byte mode. A segment
    // boundary inside it would only add a header, so bytes suffice here.
    const bytes = utf8(text);
    const kinds = new Uint8Array(bytes.length);
    let sixths = 0;
    for (let i = 0; i < bytes.length; i++) {
        const c = bytes[i];
        const kind = c >= 48 && c <= 57 ? 0 : c < 128 && ALPHANUMERIC.includes(String.fromCharCode(c)) ? 1 : 2;
        kinds[i] = kind;
        sixths += kind === 0 ? 20 : kind === 1 ? 33 : 48;
    }
    return { bytes, kinds, floor: sixths / 6 };
}
/** The segments with the fewest bits at this band, with SPEC.md's tie-breaks. */
function optimalParts({ bytes, kinds }, band) {
    // The cost is lexicographic in (bits, segments). The floor check
    // admits fewer than 7100 bytes, so a bit always outweighs all headers.
    const bit = 8192;
    const numeric = (4 + COUNT_BITS.numeric[band]) * bit + 1;
    const alpha = (4 + COUNT_BITS.alphanumeric[band]) * bit + 1;
    const byte = (4 + COUNT_BITS.byte[band]) * bit + 1;
    const plan = new Uint8Array(bytes.length);
    // Keep only the next suffix's costs for each open segment. Numeric
    // counts are modulo three, alphanumeric counts modulo two.
    let n0 = 0, n1 = 0, n2 = 0, even = 0, odd = 0, binary = 0;
    for (let i = bytes.length - 1; i >= 0; i--) {
        const digit = kinds[i] === 0, alnum = kinds[i] !== 2;
        const a = digit ? n1 + 4 * bit : Infinity;
        const b = digit ? n2 + 3 * bit : Infinity;
        const c = digit ? n0 + 3 * bit : Infinity;
        const e = alnum ? odd + 6 * bit : Infinity;
        const o = alnum ? even + 5 * bit : Infinity;
        const d = binary + 8 * bit;
        const best = Math.min(a + numeric, e + alpha, d + byte);
        const mode = best === a + numeric ? 0 : best === e + alpha ? 1 : 2;
        // Low two bits choose a new segment. Each higher bit says whether
        // to continue one of the six states instead. Numeric wins all ties,
        // alphanumeric beats byte, and reopening the same mode costs more.
        let flags = mode;
        if (a <= best)
            flags |= 4;
        if (b <= best)
            flags |= 8;
        if (c <= best)
            flags |= 16;
        if (e < best || (e === best && mode === 2))
            flags |= 32;
        if (o < best || (o === best && mode === 2))
            flags |= 64;
        if (d < best)
            flags |= 128;
        plan[i] = flags;
        n0 = Math.min(best, a);
        n1 = Math.min(best, b);
        n2 = Math.min(best, c);
        even = Math.min(best, e);
        odd = Math.min(best, o);
        binary = Math.min(best, d);
    }
    const parts = [];
    for (let start = 0; start < bytes.length;) {
        const m = plan[start] & 3;
        let flag = m === 0 ? 8 : m === 1 ? 64 : 128;
        let end = start + 1;
        while (end < bytes.length && (plan[end] & flag)) {
            flag = flag === 16 ? 4 : flag === 64 ? 32 : flag === 128 ? 128 : flag * 2;
            end++;
        }
        const data = bytes.subarray(start, end);
        parts.push({ mode: MODES[m], data: m === 2 ? data : String.fromCharCode(...data) });
        start = end;
    }
    return parts;
}
/** Code points of `text`, with lone surrogates as U+FFFD (as TextEncoder does). */
function codePoints(text) {
    const out = [];
    for (let i = 0; i < text.length; i++) {
        let c = text.charCodeAt(i);
        if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
            const d = text.charCodeAt(i + 1);
            if (d >= 0xdc00 && d <= 0xdfff) {
                c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00);
                i++;
            }
        }
        out.push(c >= 0xd800 && c <= 0xdfff ? 0xfffd : c);
    }
    return out;
}
function encodeUtf8(cps) {
    const out = [];
    for (const c of cps) {
        if (c < 0x80)
            out.push(c);
        else if (c < 0x800)
            out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
        else if (c < 0x10000)
            out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
        else
            out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    return Uint8Array.from(out);
}
/** UTF-8 bytes of `text`, with lone surrogates as U+FFFD (as TextEncoder does). */
export function utf8(text) {
    return typeof TextEncoder === 'undefined' ? encodeUtf8(codePoints(text)) : new TextEncoder().encode(text);
}
export function blocksFor(version, ecc) {
    return EC_BLOCKS[version - 1][EC_ORDER.indexOf(ecc)];
}
function dataCodewords(version, ecc) {
    const [, g1, d1, g2] = blocksFor(version, ecc);
    return g1 * d1 + g2 * (d1 + 1);
}
// Reed-Solomon over GF(256), primitive polynomial x^8 + x^4 + x^3 + x^2 + 1.
export const EXP = new Uint8Array(512);
export const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100)
        x ^= 0x11d;
}
for (let i = 255; i < 512; i++)
    EXP[i] = EXP[i - 255];
export function gfMul(a, b) {
    return a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]];
}
/** Monic generator polynomial of the given degree, highest coefficient first. */
function generator(degree) {
    let poly = new Uint8Array([1]);
    for (let i = 0; i < degree; i++) {
        const next = new Uint8Array(poly.length + 1);
        for (let j = 0; j < poly.length; j++) {
            next[j] ^= poly[j];
            next[j + 1] ^= gfMul(poly[j], EXP[i]);
        }
        poly = next;
    }
    return poly;
}
// One row per possible leading byte. A generator has at most 31
// coefficients, so eight 32-bit words hold any scaled polynomial.
const products = [];
function interleave(codewords, version, ecc) {
    const [degree, short, width, long] = blocksFor(version, ecc);
    let table = products[degree];
    if (!table) {
        const poly = generator(degree);
        table = products[degree] = new Uint32Array(256 * 8);
        for (let v = 1; v < 256; v++) {
            for (let k = 0; k <= degree; k++)
                table[v * 8 + (k >>> 2)] |= gfMul(poly[k], v) << ((k & 3) * 8);
        }
    }
    const blocks = short + long;
    const length = width * blocks + long;
    const out = new Uint8Array(length + blocks * degree);
    const row = new Uint8Array(width + 1 + 32);
    const view = new DataView(row.buffer);
    const words = Math.ceil((degree + 1) / 4);
    for (let b = 0, p = 0; b < blocks; b++) {
        const count = width + (b < short ? 0 : 1);
        for (let k = 0; k < count; k++) {
            row[k] = codewords[p++];
            out[k * blocks + b - (k === width ? short : 0)] = row[k];
        }
        // Divide the zero-extended data in place, cancelling the leading
        // coefficient at each step. DataView permits unaligned XORs.
        row.fill(0, count);
        for (let k = 0; k < count; k++) {
            const start = row[k] * 8;
            for (let j = 0; j < words; j++) {
                const at = k + j * 4;
                view.setUint32(at, view.getUint32(at, true) ^ table[start + j], true);
            }
        }
        for (let k = 0; k < degree; k++)
            out[length + b + k * blocks] = row[count + k];
    }
    return out;
}
/** Format information coordinates (x, y) for bits 0 to 14, beside the top-left finder. */
export const FORMAT_COORDS = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
];
const PLACEMENTS = [];
/**
 * The modules of a version that carry the bit stream, in the order the
 * standard places it: two columns at a time from the right, snaking up and
 * down, skipping the function patterns. Each is y * 256 + x. Worked out once
 * a version and kept.
 */
export function placement(version) {
    let places = PLACEMENTS[version];
    if (places === undefined) {
        const grid = new Layout(version);
        const size = grid.size;
        const found = new Uint16Array(size * size);
        let count = 0;
        let upward = true;
        for (let right = size - 1; right >= 1; right -= 2) {
            if (right === 6)
                right = 5;
            for (let step = 0; step < size; step++) {
                const y = upward ? size - 1 - step : step;
                for (let i = 0; i < 2; i++) {
                    const x = right - i;
                    if (!grid.isReserved(x, y))
                        found[count++] = (y << 8) | x;
                }
            }
            upward = !upward;
        }
        places = found.subarray(0, count);
        PLACEMENTS[version] = places;
    }
    return places;
}
class Layout {
    size;
    base;
    reserved;
    version;
    constructor(version) {
        this.version = version;
        this.size = 17 + 4 * version;
        this.base = new Uint8Array(this.size * this.size);
        this.reserved = new Uint8Array(this.size * this.size);
        const s = this.size;
        this.finder(0, 0);
        this.finder(s - 7, 0);
        this.finder(0, s - 7);
        this.fn(8, s - 8, 1);
        const centres = ALIGNMENT_CENTRES[version - 1];
        for (const cy of centres) {
            for (const cx of centres) {
                if (this.reserved[cy * s + cx])
                    continue;
                for (let dy = -2; dy <= 2; dy++) {
                    for (let dx = -2; dx <= 2; dx++) {
                        this.fn(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1 ? 1 : 0);
                    }
                }
            }
        }
        for (let i = 8; i < s - 8; i++) {
            if (!this.reserved[6 * s + i])
                this.fn(i, 6, i % 2 === 0 ? 1 : 0);
            if (!this.reserved[i * s + 6])
                this.fn(6, i, i % 2 === 0 ? 1 : 0);
        }
        for (let i = 0; i < 15; i++) {
            const [x, y] = FORMAT_COORDS[i];
            this.fn(x, y, 0);
            if (i < 8)
                this.fn(s - 1 - i, 8, 0);
            else
                this.fn(8, s - 7 + (i - 8), 0);
        }
        if (version >= 7) {
            for (let i = 0; i < 6; i++) {
                for (let j = 0; j < 3; j++) {
                    this.fn(i, s - 11 + j, 0);
                    this.fn(s - 11 + j, i, 0);
                }
            }
        }
    }
    /** True for finder, separator, timing, alignment, format and version modules. */
    isReserved(x, y) {
        return this.reserved[y * this.size + x] === 1;
    }
    fn(x, y, dark) {
        this.base[y * this.size + x] = dark;
        this.reserved[y * this.size + x] = 1;
    }
    finder(left, top) {
        for (let dy = -1; dy <= 7; dy++) {
            for (let dx = -1; dx <= 7; dx++) {
                const x = left + dx;
                const y = top + dy;
                if (x < 0 || y < 0 || x >= this.size || y >= this.size)
                    continue;
                const ring = Math.max(Math.abs(dx - 3), Math.abs(dy - 3));
                this.fn(x, y, ring !== 2 && ring !== 4 ? 1 : 0);
            }
        }
    }
}
export class Grid extends Layout {
    /** Zigzag placement of the final codeword stream. Remainder bits are light. */
    placeData(stream) {
        const positions = placement(this.version);
        const end = Math.min(positions.length, stream.length * 8);
        for (let i = 0; i < end; i++) {
            const pos = positions[i];
            this.base[(pos >>> 8) * this.size + (pos & 255)] = (stream[i >>> 3] >>> (7 - (i & 7))) & 1;
        }
    }
    /** A copy with the data masked and the format and version information drawn. */
    render(ecc, mask) {
        const s = this.size;
        const out = this.base.slice();
        for (let y = 0; y < s; y++) {
            for (let x = 0; x < s; x++) {
                if (!this.reserved[y * s + x] && maskBit(mask, x, y))
                    out[y * s + x] ^= 1;
            }
        }
        const format = formatBits(ecc, mask);
        for (let i = 0; i < 15; i++) {
            const bit = (format >>> i) & 1;
            const [x, y] = FORMAT_COORDS[i];
            out[y * s + x] = bit;
            if (i < 8)
                out[8 * s + (s - 1 - i)] = bit;
            else
                out[(s - 7 + (i - 8)) * s + 8] = bit;
        }
        if (this.version >= 7) {
            const info = versionBits(this.version);
            for (let k = 0; k < 18; k++) {
                const bit = (info >>> k) & 1;
                const i = Math.floor(k / 3);
                const j = k % 3;
                out[(s - 11 + j) * s + i] = bit;
                out[i * s + (s - 11 + j)] = bit;
            }
        }
        return out;
    }
}
export function maskBit(mask, x, y) {
    switch (mask) {
        case 0: return (x + y) % 2 === 0;
        case 1: return y % 2 === 0;
        case 2: return x % 3 === 0;
        case 3: return (x + y) % 3 === 0;
        case 4: return (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0;
        case 5: return ((x * y) % 2) + ((x * y) % 3) === 0;
        case 6: return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
        default: return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
    }
}
export function formatBits(ecc, mask) {
    const data = (EC_FORMAT_BITS[ecc] << 3) | mask;
    let rem = data;
    for (let i = 0; i < 10; i++)
        rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    return ((data << 10) | rem) ^ 0x5412;
}
export function versionBits(version) {
    let rem = version;
    for (let i = 0; i < 12; i++)
        rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    return (version << 12) | rem;
}
// For every group of 16 module positions, store one word per row then
// one per column. Each direction can then be scored with the same shifts.
function put(words, size, x, y, bit) {
    words[(x >>> 4) * size * 2 + y] |= bit << (x & 15);
    words[(y >>> 4) * size * 2 + size + x] |= bit << (y & 15);
}
function packed(modules, size) {
    const words = new Uint32Array(2 * size * (Math.ceil(size / 16) + 1));
    for (let y = 0, i = 0; y < size; y++) {
        for (let x = 0; x < size; x++)
            put(words, size, x, y, modules[i++]);
    }
    extend(words, size);
    return words;
}
// Each word needs four preceding and ten following modules for runs
// crossing the boundary. The preceding group has already shifted left.
// One empty group at the end supplies zeros to the last real group.
function extend(words, size) {
    const step = size * 2;
    for (let i = 0; i < words.length - step; i++) {
        const before = i < step ? 0 : (words[i - step] >>> 16) & 15;
        words[i] = before | (words[i] << 4) | (words[i + step] << 20);
    }
}
// Bound retained mask data even if an application cycles through all 40 versions.
const templates = [];
function selectMask(version, ecc, stream) {
    const size = 17 + version * 4;
    let table = templates[version % 8];
    if (table?.version !== version) {
        const layout = new Grid(version);
        const masks = [];
        for (let m = 0; m < 8; m++)
            masks.push(packed(layout.render('M', m), size));
        // Cache the two destinations of each bit. Each half holds a
        // 12-bit word index (at most 11 * 354 + 176 = 4070) and a shift.
        // The column half omits its constant offset of one side length.
        const positions = placement(version);
        const targets = new Uint32Array(positions.length);
        for (let i = 0; i < positions.length; i++) {
            const x = positions[i] & 255, y = positions[i] >>> 8;
            const row = (x >>> 4) * size * 2 + y;
            const column = (y >>> 4) * size * 2 + x;
            targets[i] = row | ((x & 15) << 12) | (column << 16) | ((y & 15) << 28);
        }
        table = templates[version % 8] = { version, masks, targets };
    }
    const data = new Uint32Array(table.masks[0].length);
    const targets = table.targets;
    for (let i = 0; i < stream.length * 8; i++) {
        const at = targets[i];
        const bit = (stream[i >>> 3] >>> (7 - (i & 7))) & 1;
        data[at & 4095] |= bit << ((at >>> 12) & 15);
        data[size + ((at >>> 16) & 4095)] |= bit << (at >>> 28);
    }
    // The BCH code is linear. Changing level flips the same format bits
    // for all eight masks, so apply the difference to the shared plane.
    if (ecc !== 'M') {
        const delta = formatBits(ecc, 0) ^ formatBits('M', 0);
        for (let i = 0; i < 15; i++) {
            const bit = (delta >>> i) & 1;
            const [x, y] = FORMAT_COORDS[i];
            put(data, size, x, y, bit);
            put(data, size, i < 8 ? size - 1 - i : 8, i < 8 ? 8 : size - 15 + i, bit);
        }
    }
    extend(data, size);
    let best = Infinity, chosen = 0;
    for (let m = 0; m < 8; m++) {
        const score = packedPenalty(data, table.masks[m], size, best);
        if (score < best) {
            chosen = m;
            best = score;
        }
    }
    const modules = new Uint8Array(size * size);
    const mask = table.masks[chosen];
    for (let y = 0, i = 0; y < size; y++) {
        for (let x = 0; x < size; x += 16) {
            const j = (x >>> 4) * size * 2 + y;
            const bits = (data[j] ^ mask[j]) >>> 4;
            for (let b = 0; b < 16 && x + b < size; b++)
                modules[i++] = (bits >>> b) & 1;
        }
    }
    return { chosen, modules };
}
let bitCounts;
/** Limit start positions to those with a complete window inside this symbol. */
function low(n) {
    return (1 << Math.min(16, Math.max(0, n))) - 1;
}
/** Mask penalty on a finished grid, also used to test arbitrary patterns. */
export function penalty(modules, size, limit = Infinity) {
    const words = packed(modules, size);
    return packedPenalty(words, new Uint32Array(words.length), size, limit);
}
function packedPenalty(data, mask, size, limit) {
    if (!bitCounts) {
        bitCounts = new Uint8Array(65536);
        for (let i = 1; i < 65536; i++)
            bitCounts[i] = 1 + bitCounts[i & (i - 1)];
    }
    const pop = bitCounts;
    let score = 0, dark = 0;
    const step = size * 2;
    for (let x = 0, base = 0; x < size; x += 16, base += step) {
        const remaining = size - x;
        const two = low(remaining - 1), five = low(remaining - 4);
        const left = low(remaining - 6) & (x === 0 ? ~15 : ~0), right = low(remaining - 10);
        const first = x === 0 ? 1 : 0;
        let previous = 0;
        for (let i = 0; i < step; i++) {
            const word = data[base + i] ^ mask[base + i];
            const bits = word >>> 4;
            // Each five-module window costs one, plus two at the start of a run.
            const same = ~(bits ^ (bits >>> 1));
            const triple = same & (same >>> 1);
            const runs = triple & (triple >>> 2) & five;
            const starts = runs & (first | ((word >>> 3) ^ bits));
            // Count a 1011101 core once if either four-light run fits.
            const core = bits & (bits >>> 2) & (bits >>> 3) & (bits >>> 4) & (bits >>> 6) & ~((bits >>> 1) | (bits >>> 5));
            const before = word | (word >>> 1), after = bits | (bits >>> 1);
            const quiet = (left & ~(before | (before >>> 2))) | (right & ~((after >>> 7) | (after >>> 9)));
            score += pop[runs] + 2 * pop[starts] + 40 * pop[core & quiet];
            if (i < size) {
                dark += pop[bits & 65535];
                if (i > 0) {
                    const changed = previous ^ bits;
                    score += 3 * pop[same & ~(changed | (changed >>> 1)) & two];
                }
                previous = bits;
            }
        }
        // Further penalties cannot make this candidate win, even on a tie.
        if (score >= limit)
            return score;
    }
    const total = size * size;
    return score + Math.floor(Math.abs(dark * 2 - total) * 10 / total) * 10;
}
