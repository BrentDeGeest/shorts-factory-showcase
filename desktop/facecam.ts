// Finds a streamer's facecam in the stream picture: six frames across the clip, Windows' built-in face detection
// (find-faces.ps1, no download, nothing leaves the PC), the face that sits in the same place in most frames, and then
// the webcam box's real borders around that face (long straight edges that give a webcam shape, 16:9 to 4:3).
// When no borders are found, the area is drawn around the face (about 5 face-widths wide and 3.6 face-heights tall).
import path from 'node:path';
import { mkdir, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { runMedia } from './capture-process.js';

export type CamRegion={cam_x:number;cam_y:number;cam_w:number;cam_h:number;cam_face?:number};
type Face={x:number;y:number;w:number;h:number};
const round=(v:number)=>Math.round(v*1000)/1000;
// The steady face: in the same place in most frames. Of several (a game character can stand still too), the one
// closest to the left or right edge, where webcams sit. Faces in 0–1 of the picture.
export function steadyFace(frames:Face[][]):Face|undefined {
  const all=frames.flatMap((faces,i)=>faces.filter(f=>f.w>=.008&&f.w<=.4).map(f=>({...f,i})));
  const groups:{faces:typeof all}[]=[];
  for(const f of all){const g=groups.find(g=>{const m=g.faces[0];return Math.abs(f.x+f.w/2-(m.x+m.w/2))<m.w*1.2&&Math.abs(f.y+f.h/2-(m.y+m.h/2))<m.h*1.2&&f.w/m.w>.6&&f.w/m.w<1.6;});if(g)g.faces.push(f);else groups.push({faces:[f]});}
  const need=Math.max(3,Math.ceil(frames.length/2));
  const steady=groups.filter(g=>new Set(g.faces.map(f=>f.i)).size>=need);
  if(!steady.length)return undefined;
  const median=(v:number[])=>{const s=[...v].sort((a,b)=>a-b);return s[Math.floor(s.length/2)];};
  const faces=steady.map(g=>({x:median(g.faces.map(f=>f.x)),y:median(g.faces.map(f=>f.y)),w:median(g.faces.map(f=>f.w)),h:median(g.faces.map(f=>f.h))}));
  const edge=(f:Face)=>Math.min(f.x+f.w/2,1-(f.x+f.w/2));
  return faces.sort((a,b)=>edge(a)-edge(b))[0];
}
export function faceArea(face:Face):CamRegion {
  const cx=face.x+face.w/2,cy=face.y+face.h/2,w=Math.min(1,face.w*6.2),h=Math.min(1,face.h*4.4);
  return {cam_x:round(Math.min(1-w,Math.max(0,cx-w/2))),cam_y:round(Math.min(1-h,Math.max(0,cy-h*.54))),cam_w:round(w),cam_h:round(h)};
}
// Kept for callers and tests: the cam area from face boxes alone.
export function camFromFaces(frames:Face[][]):CamRegion|undefined {const f=steadyFace(frames);return f?faceArea(f):undefined;}
// The webcam box from grey frames (width × height bytes each) around the face, or undefined when no clear borders.
export function camBox(gray:Uint8Array,count:number,width:number,height:number,face:Face):CamRegion|undefined {
  const px=(k:number,x:number,y:number)=>gray[k*width*height+y*width+x];
  const low=(a:number[])=>{const s=[...a].sort((p,q)=>p-q);return s[Math.floor(s.length*.35)]??0;};
  // A border is strong all along its length (the 35th percentile of the edge strength along it). Borders are chosen on
  // their average over the frames, then kept only when they stay strong in all frames but at most one: an overlay's frame stays put,
  // lines in the game come and go.
  const lineX=(k:number,x:number,y0:number,y1:number)=>{const g:number[]=[];for(let y=y0;y<=y1;y++)g.push(Math.abs(px(k,x,y)-px(k,x-1,y)));return low(g);};
  const lineY=(k:number,y:number,x0:number,x1:number)=>{const g:number[]=[];for(let x=x0;x<=x1;x++)g.push(Math.abs(px(k,x,y)-px(k,x,y-1)));return low(g);};
  const frames=(fn:(k:number)=>number)=>{const v:number[]=[];for(let k=0;k<count;k++)v.push(fn(k));return v;};
  const avg=(v:number[])=>v.reduce((a,b)=>a+b,0)/v.length;
  const col=(x:number,y0:number,y1:number)=>{const g:number[]=[];for(let y=y0;y<=y1;y++){let t=0;for(let k=0;k<count;k++)t+=Math.abs(px(k,x,y)-px(k,x-1,y));g.push(t/count);}return low(g);};
  const row=(y:number,x0:number,x1:number)=>{const g:number[]=[];for(let x=x0;x<=x1;x++){let t=0;for(let k=0;k<count;k++)t+=Math.abs(px(k,x,y)-px(k,x,y-1));g.push(t/count);}return low(g);};
  const steadyX=(x:number,y0:number,y1:number)=>{const v=frames(k=>lineX(k,x,y0,y1));return v.filter(x=>x<avg(v)*.25).length<=1;};
  const steadyY=(y:number,x0:number,x1:number)=>{const v=frames(k=>lineY(k,y,x0,x1));return v.filter(x=>x<avg(v)*.25).length<=1;};
  const clamp=(v:number,a:number,b:number)=>Math.round(Math.max(a,Math.min(b,v)));
  const range=(a:number,b:number)=>{const out:number[]=[];for(let v=a;v<=b;v++)out.push(v);return out;};
  const cx=(face.x+face.w/2)*width,cy=(face.y+face.h/2)*height,f=face.w*width;
  if(f<4||count<2)return undefined;
  // Side edges are judged beside and above the face: below it there may be a chat panel instead of webcam.
  const y0=clamp(cy-2.5*f,1,height-1),y1=clamp(cy+.8*f,1,height-1);
  const strongest=(cands:number[],score:(v:number)=>number)=>{if(!cands.length)return undefined;const s=cands.map(score),sorted=[...s].sort((a,b)=>a-b),mid=sorted[Math.floor(s.length/2)];const i=s.indexOf(Math.max(...s));return s[i]/Math.max(.5,mid)>=2.2?cands[i]:undefined;};
  const left=strongest(range(clamp(cx-9*f,1,width-1),clamp(cx-1.3*f,1,width-1)),x=>col(x,y0,y1))??0;
  const right=strongest(range(clamp(cx+1.3*f,1,width-1),clamp(cx+9*f,1,width-1)),x=>col(x,y0,y1))??width;
  const boxWidth=right-left;
  if(boxWidth<2.4*f||boxWidth>width*.6)return undefined;
  const x0=Math.max(1,left+2),x1=Math.min(width-1,right-2);
  const tops=[...range(clamp(cy-6*f,1,height-1),clamp(cy-1.1*f,1,height-1)).map(y=>({y,s:row(y,x0,x1)})),{y:0,s:0}];
  const bottoms=[...range(clamp(cy+1.1*f,1,height-1),clamp(cy+6*f,1,height-1)).map(y=>({y,s:row(y,x0,x1)})),{y:height,s:0}];
  // Top and bottom borders that give a webcam shape (16:9 to about 10:9; a side edge found a little inside makes a 4:3
  // webcam look squarer).
  const pairs:{t:number;b:number;score:number}[]=[];
  for(const t of tops)for(const b of bottoms){const h=b.y-t.y;if(h<boxWidth*9/16*.9||h>boxWidth*.9)continue;pairs.push({t:t.y,b:b.y,score:t.s+b.s});}
  const best=Math.max(0,...pairs.map(q=>q.score));if(best<4)return undefined;
  if((left>0&&!steadyX(left,y0,y1))||(right<width&&!steadyX(right,y0,y1)))return undefined;
  const steady=new Map<string,boolean>(),ok=(y:number,edge:boolean)=>{if(edge)return true;const k=String(y);if(!steady.has(k))steady.set(k,steadyY(y,x0,x1));return steady.get(k)!;};
  // The lower edge: the strongest steady line 0.3 to 3.3 face-heights below the face (a streamer leaning in sits low) (judged on its own: the top edge is
  // strong for everyone). Nearer is a line across the streamer's chest, further the bottom of a chat panel under the
  // webcam. Then the top edge that gives that bottom a webcam shape.
  const fh=face.h*height,below=(b:number)=>(b-cy)/fh;
  let pick:{t:number;b:number;score:number}|undefined;
  for(const b of bottoms.filter(b=>b.y===height?below(b.y)>=.3:below(b.y)>=.3&&below(b.y)<=3.3&&b.s>0).sort((a,b)=>b.s-a.s)){
    if(!ok(b.y,b.y===height))continue;
    const withIt=pairs.filter(q=>q.b===b.y&&ok(q.t,q.t===0)).sort((a,b)=>b.score-a.score)[0];
    if(withIt){pick=withIt;break;}
  }
  if(!pick)return undefined;
  // A hair inside the borders, so no frame line or game shows at the edge.
  const inset=2;
  return {cam_x:round((left+inset)/width),cam_y:round((pick.t+inset)/height),cam_w:round((boxWidth-2*inset)/width),cam_h:round((pick.b-pick.t-2*inset)/height),cam_face:round(Math.min(1,Math.max(0,(cx-left-inset)/(boxWidth-2*inset))))};
}
export async function findFacecam(o:{ffmpeg:string;video:string;start:number;end:number;work:string;script:string;signal?:AbortSignal}):Promise<CamRegion|undefined> {
  const dir=path.join(o.work,'faces-'+randomUUID());await mkdir(dir,{recursive:true});
  try {
    const len=Math.max(1,o.end-o.start),rate=`fps=6/${len.toFixed(3)}`;
    await runMedia(o.ffmpeg,['-v','error','-nostdin','-y','-ss',String(o.start),'-t',String(len),'-i',o.video,'-vf',`${rate},scale=1280:-2`,'-frames:v','6',path.join(dir,'frame-%03d.png')],{signal:o.signal,timeout:120000});
    const powershell=path.join(process.env.SystemRoot??'C:\\Windows','System32/WindowsPowerShell/v1.0/powershell.exe');
    const result=await runMedia(powershell,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',o.script,'-Directory',dir],{signal:o.signal,timeout:90000,maxOutput:64000});
    const frames=result.stdout.split(/\r?\n/).flatMap(line=>{try{const r=JSON.parse(line);if(!Number.isFinite(r.width)||!Number.isFinite(r.height))return [];const faces=(Array.isArray(r.faces)?r.faces:r.faces?[r.faces]:[]) as Face[];return [faces.filter(f=>[f.x,f.y,f.w,f.h].every(Number.isFinite)).map(f=>({x:f.x/r.width,y:f.y/r.height,w:f.w/r.width,h:f.h/r.height}))];}catch{return [];}});
    const face=steadyFace(frames);if(!face)return undefined;
    // The same six moments as small grey pictures, to find the webcam's borders.
    try{await runMedia(o.ffmpeg,['-v','error','-nostdin','-y','-ss',String(o.start),'-t',String(len),'-i',o.video,'-vf',`${rate},scale=640:360,format=gray`,'-frames:v','6','-f','rawvideo',path.join(dir,'gray.raw')],{signal:o.signal,timeout:120000});
      const gray=new Uint8Array(await (await import('node:fs/promises')).readFile(path.join(dir,'gray.raw')));
      const box=camBox(gray,Math.floor(gray.length/(640*360)),640,360,face);if(box)return box;}catch{}
    return faceArea(face);
  } finally { await rm(dir,{recursive:true,force:true}).catch(()=>{}); }
}
