import { AtlasDataset, AtlasEdge, AtlasPlace, PlaceType, WayType } from '../models/atlas.models';
import { buildGraph } from '../routing/graph';
import { buildWayIndex, courseNodes, sectionPoints, traceWay } from './way-course';

/**
 * Synthetic network (invented, never atlas data):
 *
 *   Reichsstraße 1 —— 2 —— 3, a Reichsstraße branching off at 2 at a right angle to 4,
 *   a Landstraße going on from 3 to 5.
 *   River 10 → 11 → 12 (flowing east), tributary 13 → 11 from the north.
 *   Sea route port 20 → junction 30 → port 21 → junction 31 → port 22.
 */
function network() {
  const place = (id: number, x: number, y: number, type: PlaceType = 'v', searchable = true): AtlasPlace => ({ id, name: `Ort ${id}`, x, y, type, searchable });
  const places = [
    place(1, 0, 0), place(2, 100, 0), place(3, 200, 0), place(4, 100, 100), place(5, 300, 0),
    place(10, 0, 500), place(11, 100, 500), place(12, 200, 500), place(13, 90, 400),
    place(20, 0, 900), place(21, 200, 900), place(22, 400, 900),
  ];
  const junctions = [{ id: 30, x: 100, y: 950 }, { id: 31, x: 300, y: 950 }];
  const connections: Record<string, AtlasEdge[]> = {};
  const polylines: Record<string, number[]> = {};
  const positions = new Map([...places, ...junctions].map((p) => [p.id, p]));
  const link = (polyline: number, a: number, b: number, way: WayType, back: WayType = way) => {
    const pa = positions.get(a)!;
    const pb = positions.get(b)!;
    polylines[polyline] = [pa.x, pa.y, pb.x, pb.y];
    const length = Math.hypot(pb.x - pa.x, pb.y - pa.y);
    (connections[a] ??= []).push({ to: b, polyline, length, way });
    (connections[b] ??= []).push({ to: a, polyline, length, way: back });
  };
  link(1, 1, 2, 'r');
  link(2, 2, 3, 'r');
  link(3, 2, 4, 'r');
  link(4, 3, 5, 'l');
  link(10, 10, 11, 'f', 'fr');
  link(11, 12, 11, 'fr', 'f'); // stored from the downstream end
  link(12, 13, 11, 'f', 'fr');
  link(20, 20, 30, 'm');
  link(21, 30, 21, 'm');
  link(22, 21, 31, 'm');
  link(23, 31, 22, 'm');

  const dataset: AtlasDataset = { formatVersion: 1, sourceVersion: 'test', map: { width: 500, height: 1000 }, places, junctions, connections, polylines, eras: [], areaLayers: [] };
  const graph = buildGraph(dataset);
  return { graph, index: buildWayIndex(graph), places: new Map(places.map((p) => [p.id, p])) };
}

describe('traceWay', () => {
  it('follows the straightest way of the same type and stops at a change of type', () => {
    const { graph, index, places } = network();
    const course = traceWay(index, graph, places, 2)!;

    expect(course.way).toBe('r');
    expect(courseNodes(course)).toEqual([1, 2, 3]); // not the right-angle branch to 4, not the Landstraße
    expect(course.sections[course.selected].polyline).toBe(2);
    expect(course.length).toBe(200);
    expect(sectionPoints(graph, course.sections)).toEqual([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 200, y: 0 }]);
  });

  it('a branch on its own is a course of its own', () => {
    const { graph, index, places } = network();
    expect(courseNodes(traceWay(index, graph, places, 3)!)).toEqual([2, 4]);
  });

  it('reads a river in flow direction and keeps to the flow at a confluence', () => {
    const { graph, index, places } = network();
    const course = traceWay(index, graph, places, 11)!;

    expect(course.way).toBe('f');
    // Upstream from 11 the straight continuation is the main river from 10, not the tributary from 13.
    expect(courseNodes(course)).toEqual([10, 11, 12]);
    expect(course.sections[course.selected]).toEqual(jasmine.objectContaining({ polyline: 11, from: 11, to: 12 }));
  });

  it('ends a sea route at the next port, passing open-sea junctions', () => {
    const { graph, index, places } = network();
    // Apart from rivers, a course has no reading direction.
    const either = (polyline: number) => {
      const nodes = courseNodes(traceWay(index, graph, places, polyline)!);
      return [nodes, [...nodes].reverse()];
    };
    expect(either(20)).toContain([20, 30, 21]);
    expect(either(23)).toContain([21, 31, 22]);
  });

  it('returns null for an unknown polyline', () => {
    const { graph, index, places } = network();
    expect(traceWay(index, graph, places, 999)).toBeNull();
  });
});
