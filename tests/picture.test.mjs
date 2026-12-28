import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {crc32} from 'node:zlib';
import {stripMetadata} from '../worker/picture.mjs';

const marker=Buffer.from('Camera serial and GPS test data');
const concat=(...parts)=>Buffer.concat(parts);
const bytes=(...n)=>Buffer.from(n);
const image=file=>readFileSync(new URL('../src/'+file,import.meta.url));
const clean=(src,ext)=>Buffer.from(stripMetadata(new Uint8Array(src),ext));
function verify(sample,ext) {
  const safe=clean(sample,ext);
  assert(!safe.includes(marker));
  assert.deepEqual(clean(safe,ext),safe);
  assert.throws(()=>clean(safe.subarray(0,safe.length-5),ext),{status:400});
  return safe;
}
const be=n=>{const out=Buffer.alloc(4);out.writeUInt32BE(n);return out;};
const le=n=>{const out=Buffer.alloc(4);out.writeUInt32LE(n);return out;};
const pngChunk=(type,data)=>{
  const value=concat(Buffer.from(type),data);
  return concat(be(data.length),value,be(crc32(value)));
};
test('PNG drops comments, embedded EXIF and trailing bytes, preserving pixel data',()=>{
  const base=clean(image('public/wasd-192.png'),'png');
  const src=concat(base.subarray(0,33),pngChunk('tEXt',concat(Buffer.from('Comment\0'),marker)),
    pngChunk('eXIf',marker),base.subarray(33),marker);
  assert.deepEqual(verify(src,'png'),base);
  const large=Buffer.from(base);
  large.writeUInt32BE(12000,16);
  assert.throws(()=>clean(large,'png'),{status:400});
  const huge=Buffer.from(base);
  huge.writeUInt32BE(7000,16);huge.writeUInt32BE(7000,20);
  assert.throws(()=>clean(huge,'png'),{status:400});
});
test('JPEG retains only the display orientation from EXIF and removes comments and thumbnails',()=>{
  const base=clean(image('assets/games/minecraft.jpg'),'jpg');
  const exif=concat(Buffer.from('Exif\0\0II'),bytes(42,0,8,0,0,0,1,0,18,1,3,0,1,0,0,0,6,0,0,0,0,0,0,0),marker);
  const segment=(type,data)=>concat(bytes(255,type,0,data.length+2),data);
  const src=concat(base.subarray(0,2),segment(225,exif),segment(254,marker),segment(237,marker),base.subarray(2),marker);
  const out=verify(src,'jpg');
  assert.equal(out.length,base.length+36);
  assert.equal(out.readUInt16BE(30),6);
  assert.deepEqual(out.subarray(38),base.subarray(2));
});
test('WebP removes XMP and EXIF, updating the container length and feature flags',()=>{
  const base=clean(image('public/art/duo.webp'),'webp');
  const chunk=(name,data)=>concat(Buffer.from(name),le(data.length),data,Buffer.alloc(data.length%2));
  const body=base.subarray(12);
  const flags=body.toString('ascii',0,4)==='VP8X'?
    Buffer.from(body):concat(chunk('VP8X',Buffer.alloc(10)),body);
  const before=flags[8];
  flags[8]|=12;
  const src=concat(base.subarray(0,12),flags,chunk('EXIF',marker),chunk('XMP ',marker));
  src.writeUInt32LE(src.length-8,4);
  const out=verify(src,'webp');
  assert.equal(out.readUInt32LE(4),out.length-8);
  assert.equal(out[20],before);
  assert.equal(out.length,flags.length+12);
  assert.deepEqual(out.subarray(30),flags.subarray(18));
});
test('GIF keeps frame timing and looping but discards comments and application data',()=>{
  const pixel=Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7','base64');
  const loop=concat(bytes(33,255,11),Buffer.from('NETSCAPE2.0'),bytes(3,1,0,0,0));
  const base=concat(pixel.subarray(0,19),loop,pixel.subarray(19));
  const src=concat(base.subarray(0,19),bytes(33,254,marker.length),marker,bytes(0,33,255,11),
    Buffer.from('XMP DataXMP'),bytes(marker.length),marker,bytes(0),base.subarray(19),marker);
  assert.deepEqual(verify(src,'gif'),base);
});
