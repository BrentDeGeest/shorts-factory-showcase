import type { ViewerBounds } from '../packages/contracts/src/chat.js';
export function safeBounds(input:unknown,area:{width:number;height:number}):ViewerBounds|null {
  if(!input || typeof input !== 'object')return null;
  const value=input as Record<string,unknown>;
  if(!['x','y','width','height'].every(key=>typeof value[key] === 'number' && Number.isFinite(value[key])))return null;
  const x=Math.round(value.x as number),y=Math.round(value.y as number);
  if(x<0 || y<0 || x+(value.width as number)>area.width+1 || y+(value.height as number)>area.height+1)return null;
  const width=Math.min(Math.round(value.width as number),area.width-x),height=Math.min(Math.round(value.height as number),area.height-y);
  return width>=100 && height>=100 && x<area.width && y<area.height?{x,y,width,height}:null;
}
