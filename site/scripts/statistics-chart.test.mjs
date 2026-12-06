import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chartGeometry, yearOverYear } from '../src/lib/presentation/statistics.ts';

function point(time, value, options = {}) {
  return { time, period: String(time), shortPeriod: String(time), value, ...options };
}

test('chart leaves gaps for suppressed and unlisted periods while retaining an official zero', () => {
  const chart = chartGeometry([
    point(0, null, { outsideArchive: true }),
    point(1, 0), point(2, 0), point(3, null), point(4, 6), point(6, 8),
  ], 1);

  assert.equal(chart.first.time, 1);
  assert.equal(chart.low, 0);
  assert.equal(chart.hasGaps, true);
  assert.deepEqual(chart.segments.map(segment => segment.map(point => point.time)), [[1, 2], [4], [6]]);
});

test('chart retains a flat zero series and has no geometry when all observations lack a value', () => {
  const chart = chartGeometry([point(1, 0), point(13, 0)], 12);

  assert.equal(chart.hasGaps, false);
  assert.deepEqual(chart.segments[0].map(point => point.y), [50, 50]);
  assert.equal(chartGeometry([point(1, null)], 12), null);
});

test('interannual changes use the same period, retain a current zero and require comparable inputs', () => {
  const prior = point(13, 20, { comparable: true });
  const current = point(25, 0, { comparable: true });
  const nearby = point(14, 8, { comparable: true });

  const comparison = yearOverYear(current, [prior, nearby], 12);
  assert.equal(comparison.previous, prior);
  assert.match(comparison.label, /^-100\s%$/);
  for (const history of [[nearby], [{ ...prior, value: 0 }], [{ ...prior, value: null }], [{ ...prior, comparable: false }]]) {
    assert.equal(yearOverYear(current, history, 12), undefined);
  }
  assert.equal(yearOverYear({ ...current, comparable: false }, [prior], 12), undefined);
});
