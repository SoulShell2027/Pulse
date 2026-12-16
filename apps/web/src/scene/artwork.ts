import * as T from 'three'
import { buildCard } from './card'
import { field, motes } from './light'
import type { Artwork } from './engine'

export function createArtwork(scene: T.Scene, renderer: T.WebGLRenderer): Artwork {
  const card = buildCard(scene, renderer, true)
  const { points, update } = field()
  const orbit = new T.Group()
  card.subject.add(orbit)
  // Front and rear passes travel around the actual heatsink in depth.
  // The opaque model occludes the rear pass via the shared depth buffer.
  for (let i = 0; i < 2; i++) {
    points(
      orbit,
      740,
      56,
      `
      float a=u*tau;
      float d=v-.5,seed=${i}.0;
      float bend=sin(2.*a+t*.63+seed*2.45);
      float rail=4.16+d*(.72+.38*bend)+.24*sin(a*3.-t*.46+seed)+.45*seed;
      float z=sin(a)*1.56;
      float y=.62*cos(a+seed*2.11)-.57*z+(.5+.34*seed)*bend+
        d*(.78+.61*sin(3.*a+t*.63))+.19*cos(t*.66+a*4.+seed);
      p=vec3(rail*cos(a),y,z);
      hue=.46+.44*cos(a+seed*.92)+.07*sin(t*.66+4.*a)+.15*load;
      float streak=pow(.5+.5*cos(3.*a-t*1.42+v*.5+seed),7.);
      shine=(.075+.36*streak+.048*sin(92.*v))*(1.-d*d*3.9);
      size=.024+.01*q;
    `,
    )
  }
  points(orbit, 1024, 1, motes, true)
  points(
    orbit,
    680,
    1,
    `
    float a=q*tau+.26*t;
    float r=4.45+.74*sin(u*552.);
    p=vec3(r*cos(a),.68*cos(a)-1.06*sin(a)+.46*sin(2.*a+t*.63)+.48*cos(u*236.),1.59*sin(a));
    hue=.5+.49*cos(a);
    size=.018+.056*pow(u,4.);
    shine=.3+.6*pow(.5+.5*sin(t*2.+q*163.),3.);
  `,
    true,
  )
  return {
    ...card,
    bounds: [9.2, 5.18],
    update(f) {
      card.update(f)
      orbit.visible = f.flow && f.load > 0
      if (orbit.visible) update(f)
      orbit.rotation.z = 0.105 * Math.sin(f.beat * 0.47)
    },
  }
}
