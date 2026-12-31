/** O Metro resolve `import x from './toque.wav'` para o id numérico do arquivo, como faz com imagem. */
declare module '*.wav' {
  const source: number;
  export default source;
}

declare module '*.mp3' {
  const source: number;
  export default source;
}
