// esbuild embeds the worker as text and the matching binary as base64.
declare module "stockfish/bin/stockfish-19-lite-single.js" {
  const source:string;
  export default source;
}
declare module "stockfish/bin/stockfish-19-lite-single.wasm" {
  const image:string;
  export default image;
}
// The offline browser bundle imports these licence files as plain text.
declare module "*chessops/LICENSE.txt" {
  const notice:string;
  export default notice;
}
declare module "*@badrap/result/LICENSE" {
  const notice:string;
  export default notice;
}
