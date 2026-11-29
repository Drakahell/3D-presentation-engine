// Shader sources are imported as strings with #include already expanded
// (see tools/vite-plugin-glsl.ts).
declare module '*.glsl' {
  const source: string;
  export default source;
}
declare module '*.vert' {
  const source: string;
  export default source;
}
declare module '*.frag' {
  const source: string;
  export default source;
}
