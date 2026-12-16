/* Cricket-ball tracking utilities. Conservative by design: when evidence is weak,
   return no ball/no speed rather than inventing a number. */

function dist(a,b){ return Math.hypot((a?.x||0)-(b?.x||0),(a?.y||0)-(b?.y||0)); }

export function detectBallCandidate(canvas, previous=null, options={}) {
  if(!canvas?.width || !canvas?.height) return null;
  const roi=options.roi||{xMin:0.08,xMax:0.92,yMin:0.06,yMax:0.95};
  const strict=!!options.requireBallColor;
  const maxW=360, scale=Math.min(1,maxW/canvas.width);
  const w=Math.max(1,Math.round(canvas.width*scale)), h=Math.max(1,Math.round(canvas.height*scale));
  const small=document.createElement('canvas'); small.width=w; small.height=h;
  const ctx=small.getContext('2d',{willReadFrequently:true}); ctx.drawImage(canvas,0,0,w,h);
  const {data}=ctx.getImageData(0,0,w,h); const visited=new Uint8Array(w*h), candidates=[];
  const x0=Math.max(1,Math.floor(roi.xMin*w)), x1=Math.min(w-1,Math.ceil(roi.xMax*w));
  const y0=Math.max(1,Math.floor(roi.yMin*h)), y1=Math.min(h-1,Math.ceil(roi.yMax*h));
  const ballPixel=(i)=>{
    const r=data[i],g=data[i+1],b=data[i+2],mx=Math.max(r,g,b),mn=Math.min(r,g,b);
    const white=mx>185 && (mx-mn)<58;
    const red=r>105 && r-g>38 && r-b>38;
    return strict ? (white||red) : white;
  };
  const dirs=[[1,0],[-1,0],[0,1],[0,-1]];
  for(let y=y0;y<y1;y+=2) for(let x=x0;x<x1;x+=2){
    const start=y*w+x; if(visited[start]||!ballPixel(start*4)) continue;
    const q=[[x,y]]; visited[start]=1; let n=0,sx=0,sy=0,minX=x,maxX=x,minY=y,maxY=y;
    while(q.length && n<160){ const [cx,cy]=q.pop(); n++; sx+=cx; sy+=cy; minX=Math.min(minX,cx);maxX=Math.max(maxX,cx);minY=Math.min(minY,cy);maxY=Math.max(maxY,cy);
      for(const [dx,dy] of dirs){const nx=cx+dx,ny=cy+dy;if(nx<1||nx>=w-1||ny<1||ny>=h-1)continue;const ni=ny*w+nx;if(!visited[ni]&&ballPixel(ni*4)){visited[ni]=1;q.push([nx,ny]);}}
    }
    const bw=maxX-minX+1,bh=maxY-minY+1,compact=Math.min(bw,bh)/Math.max(bw,bh);
    const minArea=strict?3:2,maxArea=strict?70:95,minCompact=strict?.62:.48;
    if(n>=minArea&&n<=maxArea&&bw<=20&&bh<=20&&compact>=minCompact){
      candidates.push({x:(sx/n)/w,y:(sy/n)/h,area:n,compact,radiusFrac:Math.sqrt(n/(w*h*Math.PI))});
    }
  }
  if(!candidates.length) return null;
  let best=null,bestScore=-Infinity;
  for(const c of candidates){
    let s=c.compact*2+Math.min(c.area/18,2);
    if(previous){
      const d=dist(c,previous); s+=Math.max(0,2.8-d*6);
      const ratio=c.area/Math.max(1,previous.area);
      if(ratio>2.6||ratio<.38) s-=5;
    }
    if(strict && c.compact<.72) s-=1;
    if(s>bestScore){bestScore=s;best=c;}
  }
  const threshold=strict?2.35:1.7;
  if(bestScore<threshold) return null;
  return {...best,confidence:Math.min(1,bestScore/(strict?7:6))};
}

export function smoothBallTrack(points){
  const out=points.filter(Boolean); if(out.length<2)return out;
  return out.map((p,i)=>{if(p)return p;let a=i-1,b=i+1;while(a>=0&&!points[a])a--;while(b<points.length&&!points[b])b++;if(a<0||b>=points.length)return null;const t=(i-a)/(b-a);return{x:points[a].x+(points[b].x-points[a].x)*t,y:points[a].y+(points[b].y-points[a].y)*t,confidence:Math.min(points[a].confidence||0,points[b].confidence||0)*.7};}).filter(Boolean);
}

function localExtremumBounce(points){
  if(points.length<5)return -1;
  const y=points.map(p=>p.y); const sm=y.map((_,i)=>{const a=y[Math.max(0,i-2)],b=y[Math.max(0,i-1)],c=y[i],d=y[Math.min(y.length-1,i+1)],e=y[Math.min(y.length-1,i+2)];return(a+b+c+d+e)/5;});
  let best=-1,bestScore=-Infinity;
  for(let i=2;i<sm.length-2;i++){
    const left=sm[i]-sm[i-2], right=sm[i+2]-sm[i];
    if(left>0 && right<0){ const score=(left-right)*1.2 + sm[i]*.25; if(score>bestScore){bestScore=score;best=i;} }
  }
  return best;
}

// Catmull-Rom gives a smooth curve even when screen X is not monotonic.
function catmull(a,b,c,d,t){const t2=t*t,t3=t2*t;return .5*((2*b)+(-a+c)*t+(2*a-5*b+4*c-d)*t2+(-a+3*b-3*c+d)*t3);}
export function buildBallTrajectory(trail){
  const pts=trail.filter(Boolean); if(pts.length<4)return{bounceIndex:-1,bouncePoint:null,points:pts,curvePoints:pts};
  const bounceIndex=localExtremumBounce(pts);
  const curvePoints=[];
  for(let i=0;i<pts.length-1;i++){
    const p0=pts[Math.max(0,i-1)],p1=pts[i],p2=pts[i+1],p3=pts[Math.min(pts.length-1,i+2)];
    for(let s=0;s<8;s++){const t=s/8;curvePoints.push({x:catmull(p0.x,p1.x,p2.x,p3.x,t),y:catmull(p0.y,p1.y,p2.y,p3.y,t),t:(typeof p1.t==='number'&&typeof p2.t==='number')?p1.t+(p2.t-p1.t)*t:undefined});}
  }
  curvePoints.push(pts[pts.length-1]);
  return {bounceIndex,bouncePoint:bounceIndex>=0?pts[bounceIndex]:null,points:pts,curvePoints};
}

export function trackBallFromPoseFrames(frames){
  const points=(frames||[]).map(f=>f?.ball?{...f.ball,t:f.t}:null).filter(Boolean);
  if(points.length<4)return {points:[],trajectory:buildBallTrajectory([]),speed:null,confidence:'low'};
  // Split accidental jumps into the longest coherent track.
  let best=[],cur=[points[0]];
  for(let i=1;i<points.length;i++){
    const a=points[i-1],b=points[i], dt=Math.max(.001,b.t-a.t), jump=dist(a,b);
    if(dt<.5 && jump<.20) cur.push(b); else {if(cur.length>best.length)best=cur;cur=[b];}
  }
  if(cur.length>best.length)best=cur;
  const clean=smoothBallTrack(best);
  if(clean.length<4) return {points:[],trajectory:buildBallTrajectory([]),speed:null,confidence:'low'};
  let travel=0; for(let i=1;i<clean.length;i++) travel+=dist(clean[i],clean[i-1]);
  const displacement=dist(clean[0],clean.at(-1));
  // A stationary bright patch is not a ball track. Require real motion.
  if(travel<0.08 || displacement<0.035) return {points:[],trajectory:buildBallTrajectory([]),speed:null,confidence:'low'};
  const trajectory=buildBallTrajectory(clean);
  return {points:clean,trajectory,speed:null,confidence:clean.length>=8?'high':clean.length>=5?'medium':'low'};
}

export function estimateDeliverySpeedKmh(samples,distanceMeters){
  const clean=(samples||[]).filter(s=>s&&s.radiusFrac>0&&Number.isFinite(s.t));
  if(clean.length<6||!distanceMeters)return null;
  const seconds=(clean.at(-1).t-clean[0].t)/1000; if(seconds<.22||seconds>2.2)return null;
  const growth=clean.at(-1).radiusFrac/Math.max(.0001,clean[0].radiusFrac); if(growth<1.22)return null;
  let reversals=0; for(let i=1;i<clean.length;i++) if(clean[i].radiusFrac<clean[i-1].radiusFrac*.86)reversals++;
  if(reversals>Math.ceil(clean.length*.25))return null;
  const kmh=(distanceMeters/seconds)*3.6; if(kmh<35||kmh>165)return null;
  return {kmh:Math.round(kmh),confidence:clean.length>=10&&reversals<=1?'high':'medium'};
}

export function estimateBallSpeedFromTrack(points,distanceMeters){
  if(!points||points.length<6||!distanceMeters)return null;
  const a=points[0],b=points.at(-1),dt=(b.t-a.t)/1000; if(dt<.22||dt>2.2)return null;
  const kmh=distanceMeters/dt*3.6; if(kmh<35||kmh>165)return null;
  return {kmh:Math.round(kmh),confidence:points.length>=10?'high':'medium'};
}

export function drawBallTrajectory(ctx,trajectory,w,h,currentTime){
  if(!trajectory?.curvePoints?.length)return;
  const cp=trajectory.curvePoints;
  const timed=typeof currentTime==='number'&&cp.every(p=>typeof p.t==='number');
  const endT=cp.at(-1)?.t;
  const visible=timed&&currentTime<endT?cp.filter(p=>p.t<=currentTime):cp;
  if(visible.length<2)return;
  const hit=trajectory.hitPoint;           // bat se lagne ka point (agar bat ke baad ka path diya ho)
  const pre=hit?visible.filter(p=>p.t<=hit.t):visible;
  const post=hit?visible.filter(p=>p.t>=hit.t):[];
  const W=Math.max(7,w/55);                // mota "broadcast tube" jaisa
  const RED=['#d4141c','rgba(255,160,160,.9)'], GOLD=['#f59e0b','rgba(255,236,170,.95)'];
  ctx.save();ctx.lineCap='round';ctx.lineJoin='round';
  const path=(pts,dx=0,dy=0)=>{ctx.beginPath();pts.forEach((p,i)=>i?ctx.lineTo(p.x*w+dx,p.y*h+dy):ctx.moveTo(p.x*w+dx,p.y*h+dy));};
  const tube=(pts,[base,hi])=>{
    if(pts.length<2)return;
    ctx.strokeStyle='rgba(0,0,0,.35)';ctx.lineWidth=W*1.35;path(pts,W*.12,W*.2);ctx.stroke();   // shadow
    ctx.strokeStyle=base;ctx.lineWidth=W;path(pts);ctx.stroke();                                 // body
    ctx.strokeStyle=hi;ctx.lineWidth=W*.32;path(pts,-W*.14,-W*.14);ctx.stroke();                 // highlight
  };
  tube(pre,RED);tube(post,GOLD);
  const head=visible.at(-1),inPost=post.length>1,col=inPost?GOLD:RED;
  const hx=head.x*w,hy=head.y*h,hr=W*.95;
  const g=ctx.createRadialGradient(hx-hr*.35,hy-hr*.35,hr*.1,hx,hy,hr);
  g.addColorStop(0,'#fff');g.addColorStop(.35,col[1]);g.addColorStop(1,col[0]);
  ctx.fillStyle=g;ctx.beginPath();ctx.arc(hx,hy,hr,0,Math.PI*2);ctx.fill();
  const label=(p,text)=>{ctx.font=`900 ${Math.max(11,w/50)}px sans-serif`;const tw=ctx.measureText(text).width;ctx.fillStyle='rgba(3,7,18,.8)';ctx.fillRect(p.x*w+12,p.y*h-24,tw+12,20);ctx.fillStyle='#fff';ctx.fillText(text,p.x*w+18,p.y*h-9);};
  const marker=(p,color,text)=>{
    if(timed&&typeof p.t==='number'){const k=(currentTime-p.t)/0.45;if(k>=0&&k<1){ctx.strokeStyle='rgba(255,255,255,'+(1-k)+')';ctx.lineWidth=Math.max(2,w/300);ctx.beginPath();ctx.arc(p.x*w,p.y*h,Math.max(14,w/30)*(1+1.6*k),0,Math.PI*2);ctx.stroke();}}
    ctx.fillStyle=color.replace('1)','.25)');ctx.beginPath();ctx.arc(p.x*w,p.y*h,Math.max(14,w/30),0,Math.PI*2);ctx.fill();
    ctx.fillStyle=color;ctx.beginPath();ctx.arc(p.x*w,p.y*h,Math.max(6,w/70),0,Math.PI*2);ctx.fill();
    label(p,text);
  };
  const reached=p=>p&&(!timed||typeof p.t!=='number'||p.t<=currentTime||currentTime>=endT);
  const bp=trajectory.bouncePoint;
  if(reached(bp))marker(bp,'rgba(239,68,68,1)','BOUNCE');
  if(hit&&reached(hit))marker(hit,'rgba(245,158,11,1)','BAT');
  ctx.restore();
}

/* "AI umpire" read of the delivery — line/length/swing computed from the
   REAL tracked trajectory, not invented numbers. A single 2D phone camera
   with no stump/pitch reference can't honestly measure "5.3° spin" or an
   exact mph — what it CAN measure from pixel positions is where the ball
   bounced relative to the batsman, how far up the pitch, and how much it
   drifted sideways. That's reported as categories a player can act on,
   not manufactured precision. */
export function analyzeBallLine(trajectory,batsmanCentroidX,batsmanFeetY){
  const pts=trajectory?.points; if(!pts||pts.length<4)return null;
  const bounceIdx=trajectory.bounceIndex; const bouncePoint=trajectory.bouncePoint;
  const refX=typeof batsmanCentroidX==='number'?batsmanCentroidX:0.5;
  const lineRef=bouncePoint||pts.at(-1);
  const lineOffset=lineRef.x-refX;
  const line=Math.abs(lineOffset)<0.05?'Seedha (stumps ki line)':(lineOffset<0?'Off-side ki line':'Leg-side ki line');
  let length='Good length';
  if(bouncePoint&&typeof batsmanFeetY==='number'){
    const gap=batsmanFeetY-bouncePoint.y;
    length=gap<0.12?'Full length':gap>0.32?'Short pitched':'Good length';
  }
  const first=pts[0],last=pts.at(-1);
  const straightX=(frac)=>first.x+(last.x-first.x)*frac;
  let maxDev=0; pts.forEach((p,i)=>{const frac=i/(pts.length-1); maxDev=Math.max(maxDev,Math.abs(p.x-straightX(frac)));});
  const swing=maxDev<0.02?'Seedha aayi, koi swing nahi':maxDev<0.05?'Thoda movement':'Achha khasa swing/turn';
  return {line,length,swing,bouncePoint,bounceIndex:bounceIdx,deviationFrac:Math.round(maxDev*1000)/1000};
}
