"use client";
import { useEffect, useRef } from 'react';
import * as THREE from 'three';

/** The scene is always present; animation stops when the window is hidden/minimized. */
export default function DesktopWallpaper({ active }: { active:boolean }) {
  const ref=useRef<HTMLCanvasElement>(null);
  const activeRef=useRef(active);
  useEffect(()=>{activeRef.current=active;},[active]);
  useEffect(()=>{
    const canvas=ref.current;if(!canvas)return;
    let renderer:THREE.WebGLRenderer;
    try { renderer=new THREE.WebGLRenderer({canvas,alpha:true,antialias:true,powerPreference:'low-power'}); } catch { return; }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio,1.25));
    const scene=new THREE.Scene();const camera=new THREE.PerspectiveCamera(38,1,.1,100);camera.position.set(0,0,10);
    const group=new THREE.Group();scene.add(group);
    const material=new THREE.MeshStandardMaterial({color:0x999ca4,metalness:.85,roughness:.22});
    const sphere=new THREE.Mesh(new THREE.IcosahedronGeometry(1.05,4),material);group.add(sphere);
    for(let i=0;i<3;i++) {const ring=new THREE.Mesh(new THREE.TorusGeometry(2.15+i*.14,.105,20,120),material);ring.rotation.set(.9+i*.55,.3+i*.7,i*.85);group.add(ring);}
    scene.add(new THREE.AmbientLight(0x8893ad,1.3));
    for(const [x,y,z,color,intensity] of [[-5,5,7,0xffffff,40],[5,0,3,0x9eb8e9,32],[0,-5,4,0xffffff,22]] as const){const light=new THREE.PointLight(color,intensity);light.position.set(x,y,z);scene.add(light);}
    let frame=0,last=0;
    const resize=()=>{const w=canvas.clientWidth,h=canvas.clientHeight;if(!w||!h)return;renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();group.position.x=camera.aspect>1.4?1.5:.5;renderer.render(scene,camera);};
    const draw=(now:number)=>{frame=requestAnimationFrame(draw);if(!activeRef.current||now-last<33)return;last=now;group.rotation.y+=.003;group.rotation.z+=.001;renderer.render(scene,camera);};
    resize();window.addEventListener('resize',resize);frame=requestAnimationFrame(draw);
    return()=>{cancelAnimationFrame(frame);window.removeEventListener('resize',resize);group.traverse(o=>{if(o instanceof THREE.Mesh)o.geometry.dispose();});material.dispose();renderer.dispose();};
  },[]);
  return <canvas className="desktop-wallpaper" ref={ref} aria-hidden="true" data-active={active?'true':'false'}/>;
}
