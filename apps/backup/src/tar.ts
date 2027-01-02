/**
 * Empacotador USTAR mínimo, sem dependência (a única de produção do workspace é `pg`). Cobre só o
 * que o `.vbk` precisa: arquivos regulares e diretórios, nomes dentro do limite POSIX (100+155
 * bytes via `prefix`), sem links nem dono/grupo reais (sempre "vuumbora"/0). Formato padrão: um
 * `.vbk` aberto por `tar -xf` comum (depois de decifrado) extrai igual.
 *
 * Streaming nos dois sentidos: escreve cabeçalho + conteúdo + preenchimento por entrada sem juntar
 * o arquivo inteiro em memória (o `banco.dump` pode ter gigabytes); lê sequencialmente, entregando
 * cada entrada como um fluxo que quem chama consome (ou descarta) antes de pedir a próxima.
 */
import { Readable } from 'node:stream';

const BLOCK = 512;
const MAGIC = 'ustar\0';
const VERSION = '00';

export type TarEntryInput =
  | { type: 'file'; name: string; size: number; mtime?: Date; body: AsyncIterable<Buffer> | Readable }
  | { type: 'directory'; name: string; mtime?: Date };

export type TarEntryHeader = { type: 'file' | 'directory'; name: string; size: number; mtime: Date };

function ascii(text: string, length: number): Buffer {
  const buf = Buffer.alloc(length);
  buf.write(text, 'latin1');
  return buf;
}

function octal(value: number, length: number): Buffer {
  const buf = Buffer.alloc(length, 0);
  const digits = Math.max(0, length - 1);
  const str = Math.floor(value).toString(8).padStart(digits, '0').slice(-digits);
  buf.write(str, 0, 'ascii');
  buf[length - 1] = 0;
  return buf;
}

function splitName(name: string): { prefix: string; name: string } {
  if (Buffer.byteLength(name, 'utf8') <= 100) return { prefix: '', name };
  const parts = name.split('/');
  for (let i = parts.length - 1; i > 0; i--) {
    const prefix = parts.slice(0, i).join('/');
    const rest = parts.slice(i).join('/');
    if (Buffer.byteLength(prefix, 'utf8') <= 155 && Buffer.byteLength(rest, 'utf8') <= 100) {
      return { prefix, name: rest };
    }
  }
  throw new Error(`tar: nome "${name}" passa do limite do USTAR (100+155 bytes) e não dá para dividir.`);
}

function buildHeader(opts: { name: string; size: number; mtime: Date; typeflag: '0' | '5' }): Buffer {
  const { prefix, name } = splitName(opts.name);
  const header = Buffer.alloc(BLOCK, 0);
  ascii(name, 100).copy(header, 0);
  octal(0o644, 8).copy(header, 100); // mode
  octal(0, 8).copy(header, 108); // uid
  octal(0, 8).copy(header, 116); // gid
  octal(opts.size, 12).copy(header, 124); // size
  octal(Math.floor(opts.mtime.getTime() / 1000), 12).copy(header, 136); // mtime
  header.write('        ', 148, 'ascii'); // chksum provisório (8 espaços)
  header[156] = opts.typeflag.charCodeAt(0); // typeflag
  ascii(MAGIC, 6).copy(header, 257);
  ascii(VERSION, 2).copy(header, 263);
  ascii('vuumbora', 32).copy(header, 265); // uname
  ascii('vuumbora', 32).copy(header, 297); // gname
  ascii(prefix, 155).copy(header, 345);

  let sum = 0;
  for (const byte of header) sum += byte;
  octal(sum, 8).copy(header, 148);
  header[155] = 0x20; // o chksum tradicionalmente termina em espaço, não NUL
  return header;
}

function padding(size: number): Buffer {
  const rem = size % BLOCK;
  return rem === 0 ? Buffer.alloc(0) : Buffer.alloc(BLOCK - rem, 0);
}

/** Gera o fluxo `.tar` (sem cifra) a partir das entradas, na ordem dada. Termina com dois blocos zerados. */
export async function* tarStream(entries: AsyncIterable<TarEntryInput> | TarEntryInput[]): AsyncGenerator<Buffer> {
  for await (const entry of entries) {
    if (entry.type === 'directory') {
      yield buildHeader({ name: entry.name.endsWith('/') ? entry.name : `${entry.name}/`, size: 0, mtime: entry.mtime ?? new Date(), typeflag: '5' });
      continue;
    }
    yield buildHeader({ name: entry.name, size: entry.size, mtime: entry.mtime ?? new Date(), typeflag: '0' });
    let written = 0;
    for await (const chunk of entry.body) {
      written += chunk.length;
      yield chunk;
    }
    if (written !== entry.size) {
      throw new Error(`tar: "${entry.name}" declarou ${entry.size} bytes mas o conteúdo teve ${written}.`);
    }
    yield padding(entry.size);
  }
  yield Buffer.alloc(BLOCK * 2, 0);
}

/** `tarStream` como `Readable` do Node, pronto para `pipeline(..., createEncryptStream(key), ...)`. */
export function createTarReadable(entries: AsyncIterable<TarEntryInput> | TarEntryInput[]): Readable {
  return Readable.from(tarStream(entries));
}

// -----------------------------------------------------------------------------------------------
// Leitura
// -----------------------------------------------------------------------------------------------

/** Leitor sequencial de bytes sobre um `AsyncIterable<Buffer>`, com `readExact`/`skip` por tamanho exato. */
class ByteReader {
  private buffer = Buffer.alloc(0);
  private readonly it: AsyncIterator<Buffer>;
  private done = false;

  constructor(source: AsyncIterable<Buffer>) {
    this.it = source[Symbol.asyncIterator]();
  }

  private async fill(min: number): Promise<void> {
    while (this.buffer.length < min && !this.done) {
      const { value, done } = await this.it.next();
      if (done) {
        this.done = true;
        break;
      }
      this.buffer = this.buffer.length === 0 ? Buffer.from(value) : Buffer.concat([this.buffer, value]);
    }
  }

  /** `null` se a fonte acabou exatamente aqui (sem nenhum byte pendente). */
  async readExact(n: number): Promise<Buffer | null> {
    await this.fill(n);
    if (this.buffer.length === 0 && this.done) return null;
    if (this.buffer.length < n) throw new Error('tar: arquivo cortado (faltam bytes de um bloco).');
    const out = this.buffer.subarray(0, n);
    this.buffer = this.buffer.subarray(n);
    return Buffer.from(out);
  }

  /** Devolve até `n` bytes desta vez (pode ser menos, nunca mais), consumindo o buffer primeiro. */
  async readUpTo(n: number): Promise<Buffer> {
    if (this.buffer.length === 0) await this.fill(1);
    const take = Math.min(n, this.buffer.length);
    const out = this.buffer.subarray(0, take);
    this.buffer = this.buffer.subarray(take);
    return Buffer.from(out);
  }
}

function readOctal(field: Buffer): number {
  const text = field.toString('ascii').replace(/\0.*$/, '').trim();
  return text === '' ? 0 : parseInt(text, 8);
}

function readAscii(field: Buffer): string {
  const idx = field.indexOf(0);
  return (idx === -1 ? field : field.subarray(0, idx)).toString('utf8');
}

export type TarReadEntry = TarEntryHeader & {
  /** Consome o corpo da entrada por inteiro (inclui o preenchimento até o bloco de 512). Chame sempre, mesmo para descartar. */
  body(): AsyncGenerator<Buffer>;
};

/** Itera as entradas de um `.tar` (sem cifra), na ordem em que aparecem. */
export async function* readTar(source: AsyncIterable<Buffer>): AsyncGenerator<TarReadEntry> {
  const reader = new ByteReader(source);
  for (;;) {
    const headerBuf = await reader.readExact(BLOCK);
    if (!headerBuf) return;
    if (headerBuf.every((b) => b === 0)) {
      // bloco zerado: pode ser o par de encerramento, ou (tolerância) um único bloco de folga.
      return;
    }
    const prefix = readAscii(headerBuf.subarray(345, 500));
    const name = readAscii(headerBuf.subarray(0, 100));
    const size = readOctal(headerBuf.subarray(124, 136));
    const mtimeEpoch = readOctal(headerBuf.subarray(136, 148));
    const typeflagChar = String.fromCharCode(headerBuf[156] ?? 0);
    const fullName = prefix ? `${prefix}/${name}` : name;
    const type: 'file' | 'directory' = typeflagChar === '5' ? 'directory' : 'file';

    let consumed = false;
    async function* body(): AsyncGenerator<Buffer> {
      consumed = true;
      let remaining = size;
      while (remaining > 0) {
        const chunk = await reader.readUpTo(remaining);
        if (chunk.length === 0) throw new Error('tar: arquivo cortado no meio do conteúdo de uma entrada.');
        remaining -= chunk.length;
        yield chunk;
      }
      const padLen = size % BLOCK === 0 ? 0 : BLOCK - (size % BLOCK);
      if (padLen > 0) {
        const pad = await reader.readExact(padLen);
        if (!pad) throw new Error('tar: arquivo cortado (faltou o preenchimento de uma entrada).');
      }
    }

    yield { type, name: fullName, size, mtime: new Date(mtimeEpoch * 1000), body };
    if (!consumed) {
      // Quem chamou não leu o corpo: drena aqui para não embaralhar a entrada seguinte.
      for await (const _ of body()) {
        /* descarta */
      }
    }
  }
}

/** Açúcar: lê um fluxo Node (`Readable`) inteiro como `.tar`. */
export function readTarFromNodeStream(stream: Readable): AsyncGenerator<TarReadEntry> {
  return readTar(nodeStreamToAsyncIterable(stream));
}

async function* nodeStreamToAsyncIterable(stream: Readable): AsyncGenerator<Buffer> {
  if (stream.readableEnded) return;
  for await (const chunk of stream as AsyncIterable<Buffer | string>) {
    yield Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
  }
}
