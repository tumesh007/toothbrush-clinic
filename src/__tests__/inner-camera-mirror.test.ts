import { describe, it, expect } from 'vitest';
import { ZONES_12, ZONES_8 } from '../protocol/zones';
import { ZONE_CAMERA_TARGETS } from '../MouthView';

function toothSet(zones: any[], id: string) {
  return new Set(zones.find((z) => z.id === id)?.toothIds ?? []);
}

describe('inner zone mapping + camera mirror', () => {
  it('12-zone left/right toothIds match across surfaces', () => {
    for (const arch of ['upper', 'lower']) {
      for (const side of ['left', 'right']) {
        const o = toothSet(ZONES_12, `${arch}_${side}_outer`.replace('left','left').replace('right','right'));
        // ids use _outer/_inner
      }
    }
    const ids12 = (a: string, s: string, surf: string) => toothSet(ZONES_12, `${a}_${s}_${surf === 'outer' ? 'outer' : surf === 'inner' ? 'inner' : 'chewing'}`);
    for (const arch of ['upper', 'lower']) {
      for (const side of ['left', 'right']) {
        const o = toothSet(ZONES_12, `${arch}_${side}_outer`);
        const i = toothSet(ZONES_12, `${arch}_${side}_inner`);
        expect(i).toEqual(o);
      }
    }
  });

  it('8-zone left/right toothIds match across surfaces', () => {
    for (const arch of ['upper', 'lower']) {
      for (const side of ['left', 'right']) {
        const o = toothSet(ZONES_8, `q_${arch}_${side}_outer`);
        const i = toothSet(ZONES_8, `q_${arch}_${side}_inner`);
        expect(i).toEqual(o);
      }
    }
  });

  it('side-inner cameras preserve bathroom-mirror (screenRight.x > 0)', () => {
    const sides = ['upper_left_inner','upper_right_inner','lower_left_inner','lower_right_inner'];
    for (const id of sides) {
      const t = ZONE_CAMERA_TARGETS[id];
      const viewDir = t.lookAt.clone().sub(t.pos).normalize();
      const screenRight = viewDir.clone().cross(new (require('three').Vector3)(0,1,0)).normalize();
      expect(screenRight.x).toBeGreaterThan(0);
    }
  });

  it('all inner cameras have visible inner face (visDot > 0.25)', () => {
    const cases: { id: string; n: [number,number,number] }[] = [
      { id: 'upper_left_inner', n: [0,0,1] },
      { id: 'upper_right_inner', n: [0,0,1] },
      { id: 'lower_left_inner', n: [0,0,1] },
      { id: 'lower_right_inner', n: [0,0,1] },
      { id: 'upper_front_inner', n: [0,0,-1] },
      { id: 'lower_front_inner', n: [0,0,-1] },
    ];
    const three = require('three');
    for (const c of cases) {
      const t = ZONE_CAMERA_TARGETS[c.id];
      const pEnamel = t.lookAt;
      const camToP = pEnamel.clone().sub(t.pos).normalize().negate(); // camPos - P
      // visDot = dot(normalize(camPos-P), N_inward)
      const camMinusP = t.pos.clone().sub(pEnamel).normalize();
      const n = new three.Vector3(...c.n).normalize();
      const visDot = camMinusP.dot(n);
      expect(visDot).toBeGreaterThan(0.25);
    }
  });
});