/**
 * JPEG sem metadados: tira EXIF (onde mora o GPS de quem fotografou), XMP, IPTC e comentários, sem recomprimir. `null` se não
 * for um JPEG inteiro o bastante para garantir isso: melhor mostrar as iniciais do que entregar o arquivo como veio.
 */
export function stripJpegMetadata(file: Buffer): Buffer | null {
  if (file.length < 4 || file.readUInt16BE(0) !== 0xffd8) return null;
  const kept: Buffer[] = [file.subarray(0, 2)];
  let at = 2;
  while (at + 4 <= file.length) {
    if (file[at] !== 0xff) return null;
    const marker = file[at + 1]!;
    if (marker === 0xff) { at += 1; continue; }
    const end = at + 2 + file.readUInt16BE(at + 2);
    if (end > file.length || end < at + 4) return null;
    // APP1 a APP15 e COM; fica o APP0 (JFIF), o APP2 (perfil de cor) e o APP14 (Adobe, sem ele a cor inverte).
    const metadata = marker === 0xfe || (marker >= 0xe1 && marker <= 0xef && marker !== 0xe2 && marker !== 0xee);
    if (!metadata) kept.push(file.subarray(at, end));
    if (marker === 0xda) {
      // Até o PRIMEIRO fim de imagem: o que vem depois (foto com movimento, outra imagem) não vai junto. Dentro dos dados
      // comprimidos, FF é sempre seguido de 00 ou de marca de reinício, então FFD9 ali só pode ser o fim.
      const eoi = file.indexOf(Buffer.from([0xff, 0xd9]), end);
      if (eoi === -1) return null;
      kept.push(file.subarray(end, eoi + 2));
      return Buffer.concat(kept);
    }
    at = end;
  }
  return null;
}
