const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const root = path.resolve(process.argv[2]);
function save(p, value) {
  const dest = path.join(root, p); fs.mkdirSync(path.dirname(dest), {recursive:true});
  fs.writeFileSync(dest, JSON.stringify(value, null, 2) + '\n');
}
// Small pixel-texture atlas: gold, polished edge, bronze, leather and dark engraving.
const colors = [[219,163,49],[255,234,158],[139,86,24],[65,35,24],[41,27,14],[244,194,72]];
const w=48, h=8, rows=Buffer.alloc((w*4+1)*h);
for(let y=0;y<h;y++) for(let x=0;x<w;x++) {
  const color=colors[Math.floor(x/8)], shade=((x*7+y*3)%11===0?12:0)-((x+y*5)%13===0?9:0);
  const off=y*(w*4+1)+1+x*4;
  color.forEach((v,i)=>rows[off+i]=Math.max(0,Math.min(255,v+shade))); rows[off+3]=255;
}
function crc(buf) {let c=0xffffffff; for(const b of buf){c^=b;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0);}return (c^0xffffffff)>>>0;}
function chunk(type,data){const tag=Buffer.from(type),len=Buffer.alloc(4),sum=Buffer.alloc(4);len.writeUInt32BE(data.length);sum.writeUInt32BE(crc(Buffer.concat([tag,data])));return Buffer.concat([len,tag,data,sum]);}
const header=Buffer.alloc(13);header.writeUInt32BE(w);header.writeUInt32BE(h,4);header[8]=8;header[9]=6;
const tex=path.join(root,'textures/models/pa_golden_clock_rapier.png');fs.mkdirSync(path.dirname(tex),{recursive:true});
fs.writeFileSync(tex,Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',zlib.deflateSync(rows)),chunk('IEND',Buffer.alloc(0))]));
const cubes=[];
const round=v=>Math.round(v*100000)/100000;
function box(origin,size,tile=0,rotation, pivot){
  const uv=Object.fromEntries(['north','south','east','west','up','down'].map(face=>[face,{uv:[tile*8,0],uv_size:[8,8]}]));
  const c={origin:origin.map(round),size:size.map(round),uv};
  if(rotation){c.rotation=rotation.map(round);c.pivot=pivot.map(round);}cubes.push(c);
}
function lineXZ(a,b,width,y,depth,tile=0){
 const x=(a[0]+b[0])/2,z=(a[1]+b[1])/2,len=Math.hypot(b[0]-a[0],b[1]-a[1]);
 box([x-len/2,y-depth/2,z-width/2],[len+0.025,depth,width],tile,[0,Math.atan2(b[1]-a[1],b[0]-a[0])*180/Math.PI,0],[x,y,z]);
}
// Grip centered on the hand binding point.
box([-0.48,-3,-0.48],[0.96,7.5,0.96],3);
for(const y of [-3,-1.7,1.7,4.15])box([-0.62,y,-0.62],[1.24,0.35,1.24],0);
box([-0.7,-4.1,-0.7],[1.4,1.1,1.4],0,[0,45,0],[0,-3.55,0]);
box([-0.25,-4.55,-0.25],[0.5,0.5,0.5],1);
// Horizontal clock dial guard, perpendicular to the vertical blade.
const guardStart = cubes.length;
for(const [radius,width,n] of [[3.6,0.34,48],[2.65,0.18,32]]){
 for(let i=0;i<n;i++){
  const a=i*2*Math.PI/n,b=(i+1)*2*Math.PI/n;
  lineXZ([radius*Math.cos(a),radius*Math.sin(a)],[radius*Math.cos(b),radius*Math.sin(b)],width,3.6,0.4);
 }
}
for(let i=0;i<4;i++){
 const a=i*Math.PI/2;
 lineXZ([0.7*Math.cos(a),0.7*Math.sin(a)],[3.6*Math.cos(a),3.6*Math.sin(a)],0.18,3.6,0.3,2);
 const x=3.6*Math.cos(a),z=3.6*Math.sin(a);
 box([x-0.38,3.35,z-0.38],[0.76,0.5,0.76],1,[0,45,0],[x,3.6,z]);
}
const romans=['XII','I','II','III','IV','V','VI','VII','VIII','IX','X','XI'];
const glyph={I:[[-0.1,-0.28,-0.1,0.28]],V:[[-0.16,-0.28,0,0.28],[0,0.28,0.16,-0.28]],X:[[-0.16,-0.28,0.16,0.28],[0.16,-0.28,-0.16,0.28]]};
for(let i=0;i<12;i++){
 const angle=i*Math.PI/6, text=romans[i],cx=Math.sin(angle)*3.1,cz=-Math.cos(angle)*3.1;
 const point=(x,z)=>[cx+x*Math.cos(angle)-z*Math.sin(angle),cz+x*Math.sin(angle)+z*Math.cos(angle)];
 for(let j=0;j<text.length;j++)for(const [x1,z1,x2,z2]of glyph[text[j]]){
  const shift=(j-(text.length-1)/2)*0.31;
  lineXZ(point(x1+shift,z1),point(x2+shift,z2),0.07,3.85,0.035,4);
 }
}
box([-0.65,3.4,-0.65],[1.3,1,1.3],0,[0,45,0],[0,3.9,0]);
// A slender stepped needle blade, with pale edges and an engraved gold spine.
for(let i=0;i<8;i++){
 const width=1.05-i*0.115,y=4.4+i*3.15;
 box([-width/2,y,-0.18],[width,3.18,0.36],1);
 if(i<6)box([-width*0.22,y,-0.195],[width*0.44,3.18,0.39],0);
}
box([-0.06,29.6,-0.08],[0.12,1.8,0.16],1);
// An arrowhead motif near the blade base evokes the clock hand without widening the blade.
box([-0.38,5.0,-0.23],[0.76,0.76,0.46],0,[0,0,45],[0,5.38,0]);
// Keep the grip anchored in the hand; move the guard and blade along the blade axis.
for (const cube of cubes.slice(guardStart)) {
 cube.origin[1] = round(cube.origin[1] + 1.5);
 if (cube.pivot) cube.pivot[1] = round(cube.pivot[1] + 1.5);
}
require('./build_golden_clock_custom_swords.cjs')(root, cubes, save);
