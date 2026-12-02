const fs = require('node:fs');
const path = require('node:path');
const target = path.resolve(process.argv[2]);
const doc = JSON.parse(fs.readFileSync(target, 'utf8'));
const geo = doc['minecraft:geometry'][0];
const uv = geo.bones.find(b => b.name === 'numeral_XII').cubes[0].uv;
const cubes = [];
const round = n => Math.round(n * 100000) / 100000;
function segment(a, b, width, depth = 0.7, z = 5) {
  const cx = (a[0] + b[0]) / 2, cy = (a[1] + b[1]) / 2;
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  cubes.push({origin: [cx - length / 2, cy - width / 2, z - depth / 2].map(round),
    size: [length + 0.035, width, depth].map(round),
    pivot: [cx, cy, z].map(round),
    rotation: [0, 0, round(-Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI)],
    uv: structuredClone(uv)});
}
function polar(r, a) { return [r * Math.sin(a), 24 + r * Math.cos(a)]; }
function ring(radius, width) {
  for (let i = 0; i < 96; i++) segment(polar(radius, i * Math.PI / 48), polar(radius, (i + 1) * Math.PI / 48), width);
}
ring(27.6, 0.65);
ring(26.5, 0.24);
// Four understated bezel bridges and diamond studs.
for (let i = 0; i < 4; i++) {
  const a = i * Math.PI / 2;
  segment(polar(26.5, a), polar(27.6, a), 0.32);
  const p = polar(27.6, a);
  cubes.push({origin: [p[0] - 0.48, p[1] - 0.48, 4.45].map(round), size: [0.96, 0.96, 1.1],
    pivot: [p[0], p[1], 5].map(round), rotation: [0, 0, 45], uv: structuredClone(uv)});
}
// Four small open diamond finials.
for (let i = 0; i < 4; i++) {
  const a = i * Math.PI / 2;
  const point = (x, y) => [x * Math.cos(a) + y * Math.sin(a), 24 - x * Math.sin(a) + y * Math.cos(a)];
  const petal = [[0, 27.6], [-1.1, 29.0], [0, 30.4], [1.1, 29.0], [0, 27.6]];
  for (let j = 1; j < petal.length; j++) segment(point(...petal[j - 1]), point(...petal[j]), 0.38, 0.8);
}
geo.bones = geo.bones.filter(b => !['golden_ornate_frame', 'golden_clock_outer_ring'].includes(b.name));
// Match the compact dial: scale ornaments around the clock center.
const center = [0, 24, 5];
for (const cube of cubes) {
  cube.origin = cube.origin.map((v, i) => round(center[i] + (v - center[i]) * 0.7));
  cube.pivot = cube.pivot.map((v, i) => round(center[i] + (v - center[i]) * 0.7));
  cube.size = cube.size.map(v => round(v * 0.7));
}
// Only the outer ring and its small bezel decorations rotate on rocket boost.
geo.bones.push({name: 'golden_ornate_frame', parent: 'clock_root', pivot: [0, 24, 5], cubes: cubes.slice(96,192)});
geo.bones.push({name: 'golden_clock_outer_ring', parent: 'clock_root', pivot: [0, 24, 5], cubes: [...cubes.slice(0,96), ...cubes.slice(192)]});
geo.description.visible_bounds_width = 5;
geo.description.visible_bounds_height = 5;
fs.writeFileSync(target, JSON.stringify(doc, null, 2) + '\n');
console.log(`Added ornate clock frame: ${cubes.length} cubes`);
