import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
// @ts-ignore
import { JWT } from "npm:google-auth-library@9.6.3"
import { getCorsHeaders } from '../_shared/cors.ts'

// Armazenamento da página SEFISC em planilha Google. Reaproveita a planilha de
// Fiscalização de Serviços Terceirizados (FISCALIZACAO_TERCEIRIZADOS_SHEET_ID,
// já compartilhada com a conta de serviço) com duas abas próprias, criadas
// automaticamente na primeira gravação:
//
//   SEFISC_Importacoes   → uma linha por importação mensal (serviço × mês)
//   SEFISC_Fiscalizacoes → uma linha por escola de cada importação
//
// A planilha é só-acréscimo: reimportar um mês marca a importação anterior em
// `substituida_em`; excluir marca `excluido_em`. Nada é apagado — a leitura
// considera apenas as importações ativas.
//
// Usa a API REST do Sheets direto (valores UNFORMATTED na leitura e RAW na
// escrita) para notas e valores não dependerem da localidade da planilha.

const SHEET_ID = Deno.env.get('SEFISC_SHEET_ID') || Deno.env.get('FISCALIZACAO_TERCEIRIZADOS_SHEET_ID') || ''
const API = `https://sheets.googleapis.com/v4/spreadsheets/${SHEET_ID}`
const PERFIS_LEITURA = ['regional_admin', 'manage_admin', 'admin', 'chefe_departamento']
const PERFIS_ESCRITA = ['regional_admin', 'manage_admin', 'admin']
const SERVICOS = ['LIMPEZA', 'MERENDA']

const ABA_IMPORTACOES = 'SEFISC_Importacoes'
const COLS_IMPORTACOES = [
  'id', 'servico', 'ano', 'mes', 'fonte_url', 'arquivo_nome', 'total_escolas',
  'imported_by', 'imported_at', 'substituida_em', 'excluido_em', 'excluido_por',
]
const ABA_FISCALIZACOES = 'SEFISC_Fiscalizacoes'
const COLS_FISCALIZACOES = [
  'importacao_id', 'servico', 'ano', 'mes', 'contrato', 'processo', 'codigo_escola', 'escola_nome',
  'escola_id', 'diretoria', 'status', 'preenchimento', 'nota', 'percentual_liberacao',
  'valor_cronograma', 'valor_pagar', 'diferenca',
]
const NUMERICAS = new Set(['ano', 'mes', 'total_escolas', 'nota', 'percentual_liberacao', 'valor_cronograma', 'valor_pagar', 'diferenca'])

let cachedAuth: any = null
function auth() {
  if (cachedAuth) return cachedAuth
  const email = Deno.env.get('GOOGLE_SERVICE_ACCOUNT_EMAIL')
  const key = Deno.env.get('GOOGLE_PRIVATE_KEY')
  if (!email || !key) throw new Error('Credenciais Google não configuradas nos secrets.')
  cachedAuth = new JWT({ email, key: key.replace(/\\n/g, '\n'), scopes: ['https://www.googleapis.com/auth/spreadsheets'] })
  return cachedAuth
}

async function api(path: string, method = 'GET', data?: unknown) {
  const res = await auth().request({ url: `${API}${path}`, method, data })
  return res.data as any
}

const faixa = (aba: string) => encodeURIComponent(`'${aba}'`)

// Abas já verificadas nesta instância (evita reler os metadados a cada chamada).
const abasProntas = new Set<string>()

async function garantirAbas() {
  if (abasProntas.has(ABA_IMPORTACOES) && abasProntas.has(ABA_FISCALIZACOES)) return
  const meta = await api('?fields=sheets.properties.title')
  const existentes = new Set((meta.sheets ?? []).map((s: any) => s.properties.title))
  for (const [aba, cols] of [[ABA_IMPORTACOES, COLS_IMPORTACOES], [ABA_FISCALIZACOES, COLS_FISCALIZACOES]] as const) {
    if (!existentes.has(aba)) {
      await api(':batchUpdate', 'POST', {
        requests: [{ addSheet: { properties: { title: aba, gridProperties: { rowCount: 1000, columnCount: Math.max(26, cols.length), frozenRowCount: 1 } } } }],
      })
      await api(`/values/${faixa(aba)}!A1?valueInputOption=RAW`, 'PUT', { values: [cols] })
    }
    abasProntas.add(aba)
  }
}

/** Lê a aba como lista de objetos (cabeçalho da linha 1) + o número da linha na planilha. */
async function lerAba(aba: string) {
  const r = await api(`/values/${faixa(aba)}?valueRenderOption=UNFORMATTED_VALUE`)
  const valores: unknown[][] = r.values ?? []
  const cab = (valores[0] ?? []).map((c) => String(c))
  const linhas = valores.slice(1).map((row, i) => {
    const o: Record<string, unknown> = { _linha: i + 2 }
    cab.forEach((c, j) => {
      const v = row[j]
      o[c] = v === undefined || v === '' ? null : NUMERICAS.has(c) && typeof v === 'string' ? Number(v.replace(',', '.')) : v
    })
    return o
  })
  return { cab, linhas }
}

async function lerCabecalho(aba: string, padrao: string[]) {
  const r = await api(`/values/${faixa(aba)}!1:1`)
  const cab = (r.values?.[0] ?? []).map((c: unknown) => String(c))
  return cab.length ? cab : padrao
}

async function acrescentar(aba: string, cab: string[], objetos: Record<string, unknown>[]) {
  if (!objetos.length) return
  const values = objetos.map((o) => cab.map((c) => (o[c] === null || o[c] === undefined ? '' : o[c])))
  await api(`/values/${faixa(aba)}!A1:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, 'POST', { values })
}

const colLetra = (i: number) => {
  let s = ''
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s
  return s
}

async function marcar(aba: string, cab: string[], linha: number, campos: Record<string, unknown>) {
  const data = Object.entries(campos).map(([c, v]) => {
    const j = cab.indexOf(c)
    if (j < 0) throw new Error(`Coluna ${c} ausente na aba ${aba}.`)
    return { range: `'${aba}'!${colLetra(j)}${linha}`, values: [[v]] }
  })
  await api('/values:batchUpdate', 'POST', { valueInputOption: 'RAW', data })
}

const ativa = (i: Record<string, unknown>) => !i.substituida_em && !i.excluido_em

Deno.serve(async (req) => {
  const cors = getCorsHeaders(req.headers.get('origin'))
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

  try {
    if (!SHEET_ID) return json({ error: 'Planilha da SEFISC não configurada (SEFISC_SHEET_ID).' }, 500)
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_ANON_KEY') ?? '',
      { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } },
    )
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return json({ error: 'Não autenticado.' }, 401)
    const { data: perfil } = await supabase.from('profiles').select('role, full_name').eq('id', user.id).single()
    const role = String(perfil?.role ?? '')
    if (!PERFIS_LEITURA.includes(role)) return json({ error: 'Acesso restrito à administração regional.' }, 403)

    const body = await req.json().catch(() => ({}))
    const action = String(body.action ?? '')
    const servico = String(body.servico ?? 'LIMPEZA')
    if (!SERVICOS.includes(servico)) return json({ error: 'Contrato inválido.' }, 400)
    if (action !== 'listar' && !PERFIS_ESCRITA.includes(role)) return json({ error: 'Perfil somente leitura.' }, 403)

    await garantirAbas()
    const autor = perfil?.full_name || user.email || user.id

    if (action === 'listar') {
      const [imps, fisc] = await Promise.all([lerAba(ABA_IMPORTACOES), lerAba(ABA_FISCALIZACOES)])
      const importacoes = imps.linhas
        .filter((i) => i.servico === servico && ativa(i))
        .map(({ _linha, substituida_em, excluido_em, excluido_por, ...i }) => i)
        .sort((a: any, b: any) => (b.ano * 100 + b.mes) - (a.ano * 100 + a.mes))
      const ids = new Set(importacoes.map((i) => String(i.id)))
      const linhas = fisc.linhas
        .filter((l) => ids.has(String(l.importacao_id)))
        .map(({ _linha, importacao_id, ...l }) => ({ ...l, codigo_escola: String(l.codigo_escola ?? ''), escola_nome: String(l.escola_nome ?? '') }))
      return json({ importacoes, linhas, planilhaUrl: `https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit` })
    }

    if (action === 'importar') {
      const ano = Number(body.ano)
      const mes = Number(body.mes)
      const linhas = Array.isArray(body.linhas) ? body.linhas : []
      if (!(ano >= 2000 && ano <= 2100) || !(mes >= 1 && mes <= 12)) return json({ error: 'Mês/ano inválido.' }, 400)
      if (!linhas.length) return json({ error: 'Nenhuma linha para importar.' }, 400)

      const imps = await lerAba(ABA_IMPORTACOES)
      const agora = new Date().toISOString()
      const id = crypto.randomUUID()
      // Grava primeiro as escolas, depois a importação e só então marca a
      // anterior como substituída: se algo falhar no meio, a anterior continua
      // valendo e as linhas novas ficam órfãs (ignoradas na leitura).
      await acrescentar(ABA_FISCALIZACOES, await lerCabecalho(ABA_FISCALIZACOES, COLS_FISCALIZACOES),
        linhas.map((l: Record<string, unknown>) => ({ ...l, importacao_id: id, servico, ano, mes })))
      await acrescentar(ABA_IMPORTACOES, imps.cab.length ? imps.cab : COLS_IMPORTACOES, [{
        id, servico, ano, mes, fonte_url: body.fonte_url ?? '', arquivo_nome: body.arquivo_nome ?? '',
        total_escolas: linhas.length, imported_by: autor, imported_at: agora,
      }])
      for (const anterior of imps.linhas.filter((i) => i.servico === servico && Number(i.ano) === ano && Number(i.mes) === mes && ativa(i))) {
        await marcar(ABA_IMPORTACOES, imps.cab, anterior._linha as number, { substituida_em: agora })
      }
      return json({ ok: true, id })
    }

    if (action === 'excluir') {
      const imps = await lerAba(ABA_IMPORTACOES)
      const alvo = imps.linhas.find((i) => String(i.id) === String(body.id) && ativa(i))
      if (!alvo) return json({ error: 'Importação não encontrada.' }, 404)
      await marcar(ABA_IMPORTACOES, imps.cab, alvo._linha as number, { excluido_em: new Date().toISOString(), excluido_por: autor })
      return json({ ok: true })
    }

    return json({ error: 'Ação inválida.' }, 400)
  } catch (e) {
    const msg = (e as any)?.response?.data?.error?.message ?? (e instanceof Error ? e.message : String(e))
    return json({ error: msg }, 500)
  }
})
