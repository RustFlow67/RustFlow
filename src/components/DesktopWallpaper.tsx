"use client";
import { useEffect, useRef } from 'react';

/** Canvas animation is scheduled only while the window is visible and focused. */
export default function DesktopWallpaper({ active }: { active:boolean }) {
  const ref=useRef<HTMLCanvasElement>(null);
  useEffect(()=>{
    const canvas=ref.current;
    const ctx=canvas?.getContext('2d');
    if (!canvas || !ctx || !active || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let frame=0, width=0, height=0, last=0, time=0, px=0, py=0;
    const resize=()=>{const ratio=Math.min(devicePixelRatio || 1,1.25);width=innerWidth;height=innerHeight;canvas.width=Math.round(width*ratio);canvas.height=Math.round(height*ratio);ctx.setTransform(ratio,0,0,ratio,0,0);};
    const pointer=(event:PointerEvent)=>{px=event.clientX/Math.max(width,1)-.5;py=event.clientY/Math.max(height,1)-.5;};
    const draw=(now:number)=>{
      frame=requestAnimationFrame(draw);
      if(now-last<33)return;
      time+=Math.min(now-last,50)*.00035;last=now;
      ctx.clearRect(0,0,width,height);
      const cx=width*.77+px*26,cy=height*.36+py*18,r=Math.min(width,height)*.23;
      ctx.strokeStyle='rgba(205,205,210,.16)';ctx.lineWidth=1;
      for(let j=0;j<5;j++){
        ctx.save();ctx.translate(cx,cy);ctx.rotate(time*.25+j*.64);ctx.beginPath();
        ctx.ellipse(0,0,r,r*(.28+j*.12),j*.3,0,Math.PI*2);ctx.stroke();ctx.restore();
      }
      ctx.save();ctx.translate(cx,cy);ctx.rotate(time*.18);
      for(let j=0;j<2;j++) {ctx.beginPath();for(let i=0;i<6;i++){const a=i*Math.PI/3+(j?Math.PI/6:0);const x=Math.cos(a)*r*(j?.62:.85),y=Math.sin(a)*r*(j?.62:.85);if(!i)ctx.moveTo(x,y);else ctx.lineTo(x,y);}ctx.closePath();ctx.stroke();}ctx.restore();
      for(let y=0;y<15;y++)for(let x=0;x<38;x++){
        const depth=y/15, xPos=(x/37-.5)*width*(.45+depth*1.1)+width*.54+px*14;
        const yPos=height*.58+depth*depth*height*.52+Math.sin(x*.31+time*2+y*.4)*8*depth;
        ctx.fillStyle=`rgba(210,210,215,${.08+depth*.3})`;ctx.fillRect(xPos,yPos,1.2+depth,1.2+depth);
      }
    };
    resize();window.addEventListener('resize',resize);window.addEventListener('pointermove',pointer,{passive:true});frame=requestAnimationFrame(draw);
    return()=>{cancelAnimationFrame(frame);window.removeEventListener('resize',resize);window.removeEventListener('pointermove',pointer);ctx.clearRect(0,0,width,height);};
  },[active]);
  return <canvas className="desktop-wallpaper" ref={ref} aria-hidden="true" data-active={active ? 'true':'false'}/>;
}
