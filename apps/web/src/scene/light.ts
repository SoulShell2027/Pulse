import * as T from 'three'
import type { Frame } from './engine'

export function field() {
  const uniforms = { phase: { value: 0 }, load: { value: 0 }, heat: { value: 0 }, scale: { value: 1 } }
  function points(parent: T.Group, cols: number, rows: number, distribution: string, dust = false) {
    const g = new T.BufferGeometry()
    const coords = new Float32Array(cols * rows * 3)
    let seed = 1209
    for (let y = 0; y < rows; y++)
      for (let x = 0; x < cols; x++) {
        const i = (y * cols + x) * 3
        seed = (seed * 16807) % 2147483647
        coords[i] = x / cols
        coords[i + 1] = y / rows
        coords[i + 2] = seed / 2147483647
      }
    g.setAttribute('position', new T.BufferAttribute(coords, 3))
    const mat = new T.ShaderMaterial({
      uniforms,
      depthWrite: false,
      transparent: true,
      blending: T.AdditiveBlending,
      vertexShader: `
        uniform float phase,load,heat,scale;
        varying vec3 tint;
        varying float alpha;
        const float tau=6.283185307;
        void main(){
          float u=position.x,v=position.y,q=position.z;
          float t=phase;
          vec3 p;
          float hue,shine,size;
          ${distribution}
          vec4 view=modelViewMatrix*vec4(p,1.);
          gl_Position=projectionMatrix*view;
          gl_PointSize=clamp(size*scale/(-view.z),1.,20.);
          vec3 blue=vec3(.06,.67,.61);
          vec3 ice=vec3(.11,1.,.78);
          vec3 pink=vec3(1.,.27,.12);
          vec3 violet=vec3(.96,.66,.28);
          vec3 color=mix(ice,blue,smoothstep(.02,.45,hue));
          color=mix(color,violet,smoothstep(.42,.7,hue));
          color=mix(color,pink,smoothstep(.69,1.,hue));
          tint=mix(color,mix(vec3(1.,.12,.045),vec3(1.,.66,.2),hue),heat);
          alpha=shine*.91;
        }
      `,
      fragmentShader: `
        varying vec3 tint;
        varying float alpha;
        void main(){
          vec2 v=gl_PointCoord*2.-1.;
          float d=dot(v,v);
          float strength=${dust ? 'exp(-4.2*d)' : 'max(0.,1.-d)'};
          gl_FragColor=vec4(tint,clamp(strength*alpha,0.,1.));
        }
      `,
    })
    const obj = new T.Points(g, mat)
    obj.frustumCulled = false
    obj.onBeforeRender = (renderer, scene, camera) => {
      uniforms.scale.value = renderer.domElement.height * camera.projectionMatrix.elements[5] * 0.5
    }
    parent.add(obj)
  }
  function update(f: Frame) {
    uniforms.phase.value = f.beat
    uniforms.heat.value = f.heat
    uniforms.load.value = f.load
  }
  return { points, update, uniforms }
}

export const motes = `
  float a=u*tau*17.+t*(.018+.06*q);
  float r=2.0+pow(q,1.4)*3.25;
  float b=sin(193.4*u)*1.5;
  p=vec3(cos(a)*r,sin(b)*r*.58+.15*sin(t+a),sin(a)*r*.65);
  hue=.5+.47*sin(a+v*3.);
  size=.014+.042*pow(fract(u*117.),5.);
  shine=(.19+.38*pow(.5+.5*sin(t*1.7+u*493.),3.))*(.72+load)*0.82;
`
