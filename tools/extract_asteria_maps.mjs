#!/usr/bin/env node
// WP 4.1: Extract Asteria PBR companion maps (normal `_n`, roughness/metal/AO `_rmo`,
// hair `_spc` highlight, GF2 ramp LUT) exported from ReadyOrNot/ (FModel PNG/HDR exports)
// into public/textures/asteria/ with reduced resolution, plus maps.json material mapping.
// The source GLB (public/models/asteria_winter.glb) is never touched.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { deflateSync } from 'node:zlib';

const repoRoot = resolve(new URL('..', import.meta.url).pathname);
const texDir = join(repoRoot, 'ReadyOrNot/Content/Mods/AsteriaRedOne/Textures');
const outDir = join(repoRoot, 'public/textures/asteria');
mkdirSync(outDir, { recursive: true });

const files = readdirSync(texDir);

// Largest exported MIP0 PNG whose name starts with `prefix` (avoids the small Roster copies).
const findPng = (prefix) => {
  const hits = files.filter((f) => f.startsWith(prefix) && f.includes('_MIP0.png'));
  if (hits.length === 0) return null;
  return hits.sort((a, b) => statSync(join(texDir, b)).size - statSync(join(texDir, a)).size)[0];
};

const dims = (path) => {
  const out = execFileSync('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', path], { encoding: 'utf8' });
  return {
    w: Number(/pixelWidth: (\d+)/.exec(out)?.[1] ?? 0),
    h: Number(/pixelHeight: (\d+)/.exec(out)?.[1] ?? 0),
  };
};

// kind: 'n' = tangent-space normal (color data, keep 8-bit, no resampling colour space)
//       'rmo' = linear roughness(G?) data, keep as-is
const exportMap = (key, prefix, maxSize) => {
  const src = findPng(prefix);
  if (!src) {
    console.warn(`[maps] MISSING ${prefix}`);
    return null;
  }
  const srcPath = join(texDir, src);
  const dst = join(outDir, `${key}.png`);
  const { w, h } = dims(srcPath);
  const scale = Math.min(1, maxSize / Math.max(w, h));
  const args = scale < 1 ? ['-Z', String(Math.round(Math.max(w, h) * scale))] : [];
  execFileSync('sips', [...args, '-s', 'format', 'png', srcPath, '--out', dst], { stdio: 'ignore' });
  const d2 = dims(dst);
  console.log(`[maps] ${key.padEnd(14)} <- ${src.slice(0, 60)} ${w}x${h} -> ${d2.w}x${d2.h}`);
  return { file: `textures/asteria/${key}.png`, width: d2.w, height: d2.h };
};

// ---- RGBE (.hdr) ramp LUT -> 8-bit PNG (middle row, sRGB-encoded) ----
const decodeHdr = (path) => {
  const buf = readFileSync(path);
  let p = 0;
  const readLine = () => {
    let s = '';
    while (buf[p] !== 0x0a) s += String.fromCharCode(buf[p++]);
    p++;
    return s;
  };
  if (!readLine().startsWith('#?')) throw new Error('not HDR');
  let line = readLine();
  while (line.length > 0) line = readLine();
  const m = /-Y (\d+) \+X (\d+)/.exec(readLine());
  const h = Number(m[1]);
  const w = Number(m[2]);
  const rgb = new Float32Array(w * h * 3);
  const scan = Buffer.alloc(w * 4);
  const chan = Buffer.alloc(w);
  for (let y = 0; y < h; y++) {
    if (w > 8 && w < 32768 && buf[p] === 2 && buf[p + 1] === 2 && ((buf[p + 2] << 8) | buf[p + 3]) === w) {
      p += 4;
      for (let c = 0; c < 4; c++) {
        let x = 0;
        while (x < w) {
          const count = buf[p++];
          if (count > 128) {
            const v = buf[p++];
            chan.fill(v, x, x + count - 128);
            x += count - 128;
          } else {
            buf.copy(chan, x, p, p + count);
            p += count;
            x += count;
          }
        }
        for (let i = 0; i < w; i++) scan[i * 4 + c] = chan[i];
      }
    } else {
      buf.copy(scan, 0, p, p + w * 4);
      p += w * 4;
    }
    for (let x = 0; x < w; x++) {
      const e = scan[x * 4 + 3];
      const f = e ? Math.pow(2, e - 136) : 0;
      rgb[(y * w + x) * 3] = scan[x * 4] * f;
      rgb[(y * w + x) * 3 + 1] = scan[x * 4 + 1] * f;
      rgb[(y * w + x) * 3 + 2] = scan[x * 4 + 2] * f;
    }
  }
  return { w, h, rgb };
};

const crcTable = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (b) => {
  let c = 0xffffffff;
  for (const v of b) c = crcTable[(c ^ v) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const writePng = (path, w, h, rgba) => {
  const chunk = (type, data) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, 'ascii');
    data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const raw = Buffer.alloc(h * (w * 4 + 1));
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  }
  writeFileSync(path, Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]));
};
const toSrgb = (v) => {
  const c = Math.max(0, Math.min(1, v));
  return Math.round((c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055) * 255);
};

const exportRamp = (key, rowIdx) => {
  const hit = files.filter((f) => f.startsWith('T_RampMap_Linear_RGBAHalf') && f.endsWith('_MIP0.hdr')).sort()[0];
  if (!hit) return null;
  const { w, h, rgb } = decodeHdr(join(texDir, hit));
  // 16 rows = 4 presets x 4; rows 4-7 are the hard 4-band cel ramp (GF2 style).
  const y = Math.min(h - 1, rowIdx);
  const out = Buffer.alloc(w * 4);
  const vals = [];
  for (let x = 0; x < w; x++) {
    const r = rgb[(y * w + x) * 3];
    const g = rgb[(y * w + x) * 3 + 1];
    const b = rgb[(y * w + x) * 3 + 2];
    // Linear 8-bit (NoColorSpace), same convention as getToonRamp3()'s raw byte ramp.
    out[x * 4] = Math.round(Math.max(0, Math.min(1, r)) * 255);
    out[x * 4 + 1] = Math.round(Math.max(0, Math.min(1, g)) * 255);
    out[x * 4 + 2] = Math.round(Math.max(0, Math.min(1, b)) * 255);
    out[x * 4 + 3] = 255;
    if (x % 32 === 0) vals.push(`${x}:${r.toFixed(2)},${g.toFixed(2)},${b.toFixed(2)}`);
  }
  writePng(join(outDir, `${key}.png`), w, 1, out);
  console.log(`[maps] ${key.padEnd(14)} <- ${hit.slice(0, 60)} ${w}x${h} row ${y}`);
  console.log('[maps] ramp samples', vals.join(' '));
  return { file: `textures/asteria/${key}.png`, width: w, height: 1 };
};

const maps = {
  body_n: exportMap('body_n', 'T_body_n_', 1024),
  body_rmo: exportMap('body_rmo', 'T_body_rmo', 512),
  p1_cloth1_n: exportMap('p1_cloth1_n', 'T_c_AsteriaSSR0101_slg_P1_cloth1_n_', 1024),
  p1_cloth1_rmo: exportMap('p1_cloth1_rmo', 'T_c_AsteriaSSR0101_slg_P1_cloth1_rmo_', 512),
  p1_body1_n: exportMap('p1_body1_n', 'T_c_AsteriaSSR0101_slg_P1_body1_n_', 1024),
  p1_body1_rmo: exportMap('p1_body1_rmo', 'T_c_AsteriaSSR0101_slg_P1_body1_rmo_', 512),
  p1_body2_n: exportMap('p1_body2_n', 'T_c_AsteriaSSR0101_slg_P1_body2_n_', 1024),
  p1_body2_rmo: exportMap('p1_body2_rmo', 'T_c_AsteriaSSR0101_slg_P1_body2_rmo_', 512),
  cloth1_n: exportMap('cloth1_n', 'T_c_AsteriaSSR0101_slg_cloth1_n_', 1024),
  cloth1_rmo: exportMap('cloth1_rmo', 'T_c_AsteriaSSR0101_slg_cloth1_rmo_', 512),
  cloth2_n: exportMap('cloth2_n', 'T_c_AsteriaSSR0101_slg_cloth2_n_', 512),
  cloth2_rmo: exportMap('cloth2_rmo', 'T_c_AsteriaSSR0101_slg_cloth2_rmo_', 512),
  cloth3_n: exportMap('cloth3_n', 'T_c_AsteriaSSR0101_slg_cloth3_n_', 512),
  cloth3_rmo: exportMap('cloth3_rmo', 'T_c_AsteriaSSR0101_slg_cloth3_rmo_', 512),
  cloth4_n: exportMap('cloth4_n', 'T_c_AsteriaSSR0101_slg_cloth4_n_', 128),
  cloth4_rmo: exportMap('cloth4_rmo', 'T_c_AsteriaSSR0101_slg_cloth4_rmo_', 128),
  hair_spc: exportMap('hair_spc', 'T_c_AsteriaSSR01_slg_hair_spc_', 512),
  ramp: exportRamp('ramp', 5),
  rampStepped: exportRamp('rampStepped', 9),
};

// GLB material name -> companion maps (UE uber-material texture set mapping).
const materialMaps = {
  M_c_AsteriaSSR0101_slg_body_skinuber: { n: 'body_n', rmo: 'body_rmo', normalScale: 0.55 },
  M_PMX_FingersNail: { n: 'body_n', rmo: 'body_rmo', normalScale: 0.45 },
  M_c_AsteriaSSR0101_slg_P1_cloth1_uber: { n: 'p1_cloth1_n', rmo: 'p1_cloth1_rmo', normalScale: 0.9 },
  M_c_AsteriaSSR0101_slg_P1_cloth1Double_uber: { n: 'p1_cloth1_n', rmo: 'p1_cloth1_rmo', normalScale: 0.9 },
  M_c_AsteriaSSR0101_slg_P1_body1_uber: { n: 'p1_body1_n', rmo: 'p1_body1_rmo', normalScale: 0.7 },
  M_c_AsteriaSSR0101_slg_P1_body2_uber: { n: 'p1_body2_n', rmo: 'p1_body2_rmo', normalScale: 0.7 },
  M_c_AsteriaSSR0101_slg_cloth1_uber: { n: 'cloth1_n', rmo: 'cloth1_rmo', normalScale: 0.85 },
  M_c_AsteriaSSR0101_slg_cloth1Double_uber: { n: 'cloth1_n', rmo: 'cloth1_rmo', normalScale: 0.85 },
  M_c_AsteriaSSR0101_slg_cloth2_uber: { n: 'cloth2_n', rmo: 'cloth2_rmo', normalScale: 0.85 },
  M_c_AsteriaSSR0101_slg_cloth3_uber: { n: 'cloth3_n', rmo: 'cloth3_rmo', normalScale: 0.85 },
  M_c_AsteriaSSR0101_slg_cloth4_ubertrans: { n: 'cloth4_n', rmo: 'cloth4_rmo', normalScale: 0.6 },
  M_c_AsteriaSSR01_slg_hairuber: { hairSpc: 'hair_spc' },
};

const manifest = { generatedAt: new Date().toISOString(), base: 'textures/asteria/', maps, materials: materialMaps };
writeFileSync(join(outDir, 'maps.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(`[maps] wrote ${Object.keys(maps).filter((k) => maps[k]).length} maps + maps.json -> ${outDir}`);
