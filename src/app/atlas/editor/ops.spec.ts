import { AtlasDataset } from '../models/atlas.models';
import { checkNetwork } from './check-network';
import { LoggedOp, EditorOp, replay } from './ops';

// Synthetic test map — never real atlas data.
//
//   A(1) ──l── B(2) ──l── C(3)        D(4) has no way
//              └──f→ J(100000)
function base(): AtlasDataset {
  return {
    formatVersion: 1,
    sourceVersion: 'test',
    map: { width: 100, height: 100 },
    places: [
      { id: 1, name: 'Astadt', x: 0, y: 0, type: 'c', searchable: true, status: 'auto', confidence: 0.7 },
      { id: 2, name: 'Bdorf', x: 10, y: 0, type: 's', searchable: true },
      { id: 3, name: 'Chafen', x: 20, y: 0, type: 't', searchable: true },
      { id: 4, name: 'Dweiler', x: 50, y: 50, type: 'v', searchable: true },
    ],
    junctions: [{ id: 100000, x: 10, y: 10 }],
    connections: {
      '1': [{ to: 2, polyline: 1, length: 10, way: 'l' }],
      '2': [
        { to: 1, polyline: 1, length: 10, way: 'l' },
        { to: 3, polyline: 2, length: 10, way: 'l' },
        { to: 100000, polyline: 3, length: 10, way: 'f' },
      ],
      '3': [{ to: 2, polyline: 2, length: 10, way: 'l' }],
      '100000': [{ to: 2, polyline: 3, length: 10, way: 'fr' }],
    },
    polylines: { '1': [0, 0, 10, 0], '2': [10, 0, 20, 0], '3': [10, 0, 10, 10] },
    eras: [],
    areaLayers: [],
  };
}

function log(...ops: EditorOp[]): LoggedOp[] {
  return ops.map((op, i) => ({ seq: i + 1, author: 'Test', at: '2026-11-10T00:00:00Z', op }));
}

describe('editor ops', () => {
  it('never modifies the base', () => {
    const data = base();
    const copy = structuredClone(data);
    replay(data, log({ type: 'node.move', id: 2, x: 12, y: 3, dragWays: true }, { type: 'node.remove', id: 3, mode: 'withWays' }));
    expect(data).toEqual(copy);
  });

  it('skips a change it cannot read instead of stopping the replay', () => {
    const data = base();
    const unknown = { type: 'place.paint', id: 1 } as unknown as EditorOp;
    const broken = { type: 'way.add', from: { node: 1 }, to: { node: 2 }, way: 'l' } as unknown as EditorOp; // points missing
    const { dataset, entries } = replay(data, log(unknown, broken, { type: 'place.rename', id: 1, name: 'Neu' }));
    expect(entries.map((e) => e.conflict)).toEqual(['Dieser Editor kennt sie nicht', 'Eintrag nicht lesbar', null]);
    expect(dataset.places.find((p) => p.id === 1)?.name).toBe('Neu');
  });

  it('adds a place with a fresh, hand-checked id', () => {
    const { dataset, addedIds } = replay(base(), log({ type: 'place.add', name: ' Eburg ', placeType: 'l', x: 30.04, y: 40 }));
    expect(addedIds.get(1)).toBe(5);
    expect(dataset.places.at(-1)).toEqual({ id: 5, name: 'Eburg', x: 30, y: 40, type: 'l', searchable: true, source: 'kartenpaket-kramer', status: 'verified', confidence: 1 });
  });

  it('never hands out an id twice, even after an undo', () => {
    const { addedIds } = replay(
      base(),
      log({ type: 'place.add', name: 'X', placeType: 'v', x: 1, y: 1 }, { type: 'revert', seq: 1 }, { type: 'place.add', name: 'Y', placeType: 'v', x: 2, y: 2 })
    );
    expect(addedIds.get(1)).toBe(5);
    expect(addedIds.get(3)).toBe(6);
  });

  it('renames and retypes, marking the place as checked', () => {
    const { dataset } = replay(base(), log({ type: 'place.rename', id: 1, name: 'Astadt am See' }, { type: 'place.setType', id: 1, placeType: 'm' }));
    expect(dataset.places[0]).toEqual(jasmine.objectContaining({ name: 'Astadt am See', type: 'm', status: 'verified', confidence: 1 }));
  });

  it('moves a place and drags the ends of its ways along, scaling their length', () => {
    const { dataset } = replay(base(), log({ type: 'node.move', id: 2, x: 10, y: 5, dragWays: true }));
    expect(dataset.places[1]).toEqual(jasmine.objectContaining({ x: 10, y: 5, status: 'verified' }));
    expect(dataset.polylines['1']).toEqual([0, 0, 10, 5]);
    expect(dataset.polylines['2']).toEqual([10, 5, 20, 0]);
    expect(dataset.polylines['3']).toEqual([10, 5, 10, 10]);
    expect(dataset.connections['1'][0].length).toBe(11.2); // 10 · √125 / 10
    expect(dataset.connections['100000'][0].length).toBe(5);
  });

  it('leaves the ways where they are without dragging — the check then reports them', () => {
    const data = base();
    const { dataset } = replay(data, log({ type: 'node.move', id: 2, x: 10, y: 5, dragWays: false }));
    expect(dataset.polylines['1']).toEqual([0, 0, 10, 0]);
    const detached = checkNetwork(data, dataset).filter((f) => f.kind === 'detached');
    expect(detached.length).toBe(3);

    const repaired = replay(data, log({ type: 'node.move', id: 2, x: 10, y: 5, dragWays: false }, detached[0].fix!.op)).dataset;
    expect(checkNetwork(data, repaired).filter((f) => f.kind === 'detached').length).toBe(2);
  });

  it('removes a place but keeps its ways over a junction with the same id', () => {
    const { dataset } = replay(base(), log({ type: 'node.remove', id: 2, mode: 'keepAsJunction' }));
    expect(dataset.places.map((p) => p.id)).toEqual([1, 3, 4]);
    expect(dataset.junctions.at(-1)).toEqual(jasmine.objectContaining({ id: 2, x: 10, y: 0 }));
    expect(dataset.connections['2'].length).toBe(3);
  });

  it('removes a place with all of its ways', () => {
    const { dataset } = replay(base(), log({ type: 'node.remove', id: 2, mode: 'withWays' }));
    expect(Object.keys(dataset.connections)).toEqual([]);
    expect(Object.keys(dataset.polylines)).toEqual([]);
  });

  it('removes a place without ways completely, even when asked to keep a junction', () => {
    const { dataset } = replay(base(), log({ type: 'node.remove', id: 4, mode: 'keepAsJunction' }));
    expect(dataset.places.map((p) => p.id)).toEqual([1, 2, 3]);
    expect(dataset.junctions.length).toBe(1);
  });

  it('replays without reverted changes and reports changes that lost their target', () => {
    const result = replay(
      base(),
      log({ type: 'place.rename', id: 3, name: 'Neuhafen' }, { type: 'node.remove', id: 3, mode: 'withWays' }, { type: 'place.rename', id: 3, name: 'Zu spät' }, { type: 'revert', seq: 1 })
    );
    expect(result.dataset.places.map((p) => p.id)).toEqual([1, 2, 4]);
    expect(result.entries.map((e) => [e.seq, e.reverted, e.conflict])).toEqual([
      [1, true, null],
      [2, false, null],
      [3, false, '#3 gibt es nicht (mehr)'],
      [4, false, null],
    ]);
    expect(result.entries[1].text).toBe('„Chafen“ entfernt samt 1 Weg');
  });
});

describe('editor way ops', () => {
  it('stretches a way like a rubber band when its place moves', () => {
    const data = base();
    data.polylines['1'] = [0, 0, 5, 0, 10, 0];
    const { dataset } = replay(data, log({ type: 'node.move', id: 2, x: 10, y: 4, dragWays: true }));
    // The middle point moves half as far as the end; the far end stays.
    expect(dataset.polylines['1']).toEqual([0, 0, 5, 2, 10, 4]);
  });

  it('draws a new way between two places', () => {
    const { dataset, addedWays } = replay(base(), log({ type: 'way.add', from: { node: 3 }, to: { node: 4 }, way: 's', points: [35, 25] }));
    const id = addedWays.get(1)!;
    expect(id).toBe(4);
    expect(dataset.polylines[id]).toEqual([20, 0, 35, 25, 50, 50]);
    expect(dataset.connections['3'].at(-1)).toEqual(jasmine.objectContaining({ to: 4, polyline: id, way: 's', status: 'verified' }));
    expect(dataset.connections['4']).toEqual([jasmine.objectContaining({ to: 3, polyline: id, way: 's' })]);
  });

  it('draws a river downstream from its first to its last point', () => {
    const { dataset, addedWays } = replay(base(), log({ type: 'way.add', from: { node: 4 }, to: { node: 3 }, way: 'f', points: [] }));
    const id = addedWays.get(1)!;
    expect(dataset.connections['4'][0].way).toBe('f');
    expect(dataset.connections['3'].find((e) => e.polyline === id)!.way).toBe('fr');
  });

  it('connects a new way onto an existing one by splitting it with a junction', () => {
    const { dataset, addedWays } = replay(base(), log({ type: 'way.add', from: { node: 4 }, to: { way: 2, x: 15, y: 3 }, way: 'l', points: [] }));
    const junction = dataset.junctions.at(-1)!;
    expect(junction).toEqual(jasmine.objectContaining({ x: 15, y: 0 }));
    // B–C is now B–J (old polyline) and J–C (a new one), lengths split in proportion.
    expect(dataset.polylines['2']).toEqual([10, 0, 15, 0]);
    const second = dataset.connections[junction.id].find((e) => e.to === 3)!;
    expect(dataset.polylines[second.polyline]).toEqual([15, 0, 20, 0]);
    expect(dataset.connections['2'].find((e) => e.polyline === 2)).toEqual(jasmine.objectContaining({ to: junction.id, length: 5 }));
    expect(dataset.connections['3'][0]).toEqual(jasmine.objectContaining({ to: junction.id, polyline: second.polyline, length: 5 }));
    expect(dataset.connections[junction.id].map((e) => e.to).sort()).toEqual([2, 3, 4]);
    expect(dataset.connections['4'][0]).toEqual(jasmine.objectContaining({ to: junction.id, polyline: addedWays.get(1) }));
  });

  it('keeps the flow direction when splitting a river', () => {
    const { dataset } = replay(base(), log({ type: 'way.add', from: { node: 4 }, to: { way: 3, x: 12, y: 5 }, way: 's', points: [] }));
    const j = dataset.junctions.at(-1)!.id;
    expect(dataset.connections['2'].find((e) => e.to === j)!.way).toBe('f');
    expect(dataset.connections[j].find((e) => e.to === 2)!.way).toBe('fr');
    expect(dataset.connections[j].find((e) => e.to === 100000)!.way).toBe('f');
    expect(dataset.connections['100000'][0]).toEqual(jasmine.objectContaining({ to: j, way: 'fr' }));
  });

  it('ends a way on open ground at a new junction', () => {
    const { dataset } = replay(base(), log({ type: 'way.add', from: { node: 1 }, to: { x: 0, y: 30 }, way: 's', points: [] }));
    expect(dataset.junctions.at(-1)).toEqual(jasmine.objectContaining({ x: 0, y: 30 }));
  });

  it('redraws a way between its nodes, whichever end the points start from', () => {
    const { dataset } = replay(base(), log({ type: 'way.reshape', polyline: 1, from: 2, points: [5, 3] }));
    expect(dataset.polylines['1']).toEqual([10, 0, 5, 3, 0, 0]);
    expect(dataset.connections['1'][0].status).toBe('verified');
  });

  it('changes a way type, turns a way into a river and reverses a river', () => {
    let { dataset } = replay(base(), log({ type: 'way.setType', polyline: 1, way: 'r' }));
    expect(dataset.connections['1'][0].way).toBe('r');
    expect(dataset.connections['2'][0].way).toBe('r');

    ({ dataset } = replay(base(), log({ type: 'way.setType', polyline: 1, way: 'f' })));
    expect(dataset.connections['1'][0].way).toBe('f'); // drawn from A (0,0) to B
    expect(dataset.connections['2'][0].way).toBe('fr');

    ({ dataset } = replay(base(), log({ type: 'way.reverse', polyline: 3 })));
    expect(dataset.connections['2'].find((e) => e.polyline === 3)!.way).toBe('fr');
    expect(replay(base(), log({ type: 'way.reverse', polyline: 1 })).entries[0].conflict).toBe('Nur ein Fluss hat eine Fließrichtung');
  });

  it('names what a drawn way docked to in its log line', () => {
    const { entries } = replay(
      base(),
      log({ type: 'way.add', from: { node: 4 }, to: { way: 2, x: 15, y: 3 }, way: 's', points: [] }, { type: 'way.add', from: { node: 4 }, to: { x: 60, y: 60 }, way: 's', points: [] })
    );
    expect(entries[0].text).toBe('Weg / Pfad gezeichnet: „Dweiler“ – Kreuzung an Landstraße „Bdorf“ – „Chafen“');
    expect(entries[1].text).toBe('Weg / Pfad gezeichnet: „Dweiler“ – freies Ende (Kreuzung #100004)');
  });

  it('removes a single way', () => {
    const { dataset } = replay(base(), log({ type: 'way.remove', polyline: 2 }));
    expect(dataset.polylines['2']).toBeUndefined();
    expect(dataset.connections['3']).toBeUndefined();
    expect(dataset.connections['2'].map((e) => e.polyline)).toEqual([1, 3]);
  });
});

describe('node.connect', () => {
  // A path from D that ended on open ground 3 px beside B–C: junction 100002 at (15, 3).
  const missed: EditorOp = { type: 'way.add', from: { node: 4 }, to: { x: 15, y: 3 }, way: 's', points: [] };

  it('docks a junction onto a way, splitting it there', () => {
    const { dataset, entries } = replay(base(), log(missed, { type: 'node.connect', id: 100002, to: { way: 2, x: 15, y: 3 } }));
    expect(entries[1]).toEqual(jasmine.objectContaining({ text: 'Kreuzung #100002 angeschlossen an Landstraße „Bdorf“ – „Chafen“', conflict: null }));
    expect(dataset.junctions.find((j) => j.id === 100002)).toEqual(jasmine.objectContaining({ x: 15, y: 0 }));
    expect(dataset.connections['100002'].map((e) => e.to).sort()).toEqual([2, 3, 4]);
    expect(dataset.polylines['2']).toEqual([10, 0, 15, 0]);
    // The second half gets the id node.connect reserved (the way.add took 4–6).
    expect(dataset.polylines['7']).toEqual([15, 0, 20, 0]);
    expect(dataset.connections['3'][0]).toEqual(jasmine.objectContaining({ to: 100002, polyline: 7, length: 5 }));
    // The path itself is stretched onto the new spot.
    expect(dataset.polylines['4'].slice(-2)).toEqual([15, 0]);
  });

  it('merges a junction into a node', () => {
    const { dataset } = replay(base(), log(missed, { type: 'node.connect', id: 100002, to: { node: 3 } }));
    expect(dataset.junctions.some((j) => j.id === 100002)).toBeFalse();
    expect(dataset.connections['100002']).toBeUndefined();
    expect(dataset.connections['3'].map((e) => e.to)).toEqual([2, 4]);
    expect(dataset.connections['4'][0].to).toBe(3);
    expect(dataset.polylines['4'].slice(-2)).toEqual([20, 0]);
  });

  it('docks to the end node of a way when the spot lies at its end', () => {
    const { dataset } = replay(base(), log(missed, { type: 'node.connect', id: 100002, to: { way: 2, x: 19, y: 3 } }));
    expect(dataset.connections['4'][0].to).toBe(3);
  });

  it('refuses places, the junction’s own way and nodes it already leads to', () => {
    const conflictOf = (op: EditorOp) => replay(base(), log(op)).entries[0].conflict;
    expect(conflictOf({ type: 'node.connect', id: 2, to: { node: 3 } })).toBe('Nur eine Kreuzung lässt sich anschließen');
    expect(conflictOf({ type: 'node.connect', id: 100000, to: { way: 3, x: 10, y: 5 } })).toBe('Die Kreuzung liegt schon an diesem Weg');
    expect(conflictOf({ type: 'node.connect', id: 100000, to: { node: 2 } })).toBe('Kreuzung #100000 ist schon direkt mit „Bdorf“ verbunden');
  });

  it('is taken back by a revert and still never hands its id out again', () => {
    const { dataset, addedWays } = replay(
      base(),
      log(missed, { type: 'node.connect', id: 100002, to: { way: 2, x: 15, y: 3 } }, { type: 'revert', seq: 2 }, { type: 'way.add', from: { node: 1 }, to: { node: 4 }, way: 's', points: [] })
    );
    expect(dataset.polylines['2']).toEqual([10, 0, 20, 0]);
    expect(addedWays.get(4)).toBe(8);
  });
});

describe('checkNetwork', () => {
  it('reports a drawn way that ended just beside another way, and its fix connects it', () => {
    const data = base();
    const drawn: EditorOp = { type: 'way.add', from: { node: 4 }, to: { x: 15, y: 3 }, way: 's', points: [] };
    const miss = checkNetwork(data, replay(data, log(drawn)).dataset).find((f) => f.kind === 'near-miss')!;
    expect(miss.text).toBe('Kreuzung #100002: 3 px neben Bdorf – Chafen');
    expect(miss.fix!.op).toEqual({ type: 'node.connect', id: 100002, to: { way: 2, x: 15, y: 3 } });

    const fixed = replay(data, log(drawn, miss.fix!.op)).dataset;
    expect(checkNetwork(data, fixed).filter((f) => f.kind === 'near-miss' || f.kind === 'dead-end').map((f) => f.text)).toEqual(['Kreuzung #100000']);
  });

  it('suggests the node when a dead end stops right before one', () => {
    const data = base();
    const { dataset } = replay(data, log({ type: 'way.add', from: { node: 4 }, to: { x: 21, y: 2 }, way: 's', points: [] }));
    const miss = checkNetwork(data, dataset).find((f) => f.kind === 'near-miss')!;
    expect(miss.fix!.op).toEqual({ type: 'node.connect', id: 100002, to: { node: 3 } });
  });

  it('does not dock a road end to a river', () => {
    const data = base();
    // Ends 5 px beside the river B → J, but 7 px from the road B–C.
    const { dataset } = replay(data, log({ type: 'way.add', from: { node: 4 }, to: { x: 15, y: 7 }, way: 's', points: [] }));
    expect(checkNetwork(data, dataset).find((f) => f.kind === 'near-miss')!.fix!.op).toEqual({ type: 'node.connect', id: 100002, to: { way: 2, x: 15, y: 7 } });
  });

  it('reports only hints on the base itself', () => {
    const findings = checkNetwork(base(), base());
    expect(findings.map((f) => [f.kind, f.text])).toEqual(
      jasmine.arrayWithExactContents([
        ['dead-end', 'Kreuzung #100000'],
        ['isolated', 'Dweiler'],
      ])
    );
  });

  it('reports places cut off by an edit, over land and altogether', () => {
    const data = base();
    const { dataset } = replay(data, log({ type: 'node.remove', id: 2, mode: 'withWays' }));
    const cut = checkNetwork(data, dataset).filter((f) => f.kind.startsWith('cut'));
    // A, B, C were one component; without B, A and C are on their own — one of them is reported.
    expect(cut.map((f) => f.kind)).toEqual(['cut-land', 'cut-all']);
  });

  it('reports a junction left without ways and offers to remove it', () => {
    const data = base();
    const { dataset } = replay(data, log({ type: 'node.remove', id: 2, mode: 'withWays' }));
    const orphan = checkNetwork(data, dataset).find((f) => f.kind === 'orphan-junction')!;
    expect(orphan.target).toEqual({ kind: 'node', id: 100000 });
    expect(orphan.fix!.op).toEqual({ type: 'node.remove', id: 100000, mode: 'withWays' });
  });

  it('reports two ways of one kind running side by side, but not a road along a river', () => {
    // Two 200 px ways 4 px apart, between different places.
    const data: AtlasDataset = {
      ...base(),
      places: [
        { id: 1, name: 'West', x: 0, y: 0, type: 'c', searchable: true },
        { id: 2, name: 'Ost', x: 200, y: 0, type: 'c', searchable: true },
        { id: 3, name: 'Westdorf', x: 0, y: 30, type: 's', searchable: true },
        { id: 4, name: 'Ostdorf', x: 200, y: 30, type: 's', searchable: true },
      ],
      junctions: [],
      connections: {},
      polylines: {},
    };
    const parallel = (way: 's' | 'f') =>
      replay(data, log({ type: 'way.add', from: { node: 1 }, to: { node: 2 }, way: 's', points: [] }, { type: 'way.add', from: { node: 3 }, to: { node: 4 }, way, points: [20, 4, 180, 4] })).dataset;
    expect(checkNetwork(data, parallel('s')).filter((f) => f.kind === 'overlap').map((f) => f.text)).toEqual([jasmine.stringContaining('West – Ost neben Westdorf – Ostdorf')]);
    expect(checkNetwork(data, parallel('f')).filter((f) => f.kind === 'overlap')).toEqual([]);
  });

  it('reports a place added on top of another one', () => {
    const data = base();
    const { dataset } = replay(data, log({ type: 'place.add', name: 'Astadt', placeType: 'c', x: 1, y: 1 }));
    expect(checkNetwork(data, dataset).filter((f) => f.kind === 'duplicate-place').map((f) => f.text)).toEqual(['Astadt / Astadt (1 px)']);
  });
});
