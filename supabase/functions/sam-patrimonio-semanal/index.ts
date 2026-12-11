import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
// @ts-ignore
import * as XLSX from 'npm:xlsx@0.18.5'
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
// Segurança: verify_jwt + checagem de perfil; só lê, nunca grava.

const PERFIS_PERMITIDOS = ['regional_admin', 'manage_admin', 'admin', 'supervisor', 'dirigente']
const MAX_BYTES = 15 * 1024 * 1024
const CACHE_TTL_MS = 2 * 60 * 1000

type Status = 'C' | 'I' | 'NA' | ''
interface Resposta {
  id: string
  escola: string
  concluidoEm: string // 'YYYY-MM-DDTHH:mm' (horário local do Forms)
  data: string        // 'YYYY-MM-DD' (campo DATA informado pela escola)
  valores: Status[]
}

let cache: { em: number; payload: unknown } | null = null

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

function lerPlanilha(bytes: Uint8Array) {
  const wb = XLSX.read(bytes, { type: 'array', cellDates: false })
  let etapas: string[] = []
  const porChave = new Map<string, Resposta>()

  for (const nome of wb.SheetNames) {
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
    const { data: perfil } = await supabase.from('profiles').select('role').eq('id', user.id).single()
    if (!perfil || !PERFIS_PERMITIDOS.includes(String(perfil.role))) {
      return json({ error: 'Acesso restrito.' }, 403)
    }

    const { forcar } = await req.json().catch(() => ({ forcar: false }))
    if (!forcar && cache && Date.now() - cache.em < CACHE_TTL_MS) return json(cache.payload)

    const link = Deno.env.get('SAM_PATRIMONIO_SEMANAL_URL') ?? ''
    if (!link) return json({ error: 'Planilha não configurada (secret SAM_PATRIMONIO_SEMANAL_URL).' }, 500)

    const resp = await fetch(urlDownload(link), { redirect: 'follow' })
    if (!resp.ok) {
      return json({ error: `Não foi possível baixar a planilha (HTTP ${resp.status}). Verifique se o link de compartilhamento continua ativo.` }, 502)
    }
    const bytes = new Uint8Array(await resp.arrayBuffer())
    if (bytes.length > MAX_BYTES) return json({ error: 'Planilha maior que o limite permitido.' }, 413)
    if (!(bytes[0] === 0x50 && bytes[1] === 0x4b)) {
      return json({ error: 'O link não devolveu um arquivo .xlsx (o compartilhamento pode ter mudado).' }, 502)
    }

    const payload = { ...lerPlanilha(bytes), atualizadoEm: new Date().toISOString() }
    cache = { em: Date.now(), payload }
    return json(payload)
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500)
  }
})
