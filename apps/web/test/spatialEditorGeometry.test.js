import assert from 'node:assert/strict';
import { test } from 'node:test';
import { suggestNextToTargetRegion } from '../src/components/games/spatialEditorGeometry.js';

test('suggests a beside region that fits the movable object next to its reference', () => {
  const region = suggestNextToTargetRegion(
    { width: 140, height: 140 },
    { x: 660, y: 330, width: 230, height: 290 },
    60
  );

  assert.deepEqual(region, { x: 490, y: 375, width: 140, height: 200 });
});

test('places the suggested region on the right when the reference is near the left edge', () => {
  const region = suggestNextToTargetRegion(
    { width: 140, height: 140 },
    { x: 80, y: 200, width: 230, height: 200 },
    60
  );

  assert.deepEqual(region, { x: 340, y: 200, width: 140, height: 200 });
});
