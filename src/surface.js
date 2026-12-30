import * as THREE from 'three';

const PER_CELL = 14, CELL = 8, Z0 = 60, CELLS = 150; // the route runs down -z, so slices of z sort the lights

/**
 * Every sign, shopfront and screen as a real light: the nearest ones for each slice of the city sit in a
 * texture the building shader reads, so hundreds of lights cost each pixel only a handful.
 * lights: [{ pos, color, power, reach, lamp }]; lamps fade in only far away, where the live lamp lights stop.
 */
export function lightTable(lights) {
  const data = new Float32Array(PER_CELL * 2 * CELLS * 4), c = new THREE.Color();
  for (let cell = 0; cell < CELLS; cell++) {
    const z = Z0 - (cell + 0.5) * CELL;
    const near = lights.map((l) => ({ l, gap: Math.max(0, Math.abs(l.pos.z - z) - CELL / 2) })).filter(({ l, gap }) => gap < l.reach)
      .sort((a, b) => b.l.power / (4 + b.gap ** 2) - a.l.power / (4 + a.gap ** 2)).slice(0, PER_CELL);
    near.forEach(({ l }, i) => {
      c.set(l.color).multiplyScalar(l.power);
      data.set([l.pos.x, l.pos.y, l.pos.z, l.reach, c.r, c.g, c.b, l.lamp ? 1 : 0], (cell * PER_CELL * 2 + i * 2) * 4);
    });
  }
  const t = new THREE.DataTexture(data, PER_CELL * 2, CELLS, THREE.RGBAFormat, THREE.FloatType);
  t.needsUpdate = true;
  return t;
}

const NOISE = `
  float cityHash(vec3 p){ p=fract(p*.3183099+.1); p*=17.; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
  float cityNoise(vec3 x){ vec3 i=floor(x),f=fract(x); f=f*f*(3.-2.*f);
    return mix(mix(mix(cityHash(i),cityHash(i+vec3(1,0,0)),f.x),mix(cityHash(i+vec3(0,1,0)),cityHash(i+vec3(1,1,0)),f.x),f.y),
      mix(mix(cityHash(i+vec3(0,0,1)),cityHash(i+vec3(1,0,1)),f.x),mix(cityHash(i+vec3(0,1,1)),cityHash(i+vec3(1,1,1)),f.x),f.y),f.z); }`;

/** Shared by every city material, so quality can change without recompiling: lights per pixel, and weathering on or off. */
export const effort = { lights: { value: PER_CELL }, weather: { value: 1 } };

/** Weathers a standard material (grime, rain streaks, wet tops) and lights it from the table. table: { value: texture }. */
export function citySurface(material, table, { weather = true } = {}) {
  const before = material.onBeforeCompile;
  material.onBeforeCompile = (sh, renderer) => {
    before.call(material, sh, renderer);
    Object.assign(sh.uniforms, { cityLights: table, cityCount: effort.lights, cityWeather: effort.weather });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vCity;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        vCity=(modelMatrix*vec4(transformed,1.)).xyz;`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vCity; uniform highp sampler2D cityLights; uniform float cityCount,cityWeather;${NOISE}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        vec3 cityN=inverseTransformDirection(normal,viewMatrix);
        ${weather ? `if(cityWeather>.5){
          float broad=cityNoise(vCity*.33), run=cityNoise(vCity*vec3(2.6,.2,2.6)+3.), wet=cityNoise(vCity*vec3(1.1,.3,1.1)+17.);
          float streak=smoothstep(.5,.85,run)*(1.-abs(cityN.y));
          diffuseColor.rgb*=mix(.62,1.12,broad)*mix(1.,.5,streak);
          roughnessFactor*=mix(1.,.45,smoothstep(.45,.75,wet));
          float top=smoothstep(.7,.95,cityN.y);
          roughnessFactor=mix(roughnessFactor,mix(.55,.08,smoothstep(.42,.6,cityNoise(vCity*.9))),top); diffuseColor.rgb*=1.-.45*top;
        }` : ''}`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        {
          vec3 toEye=normalize(cameraPosition-vCity), paint=diffuseColor.rgb*(1.-metalnessFactor)*.318, f0=mix(vec3(.05),diffuseColor.rgb,metalnessFactor);
          float shine=mix(160.,6.,roughnessFactor), eyeGap=distance(cameraPosition,vCity);
          int cell=int(clamp((${Z0.toFixed(1)}-vCity.z)/${CELL.toFixed(1)},0.,${(CELLS - 1).toFixed(1)}));
          for(int i=0;i<${PER_CELL};i++){
            if(float(i)>=cityCount) break;
            vec4 a=texelFetch(cityLights,ivec2(i*2,cell),0); if(a.w<=0.) break;
            vec3 l=a.xyz-vCity; float d2=dot(l,l), w=1.-d2/(a.w*a.w); if(w<=0.) continue;
            vec4 b=texelFetch(cityLights,ivec2(i*2+1,cell),0); l*=inversesqrt(d2);
            vec3 e=b.rgb*w*w/(.7+d2)*mix(1.,smoothstep(45.,85.,eyeGap),b.w);
            reflectedLight.directDiffuse+=paint*e*max(0.,(dot(cityN,l)+.25)/1.25);
            reflectedLight.directSpecular+=f0*e*pow(max(0.,dot(cityN,normalize(l+toEye))),shine)*(shine+8.)*.04*smoothstep(0.,.3,dot(cityN,l));
          }
        }`);
  };
  // Share one compiled shader between all plain materials; only those with their own extras need another
  const key = `${before === THREE.Material.prototype.onBeforeCompile ? 'plain' : material.uuid}-${weather}`;
  material.customProgramCacheKey = () => key;
  return material;
}
