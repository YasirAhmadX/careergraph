/** The parts of d3-force-3d that the site uses. The package ships no types. */
declare module "d3-force-3d" {
  export interface SimNode { x?: number; y?: number; z?: number; vx?: number; vy?: number; vz?: number }
  interface SimLink<N> { source: N; target: N }
  interface Force<N> { (alpha: number): void; initialize?(nodes: N[]): void }
  interface LinkForce extends Force<never> {
    id(of: (node: { id: string }) => string): LinkForce;
    distance(value: number): LinkForce;
    strength(of: (link: SimLink<{ id: string }>) => number): LinkForce;
  }
  interface ManyBody extends Force<never> { strength(value: number): ManyBody; distanceMax(value: number): ManyBody }
  interface Simulation<N> {
    force(name: string, force: Force<never> | ((alpha: number) => void)): Simulation<N>;
    stop(): Simulation<N>;
    tick(times: number): Simulation<N>;
  }
  export function forceSimulation<N extends SimNode>(nodes: N[], dimensions: number): Simulation<N>;
  export function forceLink(links: { source: string; target: string }[]): LinkForce;
  export function forceManyBody(): ManyBody;
  export function forceCollide(radius: number): Force<never>;
  export function forceCenter(): Force<never>;
}
