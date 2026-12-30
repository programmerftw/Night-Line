import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const HAZE = 10;
const VERT = 'varying vec2 v; void main(){ v=uv; gl_Position=vec4(position.xy,0.,1.); }';
const halton = (i, b) => { let f = 1, r = 0; for (; i > 0; i = Math.floor(i / b)) { f /= b; r += f * (i % b); } return r; };
const quad = (uniforms, fragmentShader) => new FullScreenQuad(new THREE.ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader, depthTest: false, depthWrite: false }));
const u = (o) => Object.fromEntries(Object.entries(o).map(([k, value]) => [k, { value }]));

/**
 * Draws the scene smaller than the screen with a different sub-pixel offset each frame, then rebuilds a full-size,
 * anti-aliased image from this frame plus the reprojected history: the idea behind DLSS and TSR, without the neural net.
 * Between the two it adds contact shadows and light scattered by the wet air, both read from the depth buffer.
 */
export class TemporalPass extends Pass {
  constructor(scene, camera) {
    super();
    Object.assign(this, { scene, camera, needsSwap: false, scale: 0.77, rich: true, frame: 0, fresh: true });
    const target = (depth) => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: depth });
    this.raw = target(true); this.raw.depthTexture = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
    this.lit = target(false); this.history = [target(false), target(false)];
    this.focus = new THREE.Vector3(); this.lastFocus = new THREE.Vector3(); this.view = new THREE.Matrix4(); this.last = new THREE.Matrix4();

    this.air = quad(u({
      color: this.raw.texture, depth: this.raw.depthTexture, inv: new THREE.Matrix4(), eye: new THREE.Vector3(), texel: new THREE.Vector2(), frame: 0, lens: 1, shade: 1,
      at: Array.from({ length: HAZE }, () => new THREE.Vector4()), glow: Array.from({ length: HAZE }, () => new THREE.Vector3()),
    }), `varying vec2 v; uniform sampler2D color,depth; uniform mat4 inv; uniform vec3 eye; uniform vec2 texel; uniform float frame,lens,shade; uniform vec4 at[${HAZE}]; uniform vec3 glow[${HAZE}];
      vec3 world(vec2 p){ vec4 w=inv*vec4(vec3(p,textureLod(depth,p,0.).r)*2.-1.,1.); return w.xyz/w.w; }
      void main(){
        vec3 c=texture2D(color,v).rgb; float z=texture2D(depth,v).r;
        vec3 p=world(v), ray=p-eye; float far=length(ray); ray/=far;
        if(shade>.5&&z<1.&&far<90.){ // contact shadows: how much nearby geometry stands in front of this surface
          vec3 a=world(v+vec2(texel.x,0.))-p, b=p-world(v-vec2(texel.x,0.)), d=world(v+vec2(0.,texel.y))-p, e=p-world(v-vec2(0.,texel.y));
          vec3 n=normalize(cross(dot(a,a)<dot(b,b)?a:b,dot(d,d)<dot(e,e)?d:e));
          float spin=fract(52.9829189*fract(dot(gl_FragCoord.xy+frame*5.588238,vec2(.06711056,.00583715))))*6.2832, size=min(.16,lens*.75/far), shut=0.;
          for(int i=0;i<10;i++){
            float k=(float(i)+.5)/10., t=spin+float(i)*2.39996; vec2 o=vec2(cos(t)*texel.x/texel.y,sin(t))*size*k;
            vec3 q=world(v+o)-p; float l=dot(q,q); shut+=max(0.,dot(q,n)-.012-.0009*far)/(l+.02)*smoothstep(1.4,.3,l);
          }
          float open=clamp(1.-shut*.085,.18,1.); open=mix(open,1.,smoothstep(55.,90.,far));
          c*=mix(open,1.,smoothstep(.7,2.2,max(c.r,max(c.g,c.b)))); // light sources stay bright
        }
        float reach=min(far,160.); // light scattered toward the eye by each lamp, integrated along the ray
        for(int i=0;i<${HAZE};i++){
          vec3 q=at[i].xyz-eye; float b=dot(q,ray), h=sqrt(max(.06,dot(q,q)-b*b));
          c+=glow[i]*(atan((reach-b)/h)+atan(b/h))/h*.0011;
        }
        gl_FragColor=vec4(min(c,vec3(40.)),1.);
      }`);

    this.resolve = quad(u({
      now: this.lit.texture, depth: this.raw.depthTexture, old: null, inv: new THREE.Matrix4(), last: new THREE.Matrix4(), jitter: new THREE.Vector2(), size: new THREE.Vector2(), full: new THREE.Vector2(),
      focus: this.focus, moved: new THREE.Vector3(), keep: 1,
    }), `varying vec2 v; uniform sampler2D now,depth,old; uniform mat4 inv,last; uniform vec2 jitter,size,full; uniform vec3 focus,moved; uniform float keep;
      vec3 squeeze(vec3 c){ return c/(1.+max(c.r,max(c.g,c.b))); } vec3 expand(vec3 c){ return c/max(1e-3,1.-max(c.r,max(c.g,c.b))); }
      vec3 enc(vec3 c){ return vec3(dot(c,vec3(.25,.5,.25)),dot(c,vec3(.5,0.,-.5)),dot(c,vec3(-.25,.5,-.25))); }
      vec3 dec(vec3 c){ float t=c.x-c.z; return vec3(t+c.y,c.x+c.z,t-c.y); }
      vec3 past(vec2 p){ // Catmull-Rom keeps the history sharp as it moves
        vec2 s=p*full, c=floor(s-.5)+.5, f=s-c, w0=f*(-.5+f*(1.-.5*f)), w1=1.+f*f*(-2.5+1.5*f), w2=f*(.5+f*(2.-1.5*f)), w3=f*f*(-.5+.5*f), w=w1+w2;
        vec2 a=(c-1.)/full, b=(c+w2/w)/full, d=(c+2.)/full;
        vec4 r=vec4(texture2D(old,vec2(b.x,a.y)).rgb,1.)*w.x*w0.y+vec4(texture2D(old,vec2(a.x,b.y)).rgb,1.)*w0.x*w.y+vec4(texture2D(old,b).rgb,1.)*w.x*w.y+vec4(texture2D(old,vec2(d.x,b.y)).rgb,1.)*w3.x*w.y+vec4(texture2D(old,vec2(b.x,d.y)).rgb,1.)*w.x*w3.y;
        return max(r.rgb/r.a,0.); }
      void main(){
        vec2 q=v+jitter, best=q; float z=1.; vec3 m=vec3(0.), s=vec3(0.), sum=vec3(0.); float tw=0.;
        vec2 mid=(floor(q*size)+.5)/size;
        for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){
          vec2 p=mid+vec2(x,y)/size; vec3 c=enc(squeeze(texture2D(now,p).rgb)); m+=c; s+=c*c;
          vec2 d=(p-q)*size; float w=exp(-dot(d,d)*2.2); sum+=c*w; tw+=w;
          float e=texture2D(depth,p).r; if(e<z){ z=e; best=p; }
        }
        m/=9.; s=sqrt(max(s/9.-m*m,0.)); vec3 c=sum/tw;
        vec4 p=inv*vec4(vec3(v+(best-mid),z)*2.-1.,1.); p/=p.w;
        vec3 before=p.xyz; bool hers=distance(p.xyz,focus+vec3(0.,.8,0.))<1.5; if(hers) before-=moved; // the rider travels with the camera
        vec4 o=last*vec4(before,1.); vec2 from=o.xy/o.w*.5+.5-(best-mid);
        vec3 h=enc(squeeze(past(from)));
        vec3 r=h-m; float k=max(max(abs(r.x)/(s.x*1.5+1e-4),abs(r.y)/(s.y*1.5+1e-4)),abs(r.z)/(s.z*1.5+1e-4)); if(k>1.) h=m+r/k;
        float on=step(0.,from.x)*step(from.x,1.)*step(0.,from.y)*step(from.y,1.)*keep;
        float travel=length((from-v)*full), a=mix(1.,hers?.4:mix(.075,.2,clamp(travel/40.,0.,1.)),on); // limbs, cloth and hair move on their own: trust the new frame more
        gl_FragColor=vec4(expand(clamp(dec(mix(h,c,a)),0.,.995)),1.);
      }`);
    this.copy = quad(u({ image: null }), 'varying vec2 v; uniform sampler2D image; void main(){ gl_FragColor=texture2D(image,v); }');
  }
  setSize(w, h) {
    this.full = [w, h];
    const a = Math.max(1, Math.round(w * this.scale)), b = Math.max(1, Math.round(h * this.scale));
    this.raw.setSize(a, b); this.lit.setSize(a, b); this.history.forEach((t) => t.setSize(w, h));
    this.air.material.uniforms.texel.value.set(1 / a, 1 / b);
    this.resolve.material.uniforms.size.value.set(a, b); this.resolve.material.uniforms.full.value.set(w, h);
    this.fresh = true;
  }
  shade(on) { this.air.material.uniforms.shade.value = on ? 1 : 0; }
  /** Lights that make the air glow, strongest and nearest first: [{ pos, color: THREE.Color, power }]. */
  setHaze(lights) {
    const { at, glow } = this.air.material.uniforms;
    for (let i = 0; i < HAZE; i++) {
      const l = lights[i];
      if (l) { at.value[i].set(l.pos.x, l.pos.y, l.pos.z, 1); glow.value[i].set(l.color.r, l.color.g, l.color.b).multiplyScalar(l.power); } else glow.value[i].set(0, 0, 0);
    }
  }
  render(renderer, writeBuffer, readBuffer) {
    const { camera, raw, lit, history } = this, i = (this.frame = (this.frame + 1) % 1024), e = camera.projectionMatrix.elements;
    camera.updateMatrixWorld();
    this.view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const jx = (halton((i % 16) + 1, 2) - 0.5) / raw.width, jy = (halton((i % 16) + 1, 3) - 0.5) / raw.height, x8 = e[8], y9 = e[9];
    e[8] -= jx * 2; e[9] -= jy * 2; // moves the picture by (jx, jy) of its size
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    renderer.setRenderTarget(raw); renderer.clear(); renderer.render(this.scene, camera);

    this.air.material.uniforms.inv.value.copy(camera.matrixWorld).multiply(camera.projectionMatrixInverse);
    this.air.material.uniforms.eye.value.copy(camera.position); this.air.material.uniforms.frame.value = i % 16; this.air.material.uniforms.lens.value = e[5] * 0.5;
    e[8] = x8; e[9] = y9; camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    const r = this.resolve.material.uniforms;
    if (this.rich) { renderer.setRenderTarget(lit); this.air.render(renderer); }
    r.now.value = this.rich ? lit.texture : raw.texture;
    r.inv.value.copy(this.view).invert(); r.last.value.copy(this.last); r.jitter.value.set(jx, jy); r.keep.value = this.fresh ? 0 : 1;
    r.moved.value.subVectors(this.focus, this.lastFocus);
    if (r.moved.value.length() > 3) r.keep.value = 0; // respawn: nothing in the history fits
    r.old.value = history[i % 2].texture;
    renderer.setRenderTarget(history[(i + 1) % 2]); this.resolve.render(renderer);
    this.copy.material.uniforms.image.value = history[(i + 1) % 2].texture;
    renderer.setRenderTarget(readBuffer); this.copy.render(renderer);
    this.last.copy(this.view); this.lastFocus.copy(this.focus); this.fresh = false;
  }
}
