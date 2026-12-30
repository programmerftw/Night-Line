import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { effort } from './surface.js';
import { TemporalPass } from './temporal.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

/**
 * What each graphics level spends. pixels: most the finished picture may have, in millions; scale: share of that actually
 * drawn before the temporal pass rebuilds it; mirror: [divides resolution, redraw every n frames, metres of street in it];
 * lamps, and turning shadows on or off, need new shaders and freeze the game for a moment, so they wait for a pause in the ride.
 */
const TIERS = {
  low: { pixels: 1.3, ratio: 1, scale: 0.67, shadow: 0, mirror: [4, 2, 45], shade: false, haze: false, bloom: true, lights: 5, weather: 0, lamps: 3, rain: 500, far: 150, near: 20 },
  medium: { pixels: 2.1, ratio: 1.25, scale: 0.77, shadow: 1024, mirror: [3, 2, 70], shade: false, haze: true, bloom: true, lights: 8, weather: 1, lamps: 5, rain: 1000, far: 220, near: 45 },
  high: { pixels: 3.8, ratio: 1.5, scale: 0.8, shadow: 2048, mirror: [2, 1, 90], shade: true, haze: true, bloom: true, lights: 14, weather: 1, lamps: 8, rain: 1500, far: 290, near: 65 },
  ultra: { pixels: 6, ratio: 2, scale: 0.85, shadow: 4096, mirror: [1.5, 1, 130], shade: true, haze: true, bloom: true, lights: 14, weather: 1, lamps: 8, rain: 1800, far: 380, near: 100 },
};
const ORDER = ['low', 'medium', 'high', 'ultra'], NAMES = { low: 'Low', medium: 'Medium', high: 'High', ultra: 'Ultra' };

/** First guess from the graphics chip's name; the frame rate corrects it. */
export function guess(renderer) {
  const gl = renderer.getContext(), info = gl.getExtension('WEBGL_debug_renderer_info'), name = String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
  const chip = name.replace(/\((tm|r)\)/gi, ' ').replace(/\s+/g, ' ');
  if (/swiftshader|llvmpipe|basic render|software/i.test(chip)) return 'low';
  if (/apple m([3-9]|\d\d|[12] (pro|max|ultra))|rtx|radeon rx|arc a\d|geforce gtx 1[06-9]/i.test(chip)) return 'high';
  if (/intel.*(iris|xe|arc)|radeon (pro|vega)|geforce|apple/i.test(chip)) return 'medium';
  return 'low';
}

const calm = matchMedia('(prefers-reduced-motion: reduce)');
const MOON = new THREE.Vector3(0.5, 0.62, -0.6).normalize();
const RAIN = 1800;
const MAX_LAMPS = 8;

const skyMaterial = () => new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false, uniforms: { moon: { value: MOON } },
  vertexShader: 'varying vec3 d; void main(){ d=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
  fragmentShader: `varying vec3 d; uniform vec3 moon;
    float hash(vec3 p){ return fract(sin(dot(p,vec3(12.9898,78.233,37.719)))*43758.5453); }
    float noise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
      return mix(mix(hash(vec3(i,0.)),hash(vec3(i+vec2(1,0),0.)),f.x),mix(hash(vec3(i+vec2(0,1),0.)),hash(vec3(i+vec2(1,1),0.)),f.x),f.y); }
    void main(){
      vec3 v=normalize(d); float h=v.y;
      vec3 c=mix(vec3(.15,.062,.09),vec3(.026,.03,.072),smoothstep(-.02,.2,h)); // city glow under an overcast night
      c=mix(c,vec3(.006,.009,.022),smoothstep(.12,.65,h));
      vec2 a=normalize(v.xz+1e-5);
      c+=vec3(.34,.13,.09)*exp(-abs(h+.01)*13.)*pow(max(0.,dot(a,normalize(vec2(1.,-.75)))),3.); // harbor glow
      float cl=noise(v.xz/(h+.18)*2.2)*.6+noise(v.xz/(h+.18)*5.)*.4;
      c+=vec3(.05,.036,.055)*smoothstep(.4,.9,cl)*smoothstep(.03,.2,h);
      float m=dot(v,moon);
      c+=vec3(.85,.92,1.1)*smoothstep(.99935,.9995,m)*(.75+.35*noise(v.xy*70.))*(1.-.75*smoothstep(.45,.8,cl))+vec3(.1,.14,.26)*pow(max(m,0.),220.)+vec3(.02,.03,.06)*pow(max(m,0.),12.);
      gl_FragColor=vec4(c,1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
});

// Last pass in linear light: sharpening, radial smear at speed, a little lens fringe, film grain.
const LENS = {
  uniforms: { tDiffuse: { value: null }, speed: { value: 0 }, time: { value: 0 }, texel: { value: new THREE.Vector2() } },
  vertexShader: 'varying vec2 v; void main(){ v=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
  fragmentShader: `varying vec2 v; uniform sampler2D tDiffuse; uniform float speed,time; uniform vec2 texel;
    float hash(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }
    void main(){
      vec2 d=v-vec2(.5,.52); float r=dot(d,d), amt=speed*smoothstep(.08,.5,r)*.045, j=hash(v*917.+time);
      vec3 c=vec3(0.);
      for(int i=0;i<8;i++) c+=texture2D(tDiffuse,v-d*amt*(float(i)+j)/8.).rgb;
      c/=8.;
      // Contrast-adaptive sharpening: strong on soft detail, gentle on edges that are already crisp
      vec3 n=texture2D(tDiffuse,v+vec2(0.,texel.y)).rgb,s=texture2D(tDiffuse,v-vec2(0.,texel.y)).rgb,e=texture2D(tDiffuse,v+vec2(texel.x,0.)).rgb,w=texture2D(tDiffuse,v-vec2(texel.x,0.)).rgb;
      vec3 lo=min(c,min(min(n,s),min(e,w))),hi=max(c,max(max(n,s),max(e,w)));
      vec3 k=sqrt(clamp(min(lo,1.-min(hi,1.))/max(hi,1e-3),0.,1.))*-.19*(1.-min(1.,amt*40.));
      c=max((c+(n+s+e+w)*k)/(1.+4.*k),0.);
      vec2 f=d*r*.006;
      c.r=mix(c.r,texture2D(tDiffuse,v+f).r,.6*(1.-min(1.,amt*30.))); c.b=mix(c.b,texture2D(tDiffuse,v-f).b,.6*(1.-min(1.,amt*30.)));
      // Grade: cool shadows, clean highlights, a little more contrast
      float l=dot(c,vec3(.2126,.7152,.0722));
      c=mix(vec3(l),c,1.02); c*=mix(vec3(.92,1.,1.09),vec3(1.03,1.,.97),smoothstep(.02,.45,l)); c=pow(max(c,0.),vec3(1.09))*1.12;
      c*=1.-r*.6;
      c+=(hash(v*1301.+time*1.7)-.5)*.012*(.4+c);
      gl_FragColor=vec4(max(c,0.),1.);
    }`,
};

/** Rain streaks in a box that wraps around the camera. */
function createRain(scene) {
  const p = new Float32Array(RAIN * 6), end = new Float32Array(RAIN * 2);
  for (let i = 0; i < RAIN; i++) {
    const q = [Math.random() * 24, Math.random() * 14, Math.random() * 24];
    p.set([...q, ...q], i * 6); end[i * 2 + 1] = 1;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('end', new THREE.BufferAttribute(end, 1));
  const rain = new THREE.LineSegments(g, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { time: { value: 0 }, eye: { value: new THREE.Vector3() }, move: { value: new THREE.Vector3() } },
    vertexShader: `attribute float end; uniform float time; uniform vec3 eye,move; varying float k;
      void main(){ vec3 box=vec3(24.,14.,24.), fall=vec3(.8,-13.,.4), p=mod(position+fall*time-eye,box)-box*.5;
        p+=eye+(fall-move)*.022*end; vec4 m=viewMatrix*vec4(p,1.); k=(1.-end)*smoothstep(12.,3.,-m.z)*smoothstep(.6,2.,-m.z); gl_Position=projectionMatrix*m; }`,
    fragmentShader: 'varying float k; void main(){ gl_FragColor=vec4(vec3(.55,.6,.72)*k*.75,1.); }',
  }));
  rain.frustumCulled = false; rain.renderOrder = 5; rain.layers.set(1);
  scene.add(rain);
  return rain;
}

/** Mirrors the scene in the road plane under the rider, for wet-ground reflections. */
function createMirror(renderer, scene, camera, wet) {
  const target = new THREE.WebGLRenderTarget(8, 8, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, samples: 0 });
  const eye = new THREE.PerspectiveCamera(), plane = new THREE.Plane(), clip = new THREE.Vector4(), q = new THREE.Vector4();
  const view = new THREE.Vector3(), aim = new THREE.Vector3(), up = new THREE.Vector3(), n = new THREE.Vector3(0, 1, 0);
  wet.map.value = target.texture;
  const flip = (v) => v.addScaledVector(plane.normal, -2 * plane.distanceToPoint(v));
  return {
    resize(w, h) { target.setSize(Math.max(1, Math.round(w)), Math.max(1, Math.round(h))); },
    render(point, normal, dt, s, far) {
      n.lerp(normal, 1 - Math.exp(-10 * dt)).normalize();
      plane.setFromNormalAndCoplanarPoint(n, point);
      camera.updateMatrixWorld();
      if (plane.distanceToPoint(camera.position) < 0.05) { wet.on.value = 0; return; }
      wet.on.value = 1;
      flip(view.copy(camera.position));
      aim.set(0, 0, -1).applyQuaternion(camera.quaternion).add(camera.position); flip(aim);
      up.set(0, 1, 0).applyQuaternion(camera.quaternion).reflect(plane.normal);
      eye.position.copy(view); eye.up.copy(up); eye.lookAt(aim); eye.updateMatrixWorld();
      eye.projectionMatrix.copy(camera.projectionMatrix);
      wet.matrix.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(eye.projectionMatrix).multiply(eye.matrixWorldInverse);
      // Oblique near plane: nothing below the road may show up in the mirror
      const local = plane.clone().applyMatrix4(eye.matrixWorldInverse), e = eye.projectionMatrix.elements;
      clip.set(local.normal.x, local.normal.y, local.normal.z, local.constant);
      q.set((Math.sign(clip.x) + e[8]) / e[0], (Math.sign(clip.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
      clip.multiplyScalar(2 / clip.dot(q));
      e[2] = clip.x; e[6] = clip.y; e[10] = clip.z + 1 - 0.003; e[14] = clip.w;
      eye.projectionMatrixInverse.copy(eye.projectionMatrix).invert();
      const shadows = renderer.shadowMap.autoUpdate;
      renderer.shadowMap.autoUpdate = false; wet.on.value = 0; // no feedback from the wet surfaces themselves
      wet.show(s - 15, s + far, -1); // far houses are too small to matter in a puddle
      renderer.setRenderTarget(target); renderer.clear(); renderer.render(scene, eye); renderer.setRenderTarget(null);
      renderer.shadowMap.autoUpdate = shadows; wet.on.value = 1;
    },
  };
}

export function createLook(renderer, scene, camera, lamps, lights, wet) {
  camera.layers.enable(1); // layer 1: things the mirror must not see (the wet road itself, ground glow, rain)
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.22;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  scene.fog = new THREE.Fog('#151a30', 24, 250);

  const sky = new THREE.Mesh(new THREE.SphereGeometry(900, 32, 24), skyMaterial());
  sky.renderOrder = -1; sky.frustumCulled = false;
  scene.add(sky);

  // Reflections come from a tiny stand-in city: the sky plus a few neon slabs.
  const env = new THREE.Scene();
  env.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), skyMaterial()));
  for (const [x, y, z, w, h, d, c] of [[-14, 5, -10, 1, 3, 14, '#ff3cac'], [-14, 9, 8, 1, 5, 9, '#ffa552'], [15, 3, -8, 1, 1.5, 16, '#3cf0ff'], [0, 13, -18, 7, 1, 1, '#ffd0a0'], [4, 16, 10, 5, 1, 3, '#8fb0ff']]) {
    const box = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(4) }));
    box.position.set(x, y, z); env.add(box);
  }
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(env, 0.02).texture;
  scene.environmentIntensity = 0.55;
  pmrem.dispose();

  scene.add(new THREE.HemisphereLight('#7f8cb8', '#2c2436', 0.95));
  const moon = new THREE.DirectionalLight('#8fb0ff', 0.7);
  moon.shadow.mapSize.set(2048, 2048);
  Object.assign(moon.shadow.camera, { left: -22, right: 22, top: 22, bottom: -22, near: 1, far: 140 });
  moon.shadow.bias = -0.0004; moon.shadow.normalBias = 0.04;
  scene.add(moon, moon.target);

  // Eight real lights walk down the lamp list, fading in and out at the ends so swaps never pop.
  const pool = Array.from({ length: MAX_LAMPS }, () => {
    const l = new THREE.PointLight('#ffa552', 0, 26, 1.7);
    scene.add(l);
    return l;
  });

  // Neon rims ride along on both sides, plus a soft fill from the camera, so the rider always reads
  const rims = [['#ffb27a', 13, 1.9, 1.8, -0.7], ['#7fd4ff', 15, -1.9, 1.7, -0.7], ['#ffeee2', 6, 0.4, 1.9, 1.7]].map(([color, power, x, y, z]) => {
    const light = new THREE.PointLight(color, power, 5, 1.6);
    scene.add(light);
    return { light, at: new THREE.Vector3(x, y, z) };
  });
  const rain = createRain(scene), mirror = createMirror(renderer, scene, camera, wet);
  let clock = 0, speed = 0;

  const composer = new EffectComposer(renderer), temporal = new TemporalPass(scene, camera);
  const glows = lights.map((l) => ({ ...l, color: new THREE.Color(l.color) }));
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.36, 0.5, 1.0);
  composer.addPass(temporal);
  composer.addPass(bloom);
  const lens = new ShaderPass(LENS);
  composer.addPass(lens);
  composer.addPass(new OutputPass());
  let tier = TIERS.high, auto = true, level = 'high', detail = 1, slow = 0, quick = 0, climbs = 0, settle = 0, frame = 0, lamplight = MAX_LAMPS, owed = false;

  function resize() {
    const w = innerWidth, h = innerHeight, ratio = Math.min(devicePixelRatio, tier.ratio, Math.sqrt((tier.pixels * 1e6) / (w * h)));
    // On High and Ultra, ordinary screens have few enough pixels to draw them all
    temporal.scale = Math.min(1, tier.scale * (tier.shade ? Math.max(1, 1.2 / ratio) : 1)) * detail;
    lens.uniforms.texel.value.set(1 / (w * ratio), 1 / (h * ratio));
    renderer.setPixelRatio(ratio); renderer.setSize(w, h);
    composer.setPixelRatio(ratio); composer.setSize(w, h); mirror.resize((w * ratio) / tier.mirror[0], (h * ratio) / tier.mirror[0]);
    camera.aspect = w / h; camera.updateProjectionMatrix();
  }
  addEventListener('resize', resize);

  /** heavy: also switch the parts that need new shaders. Not while riding. */
  function use(name, heavy) {
    level = name; tier = TIERS[name]; detail = 1; slow = quick = 0;
    if (heavy) {
      moon.castShadow = renderer.shadowMap.enabled = tier.shadow > 0;
      if (tier.shadow && moon.shadow.mapSize.x !== tier.shadow) { moon.shadow.mapSize.set(tier.shadow, tier.shadow); moon.shadow.map?.dispose(); moon.shadow.map = null; }
      lamplight = tier.lamps; pool.forEach((l, i) => { l.visible = i < lamplight; });
    }
    owed = !heavy;
    bloom.enabled = tier.bloom; temporal.rich = tier.shade || tier.haze; temporal.shade(tier.shade);
    effort.lights.value = tier.lights; effort.weather.value = tier.weather; rain.geometry.setDrawRange(0, tier.rain * 2);
    resize();
    look.onQuality?.(auto ? `Automatic is using ${NAMES[name]} on this computer. It adapts if the ride is not smooth.` : '');
  }

  const look = {
    onQuality: null,
    /** 'auto' or a level name. */
    setQuality(q) { auto = !(q in TIERS); use(auto ? guess(renderer) : q, true); },
    /** The ride has stopped for a moment: finish a change of level that needs new shaders. */
    rest() { settle = 0.6; if (owed) use(level, true); },
    /** ground: the road point under the rider; normal: its up direction; v: speed in m/s. */
    update(dt, s, focus, ground, normal, v, behind) {
      // Below about 50 fps for a while: draw fewer pixels first, then drop a level. Long and clearly smooth: give some back.
      settle = Math.max(0, settle - dt);
      if (!settle) {
        slow = dt > 1 / 50 ? slow + dt : Math.max(0, slow - dt * 1.5); quick = dt < 1 / 57 ? quick + dt : 0;
        if (slow > 1.4) {
          slow = 0;
          if (detail > 0.7) { detail *= 0.85; resize(); } else if (auto && level !== 'low') use(ORDER[ORDER.indexOf(level) - 1], false);
        } else if (quick > 12 && detail < 1 && climbs < 2) { quick = 0; climbs++; detail = Math.min(1, detail / 0.85); resize(); }
      }
      clock += dt; speed += (Math.min(1, Math.max(0, (v - 6) / 12)) - speed) * (1 - Math.exp(-4 * dt));
      lens.uniforms.speed.value = calm.matches ? 0 : speed; lens.uniforms.time.value = clock % 10;
      const u = rain.material.uniforms;
      u.time.value = clock; u.eye.value.copy(camera.position); u.move.value.set(0, 0, -1).applyQuaternion(camera.quaternion).multiplyScalar(v);
      const yaw = Math.atan2(camera.position.x - focus.x, camera.position.z - focus.z);
      for (const { light, at } of rims) light.position.copy(at).applyAxisAngle(camera.up, yaw).add(focus);
      sky.position.copy(camera.position);
      moon.target.position.copy(focus);
      moon.position.copy(focus).addScaledVector(MOON, 70);
      const first = Math.max(0, lamps.findIndex((l) => l.s > s - 18)), end = Math.min(s + 80, lamps[first + lamplight]?.s ?? Infinity);
      pool.forEach((light, i) => {
        // Slot by lamp index so a lamp keeps its light while it is in range; fade by distance to both ends of the window.
        const lamp = i < lamplight ? lamps[first + ((i - (first % lamplight) + lamplight) % lamplight)] : null;
        if (!lamp) { light.intensity = 0; return; }
        light.position.copy(lamp.pos); light.color.set(lamp.color);
        light.intensity = lamp.power * Math.min(1, Math.max(0, (lamp.s - s + 18) / 8), Math.max(0, (end - lamp.s) / 14));
      });
      temporal.focus.copy(focus);
      if (tier.haze) temporal.setHaze(glows.filter((l) => l.s > s - (behind ? 60 : 12) && l.s < s + 90 && l.power > 6 && !l.clear).sort((a, b) => a.pos.distanceTo(camera.position) / Math.sqrt(a.power) - b.pos.distanceTo(camera.position) / Math.sqrt(b.power)));
      else temporal.setHaze([]);
      if (frame++ % tier.mirror[1] === 0) mirror.render(ground, normal, dt * tier.mirror[1], s, tier.mirror[2]);
      wet.show(s - (behind ? 180 : 60), s + tier.far, s + tier.near);
    },
    /** Draw every part of the city once while loading, so nothing is uploaded or compiled mid-run. */
    async warm() {
      wet.show(-Infinity, Infinity, Infinity);
      await renderer.compileAsync(scene, camera); // lets the driver use every core
      const all = [];
      scene.traverse((o) => { if (o.frustumCulled) { all.push(o); o.frustumCulled = false; } });
      for (const near of [Infinity, -Infinity]) { wet.show(-Infinity, Infinity, near); composer.render(); }
      for (const o of all) o.frustumCulled = true;
    },
    render() { composer.render(); },
  };
  return look;
}
