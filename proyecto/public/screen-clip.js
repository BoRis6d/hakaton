const cross=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
function clipRing(ring,triangle){
 let points=ring.slice(0,-1),sign=Math.sign(cross(...triangle));if(!sign)return [];
 for(let side=0;side<3&&points.length;side++){
  const a=triangle[side],b=triangle[(side+1)%3],next=[];let p=points.at(-1),cp=sign*cross(a,b,p);
  for(const q of points){const cq=sign*cross(a,b,q),insideP=cp>=0,insideQ=cq>=0;
   if(insideP!==insideQ){const t=cp/(cp-cq);next.push([p[0]+t*(q[0]-p[0]),p[1]+t*(q[1]-p[1])]);}
   if(insideQ)next.push(q);p=q;cp=cq;
  }points=next;
 }return points;
}

// Intersect the territory with each visible ground triangle before projecting.
// Projecting distant polygon vertices directly can invert a polygon when those
// vertices are behind a pitched camera. This uses the same cached view anchors
// as the illustrative field and never samples terrain inside the drawing loop.
export function viewportClipRings(boundary,anchors,n,width,height){
 const result=[],screen=id=>[(id%n)*(width-1)/(n-1),Math.floor(id/n)*(height-1)/(n-1)];
 for(let y=0;y<n-1;y++)for(let x=0;x<n-1;x++){
  const a=y*n+x,b=a+1,c=a+n,d=c+1;
  for(const ids of [[a,b,d],[a,d,c]]){
   const ground=ids.map(id=>anchors[id]);if(ground.some(p=>!p))continue;
   const determinant=cross(...ground);if(Math.abs(determinant)<1e-18)continue;
   const pixels=ids.map(screen);
   for(const feature of boundary.features){const polygons=feature.geometry.type==='Polygon'?[feature.geometry.coordinates]:feature.geometry.coordinates;
    for(const polygon of polygons)for(const ring of polygon){
     const clipped=clipRing(ring,ground);if(clipped.length<3)continue;
     result.push(clipped.map(p=>{
      const u=cross(ground[0],p,ground[2])/determinant,v=cross(ground[0],ground[1],p)/determinant;
      return [pixels[0][0]+u*(pixels[1][0]-pixels[0][0])+v*(pixels[2][0]-pixels[0][0]),pixels[0][1]+u*(pixels[1][1]-pixels[0][1])+v*(pixels[2][1]-pixels[0][1])];
     }));
    }
   }
  }
 }return result;
}
