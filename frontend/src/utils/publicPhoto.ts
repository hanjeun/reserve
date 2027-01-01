import { MAX_IMAGE_REQUEST_BYTES } from './imageUploadPolicy';

// 브라우저에서 공개 사진을 보내기 전에 처리해요. 서버도 클라이언트 결과를 신뢰하지 않고 다시 확인해요.
function check(ok: boolean): asserts ok {
    if (!ok) throw new Error('Unsupported photo metadata');
}

function text(data: Uint8Array, offset: number, size: number) {
    return String.fromCharCode(...data.subarray(offset, offset + size));
}

function orientation(data: Uint8Array) {
    const start = text(data, 0, 6) === 'Exif\0\0' ? 6 : 0;
    const view = new DataView(data.buffer, data.byteOffset + start, data.length - start);
    const little = view.getUint16(0) === 0x4949;
    check((little || view.getUint16(0) === 0x4d4d) && view.getUint16(2, little) === 42);
    const dir = view.getUint32(4, little);
    const end = dir + 2 + view.getUint16(dir, little) * 12;
    check(dir >= 8 && end <= view.byteLength);
    let value = 0;
    for (let p = dir + 2; p < end; p += 12) {
        if (view.getUint16(p, little) !== 0x112) continue;
        check(view.getUint16(p + 2, little) === 3 && view.getUint32(p + 4, little) === 1);
        const next = view.getUint16(p + 8, little);
        check(next >= 1 && next <= 8 && (!value || value === next));
        value = next;
    }
    return value > 1 ? Uint8Array.of(77, 77, 0, 42, 0, 0, 0, 8, 0, 1, 1, 18, 0, 3, 0, 0, 0, 1, 0, value, 0, 0, 0, 0, 0, 0) : null;
}

function crc32(data: Uint8Array) {
    let crc = -1;
    for (const byte of data) {
        crc ^= byte;
        for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
    return ~crc >>> 0;
}

const pngChunks = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'bKGD', 'gAMA', 'cHRM', 'iCCP',
    'sRGB', 'sBIT', 'cICP', 'mDCV', 'cLLI', 'acTL', 'fcTL', 'fdAT']);
const webpChunks = new Set(['VP8 ', 'VP8L', 'ALPH', 'ICCP', 'ANIM', 'ANMF', 'VP8X']);

// 압축된 화소와 프레임은 복사만 해요. 캔버스로 변환하면 화질·투명도·애니메이션이 바뀔 수 있어요.
function photoWriter(bytes: Uint8Array) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    const output = new Uint8Array(bytes.length + 32);
    let size = 0;
    function write(chunk: Uint8Array) {
        output.set(chunk, size);
        size += chunk.length;
    }
    function copy(start: number, end: number) {
        check(start >= 0 && start <= end && end <= bytes.length);
        write(bytes.subarray(start, end));
    }
    return { bytes, view, copy, write, output, length: () => size, finish: () => output.subarray(0, size) };
}

type PhotoWriter = ReturnType<typeof photoWriter>;

function jpeg({ bytes, view, copy, write, finish }: PhotoWriter) {
    let exif = false;
    let pixels = false;
    copy(0, 2);
    for (let p = 2; p < bytes.length;) {
        check(bytes[p++] === 255);
        while (bytes[p] === 255) p++;
        const marker = bytes[p++];
        if (marker === 0xd9) {
            check(pixels);
            copy(p - 2, p);
            return finish();
        }
        const end = p + view.getUint16(p);
        const start = p + 2;
        check(marker >= 0xc0 && (marker < 0xd0 || marker > 0xd8) && end >= start && end <= bytes.length);
        if (marker === 0xe1 && end - start >= 6 && text(bytes, start, 6) === 'Exif\0\0') {
            check(!exif && !pixels);
            exif = true;
            const tag = orientation(bytes.subarray(start, end));
            if (tag) {
                write(Uint8Array.of(255, 225, 0, tag.length + 8));
                copy(start, start + 6);
                write(tag);
            }
        } else if (marker === 0xe0 && end - start >= 14 && text(bytes, start, 5) === 'JFIF\0') {
            write(Uint8Array.of(255, 224, 0, 16));
            copy(start, start + 12);
            write(Uint8Array.of(0, 0));
        } else if (marker < 0xe0 || (marker === 0xe2 && text(bytes, start, 12) === 'ICC_PROFILE\0')
            || (marker === 0xee && end - start === 12 && text(bytes, start, 5) === 'Adobe')) {
            copy(p - 2, end);
        }
        p = end;
        if (marker !== 0xda) continue;
        pixels = true;
        while (p < bytes.length) {
            if (bytes[p] !== 255) { p++; continue; }
            const next = bytes[p + 1];
            if (next !== 0 && (next < 0xd0 || next > 0xd7)) break;
            p += 2;
        }
        copy(end, p);
    }
    throw new Error('Incomplete jpeg');
}

function png({ bytes, view, copy, write, output, length, finish }: PhotoWriter) {
    let exif = false;
    let pixels = false;
    copy(0, 8);
    for (let p = 8; p < bytes.length;) {
        const end = p + 12 + view.getUint32(p);
        check(end <= bytes.length);
        const type = text(bytes, p + 4, 4);
        if (type === 'eXIf') {
            check(!exif && !pixels && crc32(bytes.subarray(p + 4, end - 4)) === view.getUint32(end - 4));
            exif = true;
            const tag = orientation(bytes.subarray(p + 8, end - 4));
            if (tag) {
                write(Uint8Array.of(0, 0, 0, tag.length));
                copy(p + 4, p + 8);
                write(tag);
                const checksum = new Uint8Array(4);
                new DataView(checksum.buffer).setUint32(0, crc32(output.subarray(length() - tag.length - 4, length())));
                write(checksum);
            }
        } else if (pngChunks.has(type)) {
            if (type === 'IDAT') pixels = true;
            copy(p, end);
            if (type === 'IEND') {
                check(pixels && end === p + 12);
                return finish();
            }
        } else check((bytes[p + 4] & 0x20) !== 0);
        p = end;
    }
    throw new Error('Incomplete png');
}

function webp({ bytes, view, copy, write, output, length: written, finish }: PhotoWriter) {
    let exif = false;
    let pixels = false;
    check(view.getUint32(4, true) === bytes.length - 8);
    copy(0, 12);
    let flags = 0;
    for (let p = 12; p < bytes.length;) {
        const length = view.getUint32(p + 4, true);
        const end = p + 8 + length + (length & 1);
        check(end <= bytes.length);
        const type = text(bytes, p, 4);
        if (type === 'EXIF') {
            check(!exif);
            exif = true;
            const tag = orientation(bytes.subarray(p + 8, p + 8 + length));
            if (tag) {
                check(flags !== 0);
                output[flags] |= 8;
                copy(p, p + 4);
                write(Uint8Array.of(tag.length, 0, 0, 0));
                write(tag);
            }
        } else if (webpChunks.has(type)) {
            if (type === 'VP8X') {
                check(!flags && length === 10);
                flags = written() + 8;
            }
            if (type === 'ANIM') check(length === 6);
            if (type === 'ANMF') {
                let frame = p + 24;
                check(frame < p + 8 + length);
                while (frame < p + 8 + length) {
                    check(['ALPH', 'VP8 ', 'VP8L'].includes(text(bytes, frame, 4)));
                    const n = view.getUint32(frame + 4, true);
                    frame += 8 + n + (n & 1);
                }
                check(frame === p + 8 + length);
            }
            if (type === 'ANMF' || type === 'VP8 ' || type === 'VP8L') pixels = true;
            copy(p, end);
            if (type === 'VP8X') output[flags] &= ~0x0c;
        }
        p = end;
    }
    check(pixels);
    new DataView(output.buffer).setUint32(4, written() - 8, true);
    return finish();
}

function gif({ bytes, copy, finish }: PhotoWriter) {
    let pixels = false;
    const palette = (bits: number) => (bits & 128) ? 3 * (2 << (bits & 7)) : 0;
    let p = 13 + palette(bytes[10]);
    copy(0, p);
    while (p < bytes.length) {
        const start = p;
        const kind = bytes[p++];
        if (kind === 0x3b) {
            check(pixels && p === bytes.length);
            copy(start, p);
            return finish();
        }
        check(kind === 0x21 || kind === 0x2c);
        if (kind === 0x2c) {
            pixels = true;
            p += 10 + palette(bytes[p + 8]);
        } else p++;
        while (bytes[p]) p += 1 + bytes[p];
        check(p++ < bytes.length);
        if (kind === 0x21) {
            const label = bytes[start + 1];
            if (label === 0xfe) continue;
            if (label === 0xff) {
                if (!['NETSCAPE2.0', 'ANIMEXTS1.0'].includes(text(bytes, start + 3, 11))) continue;
                check(p - start === 19 && bytes[start + 2] === 11 && bytes[start + 14] === 3 && bytes[start + 15] === 1);
            } else check(label === 0xf9 && p - start === 8 && bytes[start + 2] === 4);
        }
        copy(start, p);
    }
    throw new Error('Incomplete gif');
}

function strip(bytes: Uint8Array) {
    const writer = photoWriter(bytes);
    const { view } = writer;
    if (view.getUint16(0) === 0xffd8) return jpeg(writer);
    if (text(bytes, 0, 8) === '\x89PNG\r\n\x1a\n') return png(writer);
    if (text(bytes, 0, 4) === 'RIFF' && text(bytes, 8, 4) === 'WEBP') return webp(writer);
    if (['GIF87a', 'GIF89a'].includes(text(bytes, 0, 6))) return gif(writer);
    throw new Error('Invalid photo');
}

export async function publicPhoto(file: File) {
    check(file.size > 0 && file.size <= MAX_IMAGE_REQUEST_BYTES);
    const buffer = file.arrayBuffer ? await file.arrayBuffer() : await new Promise<ArrayBuffer>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as ArrayBuffer);
        reader.onerror = reader.onabort = () => reject(new Error('Unable to read photo'));
        reader.readAsArrayBuffer(file);
    });
    const bytes = new Uint8Array(buffer);
    const clean = strip(bytes);
    if (clean.length === bytes.length) {
        let i = 0;
        while (i < clean.length && clean[i] === bytes[i]) i++;
        if (i === clean.length) return file;
    }
    return new File([clean], file.name, { type: file.type, lastModified: file.lastModified });
}
