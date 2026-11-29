"use client";
import { useEffect, useRef } from 'react';
import * as THREE from 'three';

type Animation={start:()=>void;stop:()=>void};
/** A local scene; no animation frame is queued while inactive. */
export default function DesktopWallpaper({active,onError}:{active:boolean;onError:(message:string)=>void}) {
  const canvasRef=useRef<HTMLCanvasElement>(null);
  const animation=useRef<Animation|null>(null);
  useEffect(()=>{
    const canvas=canvasRef.current;if(!canvas)return;
    let renderer:THREE.WebGLRenderer;
    try{renderer=new THREE.WebGLRenderer({canvas,alpha:true,antialias:true,powerPreference:'low-power'});}catch{onError('Не удалось запустить 3D-фон: WebGL недоступен.');return;}
    renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,1.25));
    const scene=new THREE.Scene();
    const camera=new THREE.PerspectiveCamera(38,1,.1,100);camera.position.set(0,0,11);
    // Synthetic studio lighting in a local canvas; no remote HDR or telemetry.
    const studio=document.createElement('canvas');studio.width=512;studio.height=256;
    const context=studio.getContext('2d');
    let environment:THREE.Texture|null=null;
    let studioTexture:THREE.CanvasTexture|null=null;
    if(context){
      const gradient=context.createLinearGradient(0,0,0,256);gradient.addColorStop(0,'#8b8b8b');gradient.addColorStop(.43,'#151515');gradient.addColorStop(.52,'#444444');gradient.addColorStop(1,'#080808');
      context.fillStyle=gradient;context.fillRect(0,0,512,256);
      for(const [x,w,h] of [[32,28,180],[135,50,150],[278,17,210],[407,37,130]] as const){context.fillStyle='#f2f2f2';context.fillRect(x,20,w,h);}
      studioTexture=new THREE.CanvasTexture(studio);studioTexture.mapping=THREE.EquirectangularReflectionMapping;
      const pmrem=new THREE.PMREMGenerator(renderer);environment=pmrem.fromEquirectangular(studioTexture).texture;scene.environment=environment;pmrem.dispose();
    }
    const sculpture=new THREE.Group();scene.add(sculpture);
    const chrome=new THREE.MeshStandardMaterial({color:0xbababa,metalness:1,roughness:.19});
    const sphere=new THREE.Mesh(new THREE.SphereGeometry(.93,48,32),chrome);sculpture.add(sphere);
    const wire=new THREE.Mesh(new THREE.SphereGeometry(.94,20,14),new THREE.MeshBasicMaterial({color:0xd7d7d7,wireframe:true,transparent:true,opacity:.12}));sculpture.add(wire);
    for(let i=0;i<6;i++){
      const ring=new THREE.Mesh(new THREE.TorusGeometry(1.75+i*.12,.055,16,120),chrome);
      ring.rotation.set(.45+i*.42,.35+i*.51,i*.64);sculpture.add(ring);
    }
    scene.add(new THREE.AmbientLight(0xffffff,1));
    const key=new THREE.PointLight(0xffffff,65);key.position.set(-5,6,6);scene.add(key);
    const rim=new THREE.PointLight(0xe2e2e2,35);rim.position.set(5,1,-3);scene.add(rim);
    const positions:number[]=[];const base:number[]=[];
    for(let z=0;z<27;z++)for(let x=0;x<68;x++){const xx=(x-33.5)*.21,zz=(z-13)*.22;positions.push(xx,-3.05,zz);base.push(xx,zz);}
    const pointsGeometry=new THREE.BufferGeometry();pointsGeometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
    const points=new THREE.Points(pointsGeometry,new THREE.PointsMaterial({color:0xffffff,size:.025,transparent:true,opacity:.5,sizeAttenuation:true}));points.rotation.x=-.18;scene.add(points);
    let frame=0,last=0,time=0,playing=false,px=0,py=0;
    const resize=()=>{const w=canvas.clientWidth,h=canvas.clientHeight;if(!w||!h)return;renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();sculpture.position.x=camera.aspect>1.4?.9:.3;};
    const pointer=(event:PointerEvent)=>{px=(event.clientX/Math.max(window.innerWidth,1)-.5)*.09;py=(event.clientY/Math.max(window.innerHeight,1)-.5)*.09;};
    const draw=(now:number)=>{
      if(!playing)return;
      if(now-last>=33){time+=Math.min(now-last,50)*.0004;last=now;sculpture.rotation.y=time*.24+px;sculpture.rotation.x=py;
        const attr=pointsGeometry.getAttribute('position') as THREE.BufferAttribute;
        for(let i=0;i<attr.count;i++){const x=base[i*2],z=base[i*2+1];attr.setY(i,-3.05+Math.sin(x*.85+time*1.4+z*.8)*.13);}
        attr.needsUpdate=true;renderer.render(scene,camera);
      }
      frame=requestAnimationFrame(draw);
    };
    const start=()=>{if(playing)return;playing=true;last=performance.now();frame=requestAnimationFrame(draw);};
    const stop=()=>{playing=false;cancelAnimationFrame(frame);frame=0;};
    animation.current={start,stop};resize();window.addEventListener('resize',resize);window.addEventListener('pointermove',pointer,{passive:true});
    return()=>{stop();animation.current=null;window.removeEventListener('resize',resize);window.removeEventListener('pointermove',pointer);sculpture.traverse(item=>{if(item instanceof THREE.Mesh)item.geometry.dispose();});wire.material.dispose();chrome.dispose();pointsGeometry.dispose();(points.material as THREE.PointsMaterial).dispose();environment?.dispose();studioTexture?.dispose();renderer.dispose();};
  },[onError]);
  useEffect(()=>{if(active)animation.current?.start();else animation.current?.stop();return()=>animation.current?.stop();},[active]);
  return <canvas className="desktop-wallpaper" ref={canvasRef} aria-hidden="true" data-active={active?'true':'false'}/>;
}
