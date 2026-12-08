import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
// @ts-ignore
import { JWT } from "npm:google-auth-library@9.6.3"
import { getCorsHeaders } from '../_shared/cors.ts'

// Registro dos e-mails enviados às escolas (página "E-mails Enviados", só
// administração regional). Cada e-mail tem numeração própria por setor e ano
// ("E-mail SEOM nº 07/2026"). Os dados ficam numa aba de planilha Google:
//
//   Emails_Enviados → uma linha por e-mail (criada automaticamente)
//
// Planilha: EMAILS_ENVIADOS_SHEET_ID; sem ele, usa a mesma da SEFISC /
// Fiscalização de Serviços Terceirizados (já compartilhada com a conta de
// serviço). Excluir marca `excluido_em` — nada é apagado da planilha.
//
// O número é atribuído aqui no servidor (maior número ativo do setor/ano + 1)
// quando não vem informado; número informado manualmente é recusado se já
// estiver em uso no mesmo setor/ano.

const SHEET_ID = Deno.env.get('EMAILS_ENVIADOS_SHEET_ID') || Deno.env.get('SEFISC_SHEET_ID') || Deno.env.get('FISCALIZACAO_TERCEIRIZADOS_SHEET_ID') || ''
const API = `https://sheets.googleapis.com/v4/spreadsheets/${SHEET_ID}`
const PERFIS_LEITURA = ['regional_admin', 'manage_admin', 'admin', 'chefe_departamento']
const PERFIS_ESCRITA = ['regional_admin', 'manage_admin', 'admin']

const ABA = 'Emails_Enviados'
const COLS = [
  'id', 'setor', 'ano', 'numero', 'referencia', 'data_envio', 'assunto', 'corpo',
  'todas_escolas', 'escolas_nomes', 'escolas_json', 'destinatarios_outros', 'observacoes',
  'criado_por', 'criado_em', 'atualizado_por', 'atualizado_em', 'excluido_em', 'excluido_por',
]
const NUMERICAS = new Set(['ano', 'numero'])
const MAX_TEXTO = 45000 // célula do Sheets aceita até 50 mil caracteres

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

const faixa = encodeURIComponent(`'${ABA}'`)
let abaPronta = false

async function garantirAba() {
  if (abaPronta) return
  const meta = await api('?fields=sheets.properties.title')
  const existe = (meta.sheets ?? []).some((s: any) => s.properties.title === ABA)
  if (!existe) {
    await api(':batchUpdate', 'POST', {
      requests: [{ addSheet: { properties: { title: ABA, gridProperties: { rowCount: 1000, columnCount: Math.max(26, COLS.length), frozenRowCount: 1 } } } }],
    })
    await api(`/values/${faixa}!A1?valueInputOption=RAW`, 'PUT', { values: [COLS] })
  }
  abaPronta = true
}

async function lerAba() {
  const r = await api(`/values/${faixa}?valueRenderOption=UNFORMATTED_VALUE`)
  const valores: unknown[][] = r.values ?? []
  const cab = (valores[0] ?? []).map((c) => String(c))
  const linhas = valores.slice(1).map((row, i) => {
    const o: Record<string, unknown> = { _linha: i + 2 }
    cab.forEach((c, j) => {
      const v = row[j]
      o[c] = v === undefined || v === '' ? null : NUMERICAS.has(c) && typeof v === 'string' ? Number(v) : v
    })
    return o
  })
  return { cab: cab.length ? cab : COLS, linhas }
}

const colLetra = (i: number) => {
  let s = ''
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s
  return s
}

const celula = (v: unknown) => (v === null || v === undefined ? '' : v)

async function acrescentar(cab: string[], o: Record<string, unknown>) {
  await api(`/values/${faixa}!A1:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, 'POST', {
    values: [cab.map((c) => celula(o[c]))],
  })
}

async function marcar(cab: string[], linha: number, campos: Record<string, unknown>) {
  const data = Object.entries(campos).map(([c, v]) => {
    const j = cab.indexOf(c)
    if (j < 0) throw new Error(`Coluna ${c} ausente na aba ${ABA}.`)
    return { range: `'${ABA}'!${colLetra(j)}${linha}`, values: [[celula(v)]] }
  })
  await api('/values:batchUpdate', 'POST', { valueInputOption: 'RAW', data })
}

const ativo = (l: Record<string, unknown>) => !l.excluido_em && l.id
const setorDe = (s: unknown) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9-]/g, '')
const ref = (setor: string, numero: number, ano: number) => `E-mail ${setor} nº ${String(numero).padStart(2, '0')}/${ano}`

function paraCliente(l: Record<string, unknown>) {
  let escolas: unknown = []
  try { escolas = JSON.parse(String(l.escolas_json ?? '[]')) } catch { escolas = [] }
  return {
    id: String(l.id),
    setor: String(l.setor ?? ''),
    ano: Number(l.ano),
    numero: Number(l.numero),
    data_envio: String(l.data_envio ?? ''),
    assunto: String(l.assunto ?? ''),
    corpo: String(l.corpo ?? ''),
    todas_escolas: String(l.todas_escolas ?? '').toUpperCase() === 'SIM',
    escolas: Array.isArray(escolas) ? escolas : [],
    destinatarios_outros: String(l.destinatarios_outros ?? ''),
    observacoes: String(l.observacoes ?? ''),
    criado_por: String(l.criado_por ?? ''),
    criado_em: String(l.criado_em ?? ''),
    atualizado_por: String(l.atualizado_por ?? ''),
    atualizado_em: String(l.atualizado_em ?? ''),
  }
}

/** Valida e monta os campos editáveis a partir do corpo da requisição. */
function camposDe(body: any) {
  const setor = setorDe(body.setor)
  const ano = Number(body.ano)
  const assunto = String(body.assunto ?? '').trim()
  const corpo = String(body.corpo ?? '')
  const data_envio = String(body.data_envio ?? '')
  if (!setor || setor.length > 20) throw new Error('Setor inválido.')
  if (!(ano >= 2000 && ano <= 2100)) throw new Error('Ano inválido.')
  if (!assunto) throw new Error('Informe o assunto.')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data_envio)) throw new Error('Data de envio inválida.')
  if (corpo.length > MAX_TEXTO || assunto.length > 1000) throw new Error('Texto longo demais para a planilha.')
  const todas = body.todas_escolas === true
  const escolas = todas ? [] : (Array.isArray(body.escolas) ? body.escolas : [])
    .filter((e: any) => e && e.id && e.nome)
    .map((e: any) => ({ id: String(e.id), nome: String(e.nome) }))
  return {
    setor, ano, assunto, corpo, data_envio,
    todas_escolas: todas ? 'SIM' : 'NÃO',
    escolas_nomes: todas ? 'TODAS' : escolas.map((e: any) => e.nome).join('; '),
    escolas_json: JSON.stringify(escolas),
    destinatarios_outros: String(body.destinatarios_outros ?? '').trim(),
    observacoes: String(body.observacoes ?? '').trim(),
  }
}

const numeroInformado = (v: unknown) => {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  if (!Number.isInteger(n) || n < 1 || n > 99999) throw new Error('Número inválido.')
  return n
}

Deno.serve(async (req) => {
  const cors = getCorsHeaders(req.headers.get('origin'))
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

  try {
    if (!SHEET_ID) return json({ error: 'Planilha de e-mails não configurada (EMAILS_ENVIADOS_SHEET_ID).' }, 500)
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
    if (action !== 'listar' && !PERFIS_ESCRITA.includes(role)) return json({ error: 'Perfil somente leitura.' }, 403)

    await garantirAba()
    const autor = perfil?.full_name || user.email || user.id
    const agora = new Date().toISOString()

    if (action === 'listar') {
      const { linhas } = await lerAba()
      return json({
        emails: linhas.filter(ativo).map(paraCliente),
        planilhaUrl: `https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit`,
      })
    }

    if (action === 'criar') {
      const campos = camposDe(body)
      const { cab, linhas } = await lerAba()
      const doSetorAno = linhas.filter((l) => ativo(l) && l.setor === campos.setor && Number(l.ano) === campos.ano)
      const informado = numeroInformado(body.numero)
      if (informado && doSetorAno.some((l) => Number(l.numero) === informado)) {
        return json({ error: `${ref(campos.setor, informado, campos.ano)} já está registrado.` }, 409)
      }
      const numero = informado ?? doSetorAno.reduce((m, l) => Math.max(m, Number(l.numero) || 0), 0) + 1
      const id = crypto.randomUUID()
      await acrescentar(cab, {
        ...campos, id, numero, referencia: ref(campos.setor, numero, campos.ano),
        criado_por: autor, criado_em: agora,
      })

      // Duas gravações simultâneas podem pegar o mesmo número automático: o
      // registro gravado depois (linha maior) é renumerado.
      if (!informado) {
        const depois = await lerAba()
        const meu = depois.linhas.find((l) => String(l.id) === id)
        const colidiu = meu && depois.linhas.some((l) => ativo(l) && String(l.id) !== id && l.setor === campos.setor
          && Number(l.ano) === campos.ano && Number(l.numero) === numero && (l._linha as number) < (meu._linha as number))
        if (meu && colidiu) {
          const novo = depois.linhas.filter((l) => ativo(l) && l.setor === campos.setor && Number(l.ano) === campos.ano)
            .reduce((m, l) => Math.max(m, Number(l.numero) || 0), 0) + 1
          await marcar(depois.cab, meu._linha as number, { numero: novo, referencia: ref(campos.setor, novo, campos.ano) })
          return json({ ok: true, id, numero: novo, referencia: ref(campos.setor, novo, campos.ano) })
        }
      }
      return json({ ok: true, id, numero, referencia: ref(campos.setor, numero, campos.ano) })
    }

    if (action === 'editar') {
      const campos = camposDe(body)
      const numero = numeroInformado(body.numero)
      if (!numero) return json({ error: 'Informe o número.' }, 400)
      const { cab, linhas } = await lerAba()
      const alvo = linhas.find((l) => ativo(l) && String(l.id) === String(body.id))
      if (!alvo) return json({ error: 'E-mail não encontrado.' }, 404)
      const duplicado = linhas.some((l) => ativo(l) && String(l.id) !== String(body.id) && l.setor === campos.setor
        && Number(l.ano) === campos.ano && Number(l.numero) === numero)
      if (duplicado) return json({ error: `${ref(campos.setor, numero, campos.ano)} já está registrado.` }, 409)
      await marcar(cab, alvo._linha as number, {
        ...campos, numero, referencia: ref(campos.setor, numero, campos.ano),
        atualizado_por: autor, atualizado_em: agora,
      })
      return json({ ok: true, referencia: ref(campos.setor, numero, campos.ano) })
    }

    if (action === 'excluir') {
      const { cab, linhas } = await lerAba()
      const alvo = linhas.find((l) => ativo(l) && String(l.id) === String(body.id))
      if (!alvo) return json({ error: 'E-mail não encontrado.' }, 404)
      await marcar(cab, alvo._linha as number, { excluido_em: agora, excluido_por: autor })
      return json({ ok: true })
    }

    return json({ error: 'Ação inválida.' }, 400)
  } catch (e) {
    const msg = (e as any)?.response?.data?.error?.message ?? (e instanceof Error ? e.message : String(e))
    const validacao = e instanceof Error && /inválid|Informe|longo demais/.test(e.message)
    return json({ error: msg }, validacao ? 400 : 500)
  }
})
