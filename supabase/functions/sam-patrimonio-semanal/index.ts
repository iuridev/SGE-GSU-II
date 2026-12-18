import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
// @ts-ignore
import * as XLSX from 'npm:xlsx@0.18.5'
import { unzipSync, zipSync, strFromU8 } from 'https://esm.sh/fflate@0.8.2'
import { getCorsHeaders } from '../_shared/cors.ts'

// Acompanhamento semanal do SAM Patrimônio: as escolas respondem um Microsoft
// Forms (normalmente às quartas) dizendo a situação de cada etapa do processo
// (COMPLETO / INCOMPLETO / NÃO SE APLICA). As respostas ficam numa planilha
// .xlsx no OneDrive, compartilhada por link.
//
// O navegador não consegue baixar do SharePoint (CORS) e o link não deve ficar
// exposto no front, então a função baixa o arquivo com o link guardado no
// secret SAM_PATRIMONIO_SEMANAL_URL, lê TODAS as abas (a aba corrente e as
// abas de arquivo, ex. "12-11-2026"), remove duplicadas por Id e devolve JSON.
//
// Segurança: verify_jwt + checagem de perfil; só lê, nunca grava. A escola
// (school_manager) recebe apenas as respostas da própria escola — o filtro é
// feito aqui, para os dados das demais escolas nem chegarem ao navegador.

const PERFIS_PERMITIDOS = ['regional_admin', 'manage_admin', 'admin', 'supervisor', 'dirigente', 'school_manager']
const MAX_BYTES = 60 * 1024 * 1024
const MAX_ABAS_POR_LOTE = 20
const CACHE_TTL_MS = 2 * 60 * 1000

type Status = 'C' | 'I' | 'NA' | ''
interface Resposta {
  id: string
  escola: string
  concluidoEm: string // 'YYYY-MM-DDTHH:mm' (horário local do Forms)
  data: string        // 'YYYY-MM-DD' (campo DATA informado pela escola)
  valores: Status[]
}

// Alocação dos itens em divisões: cada escola tem uma aba nomeada com o código
// UA (ex.: "72030"), com o inventário do SAM e a coluna "Descrição da Divisão".
// A escola precisa alocar todo item em alguma divisão (as divisões variam por escola).
interface DivisaoEscola {
  ua: string           // código UA sem zeros à esquerda ('' se a aba não tiver número no nome)
  aba: string
  total: number
  alocados: number
  divisoes: { nome: string; qtd: number }[] // maior → menor
}

// Diagnóstico para a regional: abas lidas e abas com código UA no nome em que
// a coluna da divisão não foi encontrada (com as colunas que existem nela).
interface DiagnosticoDivisoes { abas: string[]; semColuna: { aba: string; colunas: string[] }[] }

// Cache por instância: o arquivo baixado e a leitura do formulário.
let cacheArquivo: { em: number; link: string; bytes: Uint8Array } | null = null
let cache: { em: number; payload: { etapas: string[]; respostas: Resposta[]; abas: string[]; atualizadoEm: string } } | null = null

// Abas com código UA no nome (uma por escola, com o inventário do SAM).
// Aceita "63898", "063898", "UA 63898", "ALAYDE - 63898"… (número de 5+ dígitos
// em qualquer posição, ou 3+ dígitos no início). Abas de data ("12-11-2026") não entram.
const uaDaAba = (nome: string): string => {
  const longo = nome.match(/(?<!\d)\d{5,}(?!\d)/)?.[0] ?? nome.match(/^\s*(\d{3,})(?![\d\/-])/)?.[1] ?? ''
  return longo.replace(/^0+(?=\d)/, '')
}
const ehAbaUa = (nome: string) => uaDaAba(nome) !== ''

// ─── Leitura seletiva do .xlsx ────────────────────────────────────────────
// A planilha tem uma aba de inventário por escola e ficou grande demais para
// o SheetJS abrir inteira dentro do limite de CPU/memória da Edge Function.
// Por isso o zip é aberto com o fflate, descompactando só as abas pedidas, e
// o SheetJS recebe um .xlsx reduzido.
function mapaDeAbas(bytes: Uint8Array): { nome: string; arquivo: string }[] {
  const f = unzipSync(bytes, { filter: e => e.name === 'xl/workbook.xml' || e.name === 'xl/_rels/workbook.xml.rels' })
  const wbXml = strFromU8(f['xl/workbook.xml'] ?? new Uint8Array())
  const relsXml = strFromU8(f['xl/_rels/workbook.xml.rels'] ?? new Uint8Array())
  const alvo = new Map<string, string>()
  for (const m of relsXml.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = m[0].match(/\bId="([^"]+)"/)?.[1]
    const t = m[0].match(/\bTarget="([^"]+)"/)?.[1]
    if (id && t) alvo.set(id, t.startsWith('/') ? t.slice(1) : `xl/${t.replace(/^\.\//, '')}`)
  }
  const xmlDecode = (s: string) => s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
  const abas: { nome: string; arquivo: string }[] = []
  for (const m of wbXml.matchAll(/<(?:\w+:)?sheet\b[^>]*>/g)) {
    const nome = m[0].match(/\bname="([^"]*)"/)?.[1]
    const rid = m[0].match(/\br:id="([^"]+)"/)?.[1] ?? m[0].match(/\b\w+:id="([^"]+)"/)?.[1]
    if (nome !== undefined && rid && alvo.has(rid)) abas.push({ nome: xmlDecode(nome), arquivo: alvo.get(rid)! })
  }
  return abas
}

function abrirAbas(bytes: Uint8Array, nomes: string[]): XLSX.WorkBook {
  const abas = mapaDeAbas(bytes)
  const querer = new Set(abas.filter(a => nomes.includes(a.nome)).map(a => a.arquivo))
  const sheetRels = new Set([...querer].map(a => a.replace(/([^/]+)$/, '_rels/$1.rels')))
  const files = unzipSync(bytes, {
    filter: e => {
      if (e.name.startsWith('xl/worksheets/_rels/')) return sheetRels.has(e.name)
      if (e.name.startsWith('xl/worksheets/')) return querer.has(e.name)
      // Imagens, desenhos e caches de tabela dinâmica não interessam.
      return !/^xl\/(media|drawings|pivotCache|pivotTables|printerSettings|externalLinks)\//.test(e.name)
    },
  })
  // Abas não descompactadas viram planilhas vazias.
  for (const a of abas) {
    if (!files[a.arquivo]) files[a.arquivo] = new TextEncoder().encode(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData/></worksheet>')
  }
  for (const r of Object.keys(files)) {
    if (r.startsWith('xl/worksheets/_rels/')) {
      // Relações de aba que apontam para desenhos removidos atrapalham a leitura.
      files[r] = new TextEncoder().encode(strFromU8(files[r]).replace(/<Relationship\b[^>]*(drawing|printerSettings|pivotTable)[^>]*\/>/gi, ''))
    }
  }
  const reduzido = zipSync(files, { level: 0 })
  return XLSX.read(reduzido, {
    type: 'array', sheets: nomes, dense: true,
    cellDates: false, cellFormula: false, cellHTML: false, cellStyles: false, cellText: false, cellNF: false,
  })
}

async function obterArquivo(link: string, forcar: boolean): Promise<Uint8Array> {
  if (!forcar && cacheArquivo && cacheArquivo.link === link && Date.now() - cacheArquivo.em < CACHE_TTL_MS) return cacheArquivo.bytes
  const bytes = await baixarXlsx(link)
  cacheArquivo = { em: Date.now(), link, bytes }
  return bytes
}

// Mesmo casamento de nome usado no front (src/lib/obrasSheet.ts): exato
// primeiro, depois "um contém o outro".
const normEscola = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/\be\.?\s*e\.?\s*/gi, '').replace(/escola\s+estadual\s*/gi, '')
  .replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim()

function idDaEscola(nome: string, escolas: { id: string; n: string }[]): string | null {
  const n = normEscola(nome)
  if (!n) return null
  return (escolas.find(e => e.n === n) ?? escolas.find(e => e.n.includes(n) || n.includes(e.n)))?.id ?? null
}

function urlDownload(link: string): string {
  // Link de compartilhamento "https://<tenant>-my.sharepoint.com/:x:/g/personal/<user>/<token>"
  // → ".../personal/<user>/_layouts/15/download.aspx?share=<token>" (download anônimo).
  const u = new URL(link.trim())
  const partes = u.pathname.split('/').filter(Boolean)
  const iPersonal = partes.indexOf('personal')
  if (u.pathname.includes('download.aspx')) return u.toString()
  if (iPersonal < 0 || partes.length < iPersonal + 3) throw new Error('Link da planilha em formato inesperado.')
  const usuario = partes[iPersonal + 1]
  const token = partes[partes.length - 1]
  return `${u.origin}/personal/${usuario}/_layouts/15/download.aspx?share=${encodeURIComponent(token)}`
}

const norm = (s: unknown) =>
  String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\s+/g, ' ').trim()

function status(v: unknown): Status {
  const n = norm(v)
  if (!n) return ''
  if (n.startsWith('INCOMPLET')) return 'I'
  if (n.startsWith('COMPLET')) return 'C'
  if (n.includes('NAO SE APLICA') || n === 'N/A' || n === 'NA') return 'NA'
  return 'I'
}

const pad = (n: number) => String(n).padStart(2, '0')

// Serial do Excel (ou texto dd/mm/aaaa) → 'YYYY-MM-DDTHH:mm'
function dataHora(v: unknown): string {
  if (typeof v === 'number' && isFinite(v) && v > 20000) {
    // Serial = dias desde 30/12/1899; a parte fracionária é a hora do dia.
    const d = new Date(Math.round((v - 25569) * 86400) * 1000)
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`
  }
  const s = String(v ?? '').trim()
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2}))?/)
  if (m) return `${m[3]}-${pad(+m[2])}-${pad(+m[1])}T${pad(+(m[4] ?? 0))}:${m[5] ?? '00'}`
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/)
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}T${iso[4] ?? '00'}:${iso[5] ?? '00'}`
  return ''
}

function rotuloEtapa(h: string): string {
  return String(h)
    .replace(/^Pergunta\./i, '')
    .replace(/DEPED[EÊ]NCIAS/gi, 'DEPENDÊNCIAS')
    .replace(/\s+/g, ' ')
    .trim()
}

function lerPlanilha(wb: XLSX.WorkBook) {
  let etapas: string[] = []
  const porChave = new Map<string, Resposta>()

  for (const nome of wb.SheetNames) {
    if (!wb.Sheets[nome]) continue
    const linhas: unknown[][] = XLSX.utils.sheet_to_json(wb.Sheets[nome], { header: 1, raw: true, defval: '' })
    if (!linhas.length) continue
    const cab = (linhas[0] as unknown[]).map(c => String(c ?? ''))
    const cabN = cab.map(norm)
    const iEscola = cabN.findIndex(c => c.includes('UNIDADE ESCOLAR') || c === 'ESCOLA')
    const iConcl = cabN.findIndex(c => c.startsWith('HORA DE CONCLUS'))
    const iInicio = cabN.findIndex(c => c.startsWith('HORA DE INICIO'))
    const iData = cabN.findIndex(c => c === 'DATA')
    const iId = cabN.findIndex(c => c === 'ID')
    const idxEtapas = cabN.map((c, i) => (c.startsWith('PERGUNTA.') ? i : -1)).filter(i => i >= 0)
    if (iEscola < 0 || !idxEtapas.length) continue // aba que não é de respostas

    const rotulos = idxEtapas.map(i => rotuloEtapa(cab[i]))
    if (!etapas.length) etapas = rotulos
    // Mapeia pelas etapas da primeira aba, caso alguma aba tenha colunas em outra ordem.
    const posicao = etapas.map(e => rotulos.findIndex(r => norm(r) === norm(e)))

    for (const linha of linhas.slice(1)) {
      const escola = String(linha[iEscola] ?? '').replace(/\s+/g, ' ').trim()
      if (!escola) continue
      const concluidoEm = dataHora(linha[iConcl >= 0 ? iConcl : iInicio])
      const data = dataHora(iData >= 0 ? linha[iData] : '').slice(0, 10) || concluidoEm.slice(0, 10)
      if (!concluidoEm && !data) continue
      const id = iId >= 0 ? String(linha[iId] ?? '').trim() : ''
      const chave = id ? `id:${id}` : `${norm(escola)}|${concluidoEm}`
      if (porChave.has(chave)) continue
      porChave.set(chave, {
        id: id || chave,
        escola,
        concluidoEm: concluidoEm || `${data}T00:00`,
        data,
        valores: posicao.map(p => (p >= 0 ? status(linha[idxEtapas[p]]) : '')),
      })
    }
  }

  const respostas = Array.from(porChave.values()).sort((a, b) => a.concluidoEm.localeCompare(b.concluidoEm))
  return { etapas, respostas }
}

// Valores que contam como "sem divisão".
const SEM_DIVISAO = new Set(['', '-', '--', '—', '0', 'N/A', 'NA', 'SEM DIVISAO', 'NAO INFORMADO', 'NAO INFORMADA'])

// Coluna da divisão: "Descrição da Divisão" (aceita variações como
// "Descrição Divisão" ou só "Divisão").
const ehColunaDivisao = (c: unknown) => {
  const n = norm(c)
  return n.includes('DIVISAO') && (n.includes('DESCRI') || n === 'DIVISAO')
}

function lerDivisoes(wb: XLSX.WorkBook, nomes: string[]): { divisoes: DivisaoEscola[]; semColuna: DiagnosticoDivisoes['semColuna'] } {
  const saida: DivisaoEscola[] = []
  const diagnostico: { semColuna: DiagnosticoDivisoes['semColuna'] } = { semColuna: [] }

  for (const nome of nomes) {
    if (!wb.Sheets[nome]) continue
    const linhas: unknown[][] = XLSX.utils.sheet_to_json(wb.Sheets[nome], { header: 1, raw: true, defval: '' })
    // O cabeçalho pode não estar na 1ª linha (relatórios do SAM costumam ter título).
    let iCab = -1, iDiv = -1
    for (let i = 0; i < Math.min(linhas.length, 50) && iDiv < 0; i++) {
      const j = (linhas[i] as unknown[]).findIndex(ehColunaDivisao)
      if (j >= 0) { iCab = i; iDiv = j }
    }
    if (iDiv < 0) {
      // Aba com código UA no nome mas sem a coluna: avisa a regional.
      if (ehAbaUa(nome)) {
        const primeira = (linhas.find(l => (l as unknown[]).some(c => String(c ?? '').trim())) ?? []) as unknown[]
        diagnostico.semColuna.push({ aba: nome, colunas: primeira.map(c => String(c ?? '').trim()).filter(Boolean).slice(0, 30) })
      }
      continue // não é aba de escola
    }

    const contagem = new Map<string, { nome: string; qtd: number }>()
    let total = 0, alocados = 0
    for (const linha of linhas.slice(iCab + 1)) {
      const celulas = (linha as unknown[]).map(c => String(c ?? '').trim())
      const outras = celulas.filter((c, j) => j !== iDiv && c)
      if (!outras.length) continue // linha vazia
      if (norm(outras[0]).startsWith('TOTAL')) continue // rodapé
      total++
      const div = (celulas[iDiv] ?? '').replace(/\s+/g, ' ')
      const chave = norm(div)
      if (SEM_DIVISAO.has(chave)) continue
      alocados++
      const atual = contagem.get(chave)
      if (atual) atual.qtd++
      else contagem.set(chave, { nome: div, qtd: 1 })
    }

    saida.push({
      ua: uaDaAba(nome),
      aba: nome.trim(),
      total,
      alocados,
      divisoes: Array.from(contagem.values()).sort((a, b) => b.qtd - a.qtd || a.nome.localeCompare(b.nome)),
    })
  }
  return { divisoes: saida, semColuna: diagnostico.semColuna }
}

async function baixarXlsx(link: string): Promise<Uint8Array> {
  const resp = await fetch(urlDownload(link), { redirect: 'follow' })
  if (!resp.ok) {
    throw new Error(`Não foi possível baixar a planilha (HTTP ${resp.status}). Verifique se o link de compartilhamento continua ativo.`)
  }
  const bytes = new Uint8Array(await resp.arrayBuffer())
  if (bytes.length > MAX_BYTES) throw new Error('Planilha maior que o limite permitido.')
  if (!(bytes[0] === 0x50 && bytes[1] === 0x4b)) {
    throw new Error('O link não devolveu um arquivo .xlsx (o compartilhamento pode ter mudado).')
  }
  return bytes
}

const uaNorm = (s: unknown) => String(s ?? '').replace(/\D/g, '').replace(/^0+(?=\d)/, '')

Deno.serve(async (req) => {
  const cors = getCorsHeaders(req.headers.get('origin'))
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

  try {
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_ANON_KEY') ?? '',
      { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } },
    )
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return json({ error: 'Não autenticado.' }, 401)
    const { data: perfil } = await supabase.from('profiles').select('role, school_id').eq('id', user.id).single()
    if (!perfil || !PERFIS_PERMITIDOS.includes(String(perfil.role))) {
      return json({ error: 'Acesso restrito.' }, 403)
    }

    const ehEscola = perfil.role === 'school_manager'
    if (ehEscola && !perfil.school_id) return json({ error: 'Seu usuário não está vinculado a uma escola.' }, 403)

    const corpo = await req.json().catch(() => ({}))
    const forcar = !!corpo?.forcar
    const parte: 'formulario' | 'divisoes' = corpo?.parte === 'divisoes' ? 'divisoes' : 'formulario'

    // Dados da escola do usuário (school_manager só vê a própria).
    let minha = '', minhaUa = ''
    let escolasNorm: { id: string; n: string }[] = []
    if (ehEscola) {
      const { data: lista } = await supabase.from('schools').select('id, name, ua_code')
      escolasNorm = (lista ?? []).map((e: { id: string; name: string }) => ({ id: String(e.id), n: normEscola(e.name ?? '') }))
      minha = String(perfil.school_id)
      minhaUa = uaNorm((lista ?? []).find((e: { id: string; ua_code: string | null }) => String(e.id) === minha)?.ua_code)
    }
    const abasDaEscola = (abas: string[]) => abas.filter(a => ehAbaUa(a) && (!ehEscola || (minhaUa && uaDaAba(a) === minhaUa)))

    const link = Deno.env.get('SAM_PATRIMONIO_SEMANAL_URL') ?? ''
    if (!link) return json({ error: 'Planilha não configurada (secret SAM_PATRIMONIO_SEMANAL_URL).' }, 500)
    // As abas por escola (código UA) podem estar na mesma planilha ou em outra,
    // indicada pelo secret opcional SAM_PATRIMONIO_DIVISOES_URL.
    const linkDiv = (Deno.env.get('SAM_PATRIMONIO_DIVISOES_URL') ?? '').trim() || link

    // ── Parte 2: abas das escolas (em lotes, pedidos pelo front) ──
    if (parte === 'divisoes') {
      let bytes: Uint8Array
      try { bytes = await obterArquivo(linkDiv, false) } catch (e) { return json({ error: e instanceof Error ? e.message : String(e) }, 502) }
      const todas = mapaDeAbas(bytes).map(a => a.nome)
      const pedidas: string[] = Array.isArray(corpo?.abas) ? corpo.abas.map(String) : todas
      const nomes = abasDaEscola(todas).filter(a => pedidas.includes(a)).slice(0, MAX_ABAS_POR_LOTE)
      if (!nomes.length) return json({ divisoes: [], semColuna: [] })
      const r = lerDivisoes(abrirAbas(bytes, nomes), nomes)
      return json(ehEscola ? { divisoes: r.divisoes, semColuna: [] } : r)
    }

    // ── Parte 1: respostas do formulário + lista de abas ──
    if (forcar || !cache || Date.now() - cache.em >= CACHE_TTL_MS) {
      let bytes: Uint8Array, bytesDiv: Uint8Array
      try {
        bytes = await obterArquivo(link, forcar)
        bytesDiv = linkDiv === link ? bytes : await obterArquivo(linkDiv, forcar)
      } catch (e) {
        return json({ error: e instanceof Error ? e.message : String(e) }, 502)
      }
      const nomesForm = mapaDeAbas(bytes).map(a => a.nome).filter(n => !ehAbaUa(n))
      const abas = mapaDeAbas(bytesDiv).map(a => a.nome)
      // Só os nomes das abas (nada do conteúdo), para diagnóstico nos logs da função.
      console.log(`[sam] ${abas.length} abas lidas; com código UA: ${abas.filter(ehAbaUa).length}; demais: ${abas.filter(n => !ehAbaUa(n)).join(' | ')}`)
      cache = { em: Date.now(), payload: { ...lerPlanilha(abrirAbas(bytes, nomesForm)), abas, atualizadoEm: new Date().toISOString() } }
    }
    const payload = cache.payload
    if (!ehEscola) return json({ ...payload, abasUa: abasDaEscola(payload.abas) })
    return json({
      ...payload,
      abas: [],
      abasUa: abasDaEscola(payload.abas),
      respostas: payload.respostas.filter(r => idDaEscola(r.escola, escolasNorm) === minha),
    })
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500)
  }
})
