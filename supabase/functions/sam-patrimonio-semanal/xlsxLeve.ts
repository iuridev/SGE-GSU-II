
// Leitor mínimo de .xlsx para a Edge Function (limite de ~2 s de CPU).
//
// A planilha do SAM tem uma aba de inventário por escola. O SheetJS processa o
// arquivo de textos compartilhados (sharedStrings.xml) inteiro e monta
// objetos para cada célula, o que estourava o limite. Aqui:
//  - o zip é lido à mão (diretório central) e só as abas pedidas são
//    descompactadas, com o DecompressionStream nativo (zlib, bem mais rápido
//    que descompactar em JavaScript);
//  - os textos compartilhados são decodificados sob demanda (só os usados);
//  - as linhas são lidas por expressão regular, devolvendo valores crus
//    (texto ou número), como o `sheet_to_json(..., { header: 1, raw: true })`.

const utf8 = new TextDecoder()
const strFromU8 = (b: Uint8Array) => utf8.decode(b)

// ─── Zip ──────────────────────────────────────────────────────────────────
interface EntradaZip { metodo: number; tamComp: number; offsetLocal: number }

export function diretorioZip(bytes: Uint8Array): Map<string, EntradaZip> {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let eocd = -1
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) throw new Error('Arquivo .xlsx inválido (zip sem diretório central).')
  const total = dv.getUint16(eocd + 10, true)
  let p = dv.getUint32(eocd + 16, true)
  const mapa = new Map<string, EntradaZip>()
  for (let k = 0; k < total && dv.getUint32(p, true) === 0x02014b50; k++) {
    const metodo = dv.getUint16(p + 10, true)
    const tamComp = dv.getUint32(p + 20, true)
    const nLen = dv.getUint16(p + 28, true), xLen = dv.getUint16(p + 30, true), cLen = dv.getUint16(p + 32, true)
    const offsetLocal = dv.getUint32(p + 42, true)
    const nome = strFromU8(bytes.subarray(p + 46, p + 46 + nLen))
    mapa.set(nome, { metodo, tamComp, offsetLocal })
    p += 46 + nLen + xLen + cLen
  }
  return mapa
}

export async function extrair(bytes: Uint8Array, dir: Map<string, EntradaZip>, nome: string): Promise<Uint8Array | null> {
  const e = dir.get(nome)
  if (!e) return null
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const ini = e.offsetLocal + 30 + dv.getUint16(e.offsetLocal + 26, true) + dv.getUint16(e.offsetLocal + 28, true)
  const comp = bytes.subarray(ini, ini + e.tamComp)
  if (e.metodo === 0) return comp
  if (e.metodo !== 8) throw new Error(`Compressão não suportada no .xlsx (${e.metodo}).`)
  const stream = new Blob([comp as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

export type Celula = string | number | boolean
export interface Aba { nome: string; arquivo: string }

const decodificar = (s: string) => s.indexOf('&') < 0 ? s : s
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')

// Texto de um <si> ou <is>: junta os <t> (inclusive de trechos formatados), sem a fonética (<rPh>).
function textoDe(xml: string): string {
  if (xml.indexOf('<rPh') >= 0) xml = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '')
  let out = ''
  const re = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g
  let m: RegExpExecArray | null
  while ((m = re.exec(xml))) out += m[1]
  return decodificar(out)
}

// Textos compartilhados com decodificação preguiçosa: só indexa onde começa
// cada <si>; o texto é extraído quando a célula pede.
class TextosCompartilhados {
  private inicios: number[] = []
  private cache = new Map<number, string>()
  constructor(private xml: string) {
    let p = 0
    for (;;) {
      p = xml.indexOf('<si', p)
      if (p < 0) break
      const c = xml.charCodeAt(p + 3) // '>' ' ' ou '/'
      if (c === 62 || c === 32 || c === 47) this.inicios.push(p)
      p += 3
    }
  }
  get(i: number): string {
    const c = this.cache.get(i)
    if (c !== undefined) return c
    const ini = this.inicios[i]
    if (ini === undefined) return ''
    const fimTag = this.xml.indexOf('>', ini)
    let t = ''
    if (this.xml[fimTag - 1] !== '/') {
      const fim = this.xml.indexOf('</si>', fimTag)
      t = textoDe(this.xml.slice(fimTag + 1, fim < 0 ? undefined : fim))
    }
    this.cache.set(i, t)
    return t
  }
}

export async function mapaDeAbas(bytes: Uint8Array): Promise<Aba[]> {
  const dir = diretorioZip(bytes)
  const wbXml = strFromU8((await extrair(bytes, dir, 'xl/workbook.xml')) ?? new Uint8Array())
  const relsXml = strFromU8((await extrair(bytes, dir, 'xl/_rels/workbook.xml.rels')) ?? new Uint8Array())
  const alvo = new Map<string, string>()
  for (const m of relsXml.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = m[0].match(/\bId="([^"]+)"/)?.[1]
    const t = m[0].match(/\bTarget="([^"]+)"/)?.[1]
    if (id && t) alvo.set(id, t.startsWith('/') ? t.slice(1) : `xl/${t.replace(/^\.\//, '')}`)
  }
  const abas: Aba[] = []
  for (const m of wbXml.matchAll(/<(?:\w+:)?sheet\b[^>]*>/g)) {
    const nome = m[0].match(/\bname="([^"]*)"/)?.[1]
    const rid = m[0].match(/\br:id="([^"]+)"/)?.[1] ?? m[0].match(/\b\w+:id="([^"]+)"/)?.[1]
    if (nome !== undefined && rid && alvo.has(rid)) abas.push({ nome: decodificar(nome), arquivo: alvo.get(rid)! })
  }
  return abas
}

// "AB12" → 27 (índice da coluna, base 0)
function colunaDe(ref: string): number {
  let n = 0
  for (let i = 0; i < ref.length; i++) {
    const c = ref.charCodeAt(i)
    if (c < 65 || c > 90) break
    n = n * 26 + (c - 64)
  }
  return n - 1
}

function lerLinhas(xml: string, sst: TextosCompartilhados | null): Celula[][] {
  const linhas: Celula[][] = []
  const reLinha = /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g
  const reCel = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g
  let ml: RegExpExecArray | null
  while ((ml = reLinha.exec(xml))) {
    const corpo = ml[2]
    if (!corpo) continue
    const linha: Celula[] = []
    let pos = 0
    reCel.lastIndex = 0
    let mc: RegExpExecArray | null
    while ((mc = reCel.exec(corpo))) {
      const attrs = mc[1]
      const dentro = mc[2] ?? ''
      const ref = attrs.match(/\br="([A-Z]+)\d*"/)?.[1]
      const col = ref ? colunaDe(ref) : pos
      pos = col + 1
      const tipo = attrs.match(/\bt="([^"]+)"/)?.[1] ?? 'n'
      let valor: Celula = ''
      if (tipo === 'inlineStr') valor = textoDe(dentro)
      else {
        const v = dentro.match(/<v>([\s\S]*?)<\/v>/)?.[1]
        if (v === undefined) continue
        if (tipo === 's') valor = sst ? sst.get(Number(v)) : ''
        else if (tipo === 'b') valor = v === '1'
        else if (tipo === 'n') { const n = Number(v); valor = isFinite(n) ? n : v }
        else valor = decodificar(v) // 'str', 'e'
      }
      while (linha.length < col) linha.push('')
      linha[col] = valor
    }
    if (linha.some(c => c !== '')) linhas.push(linha)
  }
  return linhas
}

// Lê as abas pedidas (por nome) e devolve as linhas não vazias de cada uma.
export async function lerAbas(bytes: Uint8Array, nomes: string[]): Promise<Map<string, Celula[][]>> {
  const dir = diretorioZip(bytes)
  const escolhidas = (await mapaDeAbas(bytes)).filter(a => nomes.includes(a.nome))
  const sstXml = await extrair(bytes, dir, 'xl/sharedStrings.xml')
  const sst = sstXml ? new TextosCompartilhados(strFromU8(sstXml)) : null
  const saida = new Map<string, Celula[][]>()
  for (const a of escolhidas) {
    const f = await extrair(bytes, dir, a.arquivo)
    saida.set(a.nome, f ? lerLinhas(strFromU8(f), sst) : [])
  }
  return saida
}
