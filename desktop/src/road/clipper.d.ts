/** The few parts of clipper-lib (polygon joining and growing) the Road view uses; the package ships no types. */
declare module 'clipper-lib' {
  export type IntPoint = { X: number; Y: number };
  export type Path = IntPoint[];
  export type Paths = Path[];
  export class PolyNode { Childs(): PolyNode[]; Contour(): Path }
  export class PolyTree extends PolyNode {}
  export class Clipper {
    AddPaths(p: Paths, type: number, closed: boolean): boolean;
    Execute(op: number, out: Paths | PolyTree, subjectFill: number, clipFill: number): boolean;
    static CleanPolygons(p: Paths, d: number): Paths;
  }
  export class ClipperOffset {
    constructor(miterLimit?: number, arcTolerance?: number);
    AddPath(p: Path, join: number, end: number): void;
    AddPaths(p: Paths, join: number, end: number): void;
    Execute(out: Paths, delta: number): void;
  }
  export const ClipType: { ctIntersection: number; ctUnion: number; ctDifference: number };
  export const PolyType: { ptSubject: number; ptClip: number };
  export const PolyFillType: { pftEvenOdd: number; pftNonZero: number };
  export const JoinType: { jtRound: number };
  export const EndType: { etOpenRound: number; etOpenButt: number; etClosedPolygon: number };
  const lib: { Clipper: typeof Clipper; ClipperOffset: typeof ClipperOffset; PolyTree: typeof PolyTree; ClipType: typeof ClipType; PolyType: typeof PolyType; PolyFillType: typeof PolyFillType; JoinType: typeof JoinType; EndType: typeof EndType };
  export default lib;
}
