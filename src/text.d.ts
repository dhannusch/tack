declare module "*.client.js" {
  const source: string;
  export default source;
}
declare module "*.png" {
  const bytes: ArrayBuffer | Uint8Array;
  export default bytes;
}
