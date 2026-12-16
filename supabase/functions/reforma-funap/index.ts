import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
// @ts-ignore
import { GoogleSpreadsheet } from "npm:google-spreadsheet@4.1.1"
// @ts-ignore
import { JWT } from "npm:google-auth-library@9.6.3"
import { getCorsHeaders } from '../_shared/cors.ts'

// Reaproveita a mesma planilha já usada por "Visitas às Unidades Escolares" /
// "Atendimento Patrimônio" (VISITAS_SHEET_ID já configurado nos secrets) — as
// abas abaixo são novas, criadas automaticamente na primeira escrita.
const SHEET_ID = Deno.env.get('VISITAS_SHEET_ID') ?? ''

const RESPOSTAS_SHEET = 'Reforma_FUNAP_Respostas'
const HISTORICO_SHEET = 'Reforma_FUNAP_Historico'
const JANELA_SHEET = 'Reforma_FUNAP_Janela'

const RESPOSTAS_COLUMNS = [
  'id', 'escola_id', 'escola_nome', 'cie_code',
  'cja05_carteiras', 'cja05_cadeiras', 'cja06_carteiras', 'cja06_cadeiras',
  'transporte', 'data_prevista_transporte', 'quantidade_viagens',
  'respondente_id', 'respondente_nome', 'data_resposta',
  'data_ultima_edicao', 'editado_por_nome',
  'logistica_atualizada_por', 'logistica_atualizada_em',
  'confirmado', 'confirmado_por', 'confirmado_em', 'termo_texto',
  'atendimento', 'atendimento_motivo', 'atendimento_por', 'atendimento_em',
  'atend_cja05_carteiras', 'atend_cja05_cadeiras', 'atend_cja06_carteiras', 'atend_cja06_cadeiras',
  'secomse_enviado_em', 'secomse_registrado_por',
  // Ciclo de levantamento (vazio = 1). Cada ciclo tem uma resposta por escola;
  // as dos ciclos anteriores ficam intactas para comparação.
  'ciclo', 'pendente_anterior',
]
const CAMPOS_QTD =['cja05_carteiras', 'cja05_cadeiras', 'cja06_carteiras', 'cja06_cadeiras']
const ROTULO_QTD: Record<string, string> = {
  cja05_carteiras: 'Carteiras CJA-05',
  cja05_cadeiras: 'Cadeiras CJA-05',
  cja06_carteiras: 'Carteiras CJA-06',
  cja06_cadeiras: 'Cadeiras CJA-06',
}
const HISTORICO_COLUMNS = [
  'id', 'resposta_id', 'escola_id', 'escola_nome', 'acao',
  'dados_antes', 'dados_depois', 'autor_id', 'autor_nome', 'data_hora',
]
const JANELA_COLUMNS = [
  'id', 'data_inicio', 'data_fim', 'ativo', 'autor_id', 'autor_nome', 'data_registro', 'ciclo',
]
// Ciclos de levantamento. Sem linhas = só existe o Ciclo 1 (levantamento
// inicial). Um ciclo novo pede às escolas que respondam de novo, já trazendo
// o que ainda falta atender do ciclo anterior.
const CICLOS_SHEET = 'Reforma_FUNAP_Ciclos'
const CICLOS_COLUMNS = ['id', 'numero', 'descricao', 'autor_id', 'autor_nome', 'data_registro']
// Capacidade informada pela FUNAP. Cada edição vira uma linha nova (a última
// vale) — mesmo padrão da Janela, para manter o histórico de alterações.
const CAPACIDADE_SHEET = 'Reforma_FUNAP_Capacidade'
// `lote` vazio = Lote 1 (linhas cadastradas antes de existirem lotes). Cada
// novo saldo recebido da FUNAP abre o lote seguinte, com capacidade própria.
const CAPACIDADE_COLUMNS = [
  'id', 'cja05_carteiras', 'cja05_cadeiras', 'cja06_carteiras', 'cja06_cadeiras',
  'observacao', 'autor_id', 'autor_nome', 'data_registro', 'lote',
  // ciclo vazio = 1. excluido_em preenchido = lote excluído (cadastrado por engano).
  'ciclo', 'excluido_em', 'excluido_por',
]
// Decisão de atendimento por escola × lote — a mesma escola pode ser atendida
// em parte no Lote 1 e completar no Lote 2, cada lote com sua logística.
// Linha com atendimento vazio = desfeita (a linha nunca é apagada, para não
// reativar a migração abaixo).
const ATENDIMENTOS_SHEET = 'Reforma_FUNAP_Atendimentos'
const ATENDIMENTOS_COLUMNS = [
  'id', 'resposta_id', 'escola_id', 'escola_nome', 'lote',
  'atendimento', 'atendimento_motivo', 'atendimento_por', 'atendimento_em',
  'atend_cja05_carteiras', 'atend_cja05_cadeiras', 'atend_cja06_carteiras', 'atend_cja06_cadeiras',
  'transporte', 'data_prevista_transporte', 'quantidade_viagens',
  'logistica_atualizada_por', 'logistica_atualizada_em',
  'secomse_enviado_em', 'secomse_registrado_por',
  // A própria escola acusa que o transporte levou e trouxe os itens.
  'recebimento_data', 'recebimento_obs', 'recebimento_por', 'recebimento_em',
  // Linha de um lote excluído — ignorada em todas as contas.
  'excluido_em', 'excluido_por',
]
// Colunas que antes dos lotes ficavam na própria resposta (mesmos nomes).
const COLUNAS_MIGRADAS = ATENDIMENTOS_COLUMNS.slice(5, 20)

// Lote e ciclo vazios = 1 (registros anteriores a lotes/ciclos).
const loteDe = (v: unknown) => Math.max(1, parseInt(String(v ?? ''), 10) || 1)
const cicloDe = loteDe

type Profile = { role: string; school_id: string | null; full_name: string | null }

// Cache em memória do módulo, reaproveitado entre invocações "quentes" da mesma
// instância — mesmo padrão de patrimonio-atendimento: sem isso cada ação dispara
// doc.loadInfo() de várias abas e estoura a cota de leitura da Sheets API (429).
let cachedAuth: any = null
let cachedDoc: any = null
let docLoadedAt = 0
const DOC_CACHE_TTL_MS = 5 * 60 * 1000

async function getDoc() {
  const now = Date.now()
  if (cachedDoc && (now - docLoadedAt) < DOC_CACHE_TTL_MS) return cachedDoc

  if (!cachedAuth) {
    const email = Deno.env.get('GOOGLE_SERVICE_ACCOUNT_EMAIL')
    const key = Deno.env.get('GOOGLE_PRIVATE_KEY')
    if (!email || !key) throw new Error('Credenciais Google não configuradas nos secrets.')
    cachedAuth = new JWT({
      email,
      key: key.replace(/\\n/g, '\n'),
      scopes: ['https://www.googleapis.com/auth/spreadsheets'],
    })
  }

  const doc = new GoogleSpreadsheet(SHEET_ID, cachedAuth)
  await doc.loadInfo()
  cachedDoc = doc
  docLoadedAt = now
  return doc
}

async function getOrCreateSheet(doc: any, title: string, columns: string[]) {
  let sheet = doc.sheetsByTitle[title]
  if (!sheet) {
    sheet = await doc.addSheet({ title, headerValues: columns })
    return sheet
  }

  let headers: string[] = []
  try {
    headers = sheet.headerValues && sheet.headerValues.length > 0
      ? sheet.headerValues
      : await sheet.loadHeaderRow().then(() => sheet.headerValues).catch(() => [])
  } catch {
    headers = await sheet.loadHeaderRow().then(() => sheet.headerValues).catch(() => [])
  }

  if (!headers || headers.length === 0) {
    await sheet.setHeaderRow(columns)
    return sheet
  }

  const missing = columns.filter(c => !headers.includes(c))
  if (missing.length > 0) {
    const novosHeaders = [...headers, ...missing]
    // setHeaderRow recusa cabeçalho maior que a grade da aba (26 colunas por
    // padrão) — amplia as colunas antes, mantendo as linhas existentes.
    if (novosHeaders.length > sheet.columnCount) {
      await sheet.resize({ rowCount: sheet.rowCount, columnCount: novosHeaders.length })
    }
    await sheet.setHeaderRow(novosHeaders)
  }
  return sheet
}

function exigirRegionalAdmin(profile: Profile) {
  if (profile.role !== 'regional_admin') {
    throw new Error('Apenas administradores regionais podem executar esta ação.')
  }
}

function rowToObject(row: any, columns: string[]) {
  return Object.fromEntries(columns.map(col => [col, row.get(col) ?? '']))
}

async function getJanelaAtual(doc: any) {
  const sheet = await getOrCreateSheet(doc, JANELA_SHEET, JANELA_COLUMNS)
  const rows = await sheet.getRows()
  if (rows.length === 0) return null
  const last = rows[rows.length - 1]
  return rowToObject(last, JANELA_COLUMNS)
}

// Capacidade vigente de cada lote (a última linha do lote vale) + histórico.
// Linhas de lote excluído ficam fora. O ciclo do lote é o da primeira linha
// dele (o lote pertence ao ciclo em que foi aberto).
async function getCapacidades(doc: any) {
  const sheet = await getOrCreateSheet(doc, CAPACIDADE_SHEET, CAPACIDADE_COLUMNS)
  const rows = (await sheet.getRows()).filter((r: any) => !r.get('excluido_em'))
  const historico = rows.map((r: any) => ({
    ...rowToObject(r, CAPACIDADE_COLUMNS),
    lote: String(loteDe(r.get('lote'))),
    ciclo: String(cicloDe(r.get('ciclo'))),
  }))
  const cicloDoLote: Record<string, string> = {}
  const porLote: Record<string, any> = {}
  for (const h of historico) {
    if (!cicloDoLote[h.lote]) cicloDoLote[h.lote] = h.ciclo
    porLote[h.lote] = { ...h, ciclo: cicloDoLote[h.lote] }
  }
  const ultimoLote = Math.max(1, ...Object.keys(porLote).map(Number))
  return { sheet, porLote, historico, ultimoLote, cicloDoLote: (l: number) => Number(cicloDoLote[String(l)] || 1) }
}

// Ciclos de levantamento (sempre há ao menos o Ciclo 1, implícito).
async function getCiclos(doc: any) {
  const sheet = await getOrCreateSheet(doc, CICLOS_SHEET, CICLOS_COLUMNS)
  const rows = await sheet.getRows()
  const ciclos = [
    { id: 'ciclo-1', numero: '1', descricao: 'Levantamento inicial', autor_nome: '', data_registro: '' },
    ...rows.map((r: any) => ({ ...rowToObject(r, CICLOS_COLUMNS), numero: String(cicloDe(r.get('numero'))) }))
      .filter((c: any) => c.numero !== '1'),
  ]
  const atual = Math.max(...ciclos.map(c => Number(c.numero)))
  return { sheet, ciclos, atual }
}

// O que ainda falta atender da escola no último ciclo anterior em que ela
// respondeu: solicitado − atendido (decidido como ATENDIDA em algum lote).
// É o ponto de partida do formulário no ciclo novo — a escola pode editar.
async function calcularPendenteAnterior(doc: any, escolaId: string, cicloAtual: number) {
  const respostasSheet = await getOrCreateSheet(doc, RESPOSTAS_SHEET, RESPOSTAS_COLUMNS)
  const anteriores = (await respostasSheet.getRows())
    .filter((r: any) => r.get('escola_id') === escolaId && cicloDe(r.get('ciclo')) < cicloAtual)
    .sort((a: any, b: any) => cicloDe(b.get('ciclo')) - cicloDe(a.get('ciclo')))
  const base = anteriores[0]
  if (!base) return null
  const { rows } = await getAtendimentos(doc)
  const daResposta = rows.filter((r: any) => r.get('resposta_id') === base.get('id'))
  const solicitado: Record<string, number> = {}
  const atendido: Record<string, number> = {}
  const pendente: Record<string, number> = {}
  for (const campo of CAMPOS_QTD) {
    solicitado[campo] = Number(base.get(campo) || 0)
    atendido[campo] = daResposta.reduce((acc: number, r: any) => acc + qtdAtendidaRow(r, campo), 0)
    pendente[campo] = Math.max(0, solicitado[campo] - atendido[campo])
  }
  return { ciclo: String(cicloDe(base.get('ciclo'))), resposta_id: base.get('id'), solicitado, atendido, pendente }
}

// Antes dos lotes, a decisão de atendimento e a logística ficavam em colunas da
// própria resposta. Na primeira leitura, copia tudo como Lote 1 — as colunas
// antigas continuam intactas na aba de respostas, só deixam de ser usadas.
async function getAtendimentos(doc: any) {
  const sheet = await getOrCreateSheet(doc, ATENDIMENTOS_SHEET, ATENDIMENTOS_COLUMNS)
  let rows = await sheet.getRows()
  if (rows.length === 0) {
    const respostasSheet = await getOrCreateSheet(doc, RESPOSTAS_SHEET, RESPOSTAS_COLUMNS)
    const legado = (await respostasSheet.getRows()).filter((r: any) => r.get('atendimento'))
    if (legado.length > 0) {
      await sheet.addRows(legado.map((r: any) => ({
        id: crypto.randomUUID(),
        resposta_id: r.get('id'),
        escola_id: r.get('escola_id'),
        escola_nome: r.get('escola_nome') ?? '',
        lote: '1',
        ...Object.fromEntries(COLUNAS_MIGRADAS.map(c => [c, r.get(c) ?? ''])),
      })))
      rows = await sheet.getRows()
    }
  }
  // Linhas de lote excluído não contam em nada (saldo, restante, listagens).
  return { sheet, rows: rows.filter((r: any) => !r.get('excluido_em')) }
}

const qtdAtendidaRow = (r: any, campo: string) =>
  r.get('atendimento') === 'ATENDIDA' ? Number(r.get(`atend_${campo}`) || 0) : 0

function janelaEstaAberta(janela: any): { aberta: boolean; motivo?: string } {
  if (!janela) return { aberta: false, motivo: 'Nenhum prazo de preenchimento foi configurado ainda.' }
  if (janela.ativo !== 'TRUE') return { aberta: false, motivo: 'O prazo de preenchimento está desativado.' }
  const inicio = new Date(janela.data_inicio)
  const fim = new Date(janela.data_fim)
  const agora = new Date()
  if (isNaN(inicio.getTime()) || isNaN(fim.getTime())) {
    return { aberta: false, motivo: 'Prazo de preenchimento configurado incorretamente.' }
  }
  if (agora < inicio) return { aberta: false, motivo: 'O prazo de preenchimento ainda não foi aberto.' }
  if (agora > fim) return { aberta: false, motivo: 'O prazo de preenchimento já foi encerrado.' }
  return { aberta: true }
}

Deno.serve(async (req) => {
  const corsHeaders = getCorsHeaders(req.headers.get('origin'))
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  try {
    if (req.method !== 'POST') throw new Error('Método não suportado.')
    if (!SHEET_ID) throw new Error('Planilha não configurada nos secrets (VISITAS_SHEET_ID).')

    // ── Autenticação ─────────────────────────────────────────────────────
    const authHeader = req.headers.get('Authorization')
    if (!authHeader) throw new Error('Não autorizado.')

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_ANON_KEY')!,
      { global: { headers: { Authorization: authHeader } } },
    )
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) throw new Error('Token inválido ou expirado.')

    const { data: profile } = await supabase.from('profiles').select('role, school_id, full_name').eq('id', user.id).single()
    if (!profile) throw new Error('Perfil de usuário não encontrado.')
    const p = profile as Profile
    const autorNome = p.full_name || user.email || 'Usuário'

    if (!['regional_admin', 'school_manager', 'supervisor', 'dirigente', 'chefe_departamento'].includes(p.role)) {
      throw new Error('Seu perfil não tem acesso a este módulo.')
    }

    const body = await req.json().catch(() => ({}))
    const action = body.action as string
    if (!action) throw new Error('Ação não informada.')

    const doc = await getDoc()

    switch (action) {
      case 'obter_capacidade': {
        if (p.role === 'school_manager') throw new Error('Seu perfil não tem acesso a esta informação.')
        const { porLote, historico } = await getCapacidades(doc)
        return ok(corsHeaders, { capacidades: porLote, historico: [...historico].reverse() })
      }

      case 'definir_capacidade': {
        exigirRegionalAdmin(p)
        const lote = loteDe(body.lote)
        const { sheet, porLote, ultimoLote } = await getCapacidades(doc)
        // Só abre o lote seguinte depois que o atual tem capacidade cadastrada.
        const proximo = porLote[String(ultimoLote)] ? ultimoLote + 1 : ultimoLote
        if (lote > proximo) throw new Error(`Cadastre a capacidade do Lote ${proximo} antes.`)
        // Lote novo pertence ao ciclo vigente; editar um lote mantém o ciclo dele.
        const ciclo = porLote[String(lote)]?.ciclo ?? String((await getCiclos(doc)).atual)
        const valores: Record<string, string> = {}
        for (const campo of CAMPOS_QTD) {
          const v = Number(body[campo] ?? 0)
          if (!Number.isInteger(v) || v < 0) throw new Error('As quantidades da capacidade devem ser números inteiros não negativos.')
          valores[campo] = String(v)
        }
        await sheet.addRow({
          id: crypto.randomUUID(),
          ...valores,
          lote: String(lote),
          ciclo,
          observacao: String(body.observacao ?? '').trim(),
          autor_id: user.id,
          autor_nome: autorNome,
          data_registro: new Date().toISOString(),
        })
        return ok(corsHeaders, { success: true })
      }

      // Exclui um lote cadastrado por engano — só o último, para a numeração
      // continuar sem buracos. Nada é apagado da planilha: as linhas de
      // capacidade e de atendimento do lote ganham excluido_em e deixam de
      // contar. Bloqueia se alguma escola já confirmou o recebimento no lote.
      case 'excluir_lote': {
        exigirRegionalAdmin(p)
        const lote = loteDe(body.lote)
        const { sheet: capSheet, ultimoLote } = await getCapacidades(doc)
        const { rows: atendRows } = await getAtendimentos(doc)
        const ultimoComAtendimento = Math.max(ultimoLote, ...atendRows.map((r: any) => loteDe(r.get('lote'))))
        if (lote !== ultimoComAtendimento) throw new Error(`Só é possível excluir o último lote (Lote ${ultimoComAtendimento}).`)
        if (lote === 1) throw new Error('O Lote 1 não pode ser excluído.')

        const doLote = atendRows.filter((r: any) => loteDe(r.get('lote')) === lote)
        const comRecebimento = doLote.filter((r: any) => r.get('recebimento_data'))
        if (comRecebimento.length > 0) {
          throw new Error(`Não é possível excluir: ${comRecebimento.length} escola(s) já confirmaram o recebimento neste lote.`)
        }

        const agora = new Date().toISOString()
        const capRows = (await capSheet.getRows()).filter((r: any) => !r.get('excluido_em') && loteDe(r.get('lote')) === lote)
        for (const r of capRows) {
          r.set('excluido_em', agora)
          r.set('excluido_por', autorNome)
          await r.save()
        }
        const historicoSheet = await getOrCreateSheet(doc, HISTORICO_SHEET, HISTORICO_COLUMNS)
        const historicoRows = []
        for (const r of doLote) {
          r.set('excluido_em', agora)
          r.set('excluido_por', autorNome)
          await r.save()
          if (r.get('atendimento')) {
            historicoRows.push({
              id: crypto.randomUUID(),
              resposta_id: r.get('resposta_id'),
              escola_id: r.get('escola_id'),
              escola_nome: r.get('escola_nome') ?? '',
              acao: 'exclusao_lote',
              dados_antes: JSON.stringify({ lote: String(lote), atendimento: r.get('atendimento') }),
              dados_depois: JSON.stringify({ lote: String(lote), motivo: String(body.motivo ?? '').trim() }),
              autor_id: user.id,
              autor_nome: autorNome,
              data_hora: agora,
            })
          }
        }
        if (historicoRows.length > 0) await historicoSheet.addRows(historicoRows)
        return ok(corsHeaders, { success: true, capacidades: capRows.length, atendimentos: doLote.length })
      }

      case 'obter_janela': {
        const janela = await getJanelaAtual(doc)
        const { atual } = await getCiclos(doc)
        return ok(corsHeaders, { janela, status: janelaEstaAberta(janela), ciclo_atual: String(atual) })
      }

      case 'listar_ciclos': {
        const { ciclos, atual } = await getCiclos(doc)
        return ok(corsHeaders, { ciclos, atual: String(atual) })
      }

      // Abre um novo ciclo de levantamento: as escolas respondem de novo (o
      // formulário já vem com o que falta atender do ciclo anterior). As
      // respostas dos ciclos anteriores não mudam. Já grava o prazo do ciclo.
      case 'novo_ciclo': {
        exigirRegionalAdmin(p)
        if (!body.data_inicio || !body.data_fim) throw new Error('Informe o prazo de preenchimento do novo ciclo.')
        if (new Date(body.data_fim) <= new Date(body.data_inicio)) throw new Error('A data de fim deve ser depois da data de início.')
        const { sheet, atual } = await getCiclos(doc)
        const numero = atual + 1
        const agora = new Date().toISOString()
        await sheet.addRow({
          id: crypto.randomUUID(),
          numero: String(numero),
          descricao: String(body.descricao ?? '').trim(),
          autor_id: user.id,
          autor_nome: autorNome,
          data_registro: agora,
        })
        const janelaSheet = await getOrCreateSheet(doc, JANELA_SHEET, JANELA_COLUMNS)
        await janelaSheet.addRow({
          id: crypto.randomUUID(),
          data_inicio: String(body.data_inicio),
          data_fim: String(body.data_fim),
          ativo: 'TRUE',
          autor_id: user.id,
          autor_nome: autorNome,
          data_registro: agora,
          ciclo: String(numero),
        })
        return ok(corsHeaders, { success: true, numero })
      }

      // Ponto de partida do formulário no ciclo vigente — da própria escola ou,
      // para o regional_admin, da escola pela qual ele vai responder.
      case 'obter_pendente_anterior': {
        const escolaId = p.role === 'regional_admin' ? body.escola_id : p.role === 'school_manager' ? p.school_id : null
        if (!escolaId) throw new Error('Escola não informada.')
        const { atual } = await getCiclos(doc)
        const pendente = await calcularPendenteAnterior(doc, String(escolaId), atual)
        return ok(corsHeaders, { ciclo_atual: String(atual), pendente })
      }

      case 'definir_janela': {
        exigirRegionalAdmin(p)
        if (!body.data_inicio || !body.data_fim) throw new Error('Data de início e data de fim são obrigatórias.')
        if (new Date(body.data_fim) <= new Date(body.data_inicio)) {
          throw new Error('A data de fim deve ser depois da data de início.')
        }
        const sheet = await getOrCreateSheet(doc, JANELA_SHEET, JANELA_COLUMNS)
        const { atual } = await getCiclos(doc)
        await sheet.addRow({
          id: crypto.randomUUID(),
          data_inicio: String(body.data_inicio),
          data_fim: String(body.data_fim),
          ativo: body.ativo === false ? 'FALSE' : 'TRUE',
          autor_id: user.id,
          autor_nome: autorNome,
          data_registro: new Date().toISOString(),
          ciclo: String(atual),
        })
        return ok(corsHeaders, { success: true })
      }

      case 'listar_janelas': {
        exigirRegionalAdmin(p)
        const sheet = await getOrCreateSheet(doc, JANELA_SHEET, JANELA_COLUMNS)
        const rows = await sheet.getRows()
        const janelas = rows.map((r: any) => ({ ...rowToObject(r, JANELA_COLUMNS), ciclo: String(cicloDe(r.get('ciclo'))) })).reverse()
        return ok(corsHeaders, janelas)
      }

      // Respostas de todos os ciclos (campo `ciclo` normalizado).
      case 'listar_respostas': {
        const sheet = await getOrCreateSheet(doc, RESPOSTAS_SHEET, RESPOSTAS_COLUMNS)
        const rows = await sheet.getRows()
        let respostas = rows.map((r: any) => ({ ...rowToObject(r, RESPOSTAS_COLUMNS), ciclo: String(cicloDe(r.get('ciclo'))) }))
        if (p.role === 'school_manager') {
          respostas = respostas.filter((r: any) => r.escola_id === p.school_id)
        }
        return ok(corsHeaders, respostas)
      }

      // Admin/supervisor/dirigente veem todas as decisões. A escola vê só os
      // atendimentos em que foi selecionada (ATENDIDA), sem o motivo interno,
      // para poder acusar o recebimento.
      case 'listar_atendimentos': {
        const { rows } = await getAtendimentos(doc)
        // Se duas leituras simultâneas migraram o legado em dobro, vale a primeira.
        const unicos = new Map<string, any>()
        for (const r of rows) {
          const chave = `${r.get('resposta_id')}|${loteDe(r.get('lote'))}`
          if (!unicos.has(chave)) unicos.set(chave, r)
        }
        let atendimentos = [...unicos.values()]
          .filter((r: any) => r.get('atendimento'))
          .map((r: any) => ({ ...rowToObject(r, ATENDIMENTOS_COLUMNS), lote: String(loteDe(r.get('lote'))) }))
        if (p.role === 'school_manager') {
          atendimentos = atendimentos
            .filter((a: any) => a.escola_id === String(p.school_id) && a.atendimento === 'ATENDIDA')
            .map((a: any) => ({ ...a, atendimento_motivo: '', atendimento_por: '' }))
        }
        return ok(corsHeaders, atendimentos)
      }

      // A escola selecionada num lote acusa o atendimento: o transporte levou
      // e trouxe os itens corretamente, na data informada. desfazer=true (só
      // regional_admin) limpa o registro.
      case 'confirmar_recebimento': {
        if (!body.atendimento_id) throw new Error('Atendimento não informado.')
        const desfazer = body.desfazer === true
        if (desfazer) exigirRegionalAdmin(p)
        else if (p.role !== 'school_manager' || !p.school_id) throw new Error('Apenas a escola atendida pode confirmar o recebimento.')

        const { rows } = await getAtendimentos(doc)
        const row = rows.find((r: any) => r.get('id') === String(body.atendimento_id))
        if (!row || row.get('atendimento') !== 'ATENDIDA') throw new Error('Atendimento não encontrado.')
        if (!desfazer && row.get('escola_id') !== String(p.school_id)) throw new Error('Este atendimento não é da sua escola.')

        const dataAtendimento = String(body.data_atendimento ?? '')
        if (!desfazer) {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(dataAtendimento)) throw new Error('Informe a data do atendimento.')
          const hojeSp = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10)
          if (dataAtendimento > hojeSp) throw new Error('A data do atendimento não pode ser no futuro.')
          if (body.declaracao !== true) throw new Error('Confirme a declaração de que o transporte levou e trouxe os itens corretamente.')
        }

        const lote = String(loteDe(row.get('lote')))
        const agora = new Date().toISOString()
        const dadosAntes = { lote, recebimento_data: row.get('recebimento_data') ?? '', recebimento_obs: row.get('recebimento_obs') ?? '' }
        const dadosDepois = desfazer
          ? { lote, recebimento_data: '', recebimento_obs: '' }
          : { lote, recebimento_data: dataAtendimento, recebimento_obs: String(body.observacao ?? '').trim() }
        row.set('recebimento_data', dadosDepois.recebimento_data)
        row.set('recebimento_obs', dadosDepois.recebimento_obs)
        row.set('recebimento_por', desfazer ? '' : autorNome)
        row.set('recebimento_em', desfazer ? '' : agora)
        await row.save()

        const historicoSheet = await getOrCreateSheet(doc, HISTORICO_SHEET, HISTORICO_COLUMNS)
        await historicoSheet.addRow({
          id: crypto.randomUUID(),
          resposta_id: row.get('resposta_id'),
          escola_id: row.get('escola_id'),
          escola_nome: row.get('escola_nome') ?? '',
          acao: 'recebimento',
          dados_antes: JSON.stringify(dadosAntes),
          dados_depois: JSON.stringify(dadosDepois),
          autor_id: user.id,
          autor_nome: autorNome,
          data_hora: agora,
        })
        return ok(corsHeaders, { success: true })
      }

      // A escola responde por si, dentro do prazo. O regional_admin pode
      // responder por qualquer escola (body.escola_id), mesmo fora do prazo —
      // autor fica registrado na resposta e no histórico.
      case 'salvar_resposta': {
        const peloRegional = p.role === 'regional_admin'
        if (!peloRegional && p.role !== 'school_manager') throw new Error('Seu perfil não pode preencher o levantamento.')
        const escolaId = String((peloRegional ? body.escola_id : p.school_id) ?? '')
        if (!escolaId) throw new Error(peloRegional ? 'Escola não informada.' : 'Usuário não está vinculado a uma escola.')

        if (!peloRegional) {
          const janela = await getJanelaAtual(doc)
          const statusJanela = janelaEstaAberta(janela)
          if (!statusJanela.aberta) throw new Error(statusJanela.motivo || 'Prazo de preenchimento encerrado.')
        }

        const camposNumericos = ['cja05_carteiras', 'cja05_cadeiras', 'cja06_carteiras', 'cja06_cadeiras']
        for (const campo of camposNumericos) {
          const v = Number(body[campo] ?? 0)
          if (!Number.isFinite(v) || v < 0) throw new Error('As quantidades informadas devem ser números válidos e não negativos.')
          if (peloRegional && !Number.isInteger(v)) throw new Error('As quantidades informadas devem ser números inteiros.')
        }

        // A resposta é sempre do ciclo vigente — as de ciclos anteriores não
        // são tocadas.
        const { atual: cicloAtual } = await getCiclos(doc)
        const sheet = await getOrCreateSheet(doc, RESPOSTAS_SHEET, RESPOSTAS_COLUMNS)
        const rows = await sheet.getRows()
        const existente = rows.find((r: any) => r.get('escola_id') === escolaId && cicloDe(r.get('ciclo')) === cicloAtual)
        const agora = new Date().toISOString()

        const novosValores = {
          cja05_carteiras: String(body.cja05_carteiras ?? 0),
          cja05_cadeiras: String(body.cja05_cadeiras ?? 0),
          cja06_carteiras: String(body.cja06_carteiras ?? 0),
          cja06_cadeiras: String(body.cja06_cadeiras ?? 0),
        }
        const dadosHistorico = { ...novosValores, ciclo: String(cicloAtual) }

        const historicoSheet = await getOrCreateSheet(doc, HISTORICO_SHEET, HISTORICO_COLUMNS)

        if (existente && existente.get('confirmado') === 'TRUE') {
          throw new Error('Esta resposta já foi confirmada pela escola e não pode mais ser alterada.')
        }

        if (peloRegional) {
          // A escola pode ter respondido enquanto o formulário estava aberto —
          // não sobrescreve uma resposta que o regional não viu.
          if (String(body.resposta_id ?? '') !== String(existente?.get('id') ?? '')) {
            throw new Error('A resposta desta escola mudou desde que você abriu o formulário. Atualize a página e confira antes de salvar.')
          }
          if (existente) {
            const { rows: atendRows } = await getAtendimentos(doc)
            const daResposta = atendRows.filter((r: any) => r.get('resposta_id') === existente.get('id'))
            for (const campo of CAMPOS_QTD) {
              const atendido = daResposta.reduce((acc: number, r: any) => acc + qtdAtendidaRow(r, campo), 0)
              if (Number(body[campo] ?? 0) < atendido) {
                throw new Error(`${ROTULO_QTD[campo]}: já há ${atendido} em atendimento nos lotes — a quantidade não pode ser menor.`)
              }
            }
          }
        }

        if (existente) {
          const dadosAntes = {
            cja05_carteiras: existente.get('cja05_carteiras') ?? '',
            cja05_cadeiras: existente.get('cja05_cadeiras') ?? '',
            cja06_carteiras: existente.get('cja06_carteiras') ?? '',
            cja06_cadeiras: existente.get('cja06_cadeiras') ?? '',
          }
          existente.set('cja05_carteiras', novosValores.cja05_carteiras)
          existente.set('cja05_cadeiras', novosValores.cja05_cadeiras)
          existente.set('cja06_carteiras', novosValores.cja06_carteiras)
          existente.set('cja06_cadeiras', novosValores.cja06_cadeiras)
          existente.set('data_ultima_edicao', agora)
          existente.set('editado_por_nome', autorNome)
          await existente.save()

          await historicoSheet.addRow({
            id: crypto.randomUUID(),
            resposta_id: existente.get('id'),
            escola_id: escolaId,
            escola_nome: existente.get('escola_nome') ?? '',
            acao: 'edicao',
            dados_antes: JSON.stringify({ ...dadosAntes, ciclo: String(cicloAtual) }),
            dados_depois: JSON.stringify(dadosHistorico),
            autor_id: user.id,
            autor_nome: autorNome,
            data_hora: agora,
          })
        } else {
          const { data: escola } = await supabase.from('schools').select('id, name, cie_code').eq('id', escolaId).single()
          if (peloRegional && !escola) throw new Error('Escola não encontrada.')
          const novaId = crypto.randomUUID()
          // Guarda o pendente do ciclo anterior no momento da resposta — é a
          // base de comparação entre os ciclos.
          const pendenteAnterior = cicloAtual > 1
            ? await calcularPendenteAnterior(doc, escolaId, cicloAtual)
            : null
          await sheet.addRow({
            id: novaId,
            escola_id: escolaId,
            escola_nome: escola?.name || '',
            cie_code: escola?.cie_code || '',
            ...novosValores,
            transporte: '',
            data_prevista_transporte: '',
            quantidade_viagens: '',
            respondente_id: user.id,
            respondente_nome: autorNome,
            data_resposta: agora,
            data_ultima_edicao: agora,
            editado_por_nome: autorNome,
            ciclo: String(cicloAtual),
            pendente_anterior: pendenteAnterior ? JSON.stringify(pendenteAnterior) : '',
          })

          await historicoSheet.addRow({
            id: crypto.randomUUID(),
            resposta_id: novaId,
            escola_id: escolaId,
            escola_nome: escola?.name || '',
            acao: 'criacao',
            dados_antes: '',
            dados_depois: JSON.stringify(dadosHistorico),
            autor_id: user.id,
            autor_nome: autorNome,
            data_hora: agora,
          })
        }

        return ok(corsHeaders, { success: true })
      }

      case 'confirmar_resposta': {
        if (p.role !== 'school_manager') throw new Error('Apenas escolas podem confirmar a resposta.')
        if (!p.school_id) throw new Error('Usuário não está vinculado a uma escola.')
        if (!body.termo_texto) throw new Error('Texto do termo de conferência não informado.')

        const { atual: cicloAtual } = await getCiclos(doc)
        const sheet = await getOrCreateSheet(doc, RESPOSTAS_SHEET, RESPOSTAS_COLUMNS)
        const rows = await sheet.getRows()
        const row = rows.find((r: any) => r.get('escola_id') === String(p.school_id) && cicloDe(r.get('ciclo')) === cicloAtual)
        if (!row) throw new Error('Preencha e salve as quantidades antes de confirmar.')
        if (row.get('confirmado') === 'TRUE') throw new Error('Esta resposta já foi confirmada.')

        const agora = new Date().toISOString()
        row.set('confirmado', 'TRUE')
        row.set('confirmado_por', autorNome)
        row.set('confirmado_em', agora)
        row.set('termo_texto', String(body.termo_texto))
        await row.save()

        const historicoSheet = await getOrCreateSheet(doc, HISTORICO_SHEET, HISTORICO_COLUMNS)
        await historicoSheet.addRow({
          id: crypto.randomUUID(),
          resposta_id: row.get('id'),
          escola_id: String(p.school_id),
          escola_nome: row.get('escola_nome') ?? '',
          acao: 'confirmacao',
          dados_antes: '',
          dados_depois: JSON.stringify({ confirmado: 'TRUE', ciclo: String(cicloAtual) }),
          autor_id: user.id,
          autor_nome: autorNome,
          data_hora: agora,
        })

        return ok(corsHeaders, { success: true })
      }

      // Logística de transporte de um atendimento (escola × lote).
      case 'atualizar_logistica': {
        exigirRegionalAdmin(p)
        if (!body.atendimento_id) throw new Error('Atendimento não informado.')
        const { rows } = await getAtendimentos(doc)
        const row = rows.find((r: any) => r.get('id') === String(body.atendimento_id))
        if (!row || row.get('atendimento') !== 'ATENDIDA') throw new Error('Atendimento não encontrado.')

        const lote = String(loteDe(row.get('lote')))
        const dadosAntes = {
          lote,
          transporte: row.get('transporte') ?? '',
          data_prevista_transporte: row.get('data_prevista_transporte') ?? '',
          quantidade_viagens: row.get('quantidade_viagens') ?? '',
        }
        const dadosDepois = {
          lote,
          transporte: body.transporte === true || body.transporte === 'SIM' ? 'SIM' : 'NAO',
          data_prevista_transporte: String(body.data_prevista_transporte || ''),
          quantidade_viagens: String(body.quantidade_viagens || ''),
        }
        const agora = new Date().toISOString()

        row.set('transporte', dadosDepois.transporte)
        row.set('data_prevista_transporte', dadosDepois.data_prevista_transporte)
        row.set('quantidade_viagens', dadosDepois.quantidade_viagens)
        row.set('logistica_atualizada_por', autorNome)
        row.set('logistica_atualizada_em', agora)
        await row.save()

        const historicoSheet = await getOrCreateSheet(doc, HISTORICO_SHEET, HISTORICO_COLUMNS)
        await historicoSheet.addRow({
          id: crypto.randomUUID(),
          resposta_id: row.get('resposta_id'),
          escola_id: row.get('escola_id'),
          escola_nome: row.get('escola_nome') ?? '',
          acao: 'logistica',
          dados_antes: JSON.stringify(dadosAntes),
          dados_depois: JSON.stringify(dadosDepois),
          autor_id: user.id,
          autor_nome: autorNome,
          data_hora: agora,
        })

        return ok(corsHeaders, { success: true })
      }

      // Decisão da Regional, por lote, sobre o que a FUNAP vai atender de cada
      // escola: ATENDIDA | NAO_ATENDIDA | '' (vazio = volta a "a decidir").
      // Motivo obrigatório quando não atendida. Quando atendida, informa a
      // quantidade por item — até o que falta atender (solicitado − atendido
      // nos outros lotes) e dentro do saldo do lote.
      case 'definir_atendimento': {
        exigirRegionalAdmin(p)
        if (!body.id) throw new Error('Resposta não informada.')
        const lote = loteDe(body.lote)
        const atendimento = String(body.atendimento ?? '')
        if (!['ATENDIDA', 'NAO_ATENDIDA', ''].includes(atendimento)) throw new Error('Situação de atendimento inválida.')
        const motivo = atendimento ? String(body.motivo ?? '').trim() : ''
        if (atendimento === 'NAO_ATENDIDA' && !motivo) throw new Error('Informe o motivo do não atendimento.')

        const { porLote, ultimoLote, cicloDoLote } = await getCapacidades(doc)
        if (lote > ultimoLote) throw new Error(`O Lote ${lote} ainda não foi aberto — cadastre a capacidade dele.`)

        const respostasSheet = await getOrCreateSheet(doc, RESPOSTAS_SHEET, RESPOSTAS_COLUMNS)
        const resposta = (await respostasSheet.getRows()).find((r: any) => r.get('id') === String(body.id))
        if (!resposta) throw new Error('Resposta não encontrada.')
        // Cada lote atende as respostas do ciclo em que foi aberto.
        if (cicloDe(resposta.get('ciclo')) !== cicloDoLote(lote)) {
          throw new Error(`O Lote ${lote} pertence ao Ciclo ${cicloDoLote(lote)}; esta resposta é do Ciclo ${cicloDe(resposta.get('ciclo'))}.`)
        }

        const { sheet, rows } = await getAtendimentos(doc)
        const daEscola = (r: any) => r.get('resposta_id') === String(body.id)
        const doLote = (r: any) => loteDe(r.get('lote')) === lote
        const existente = rows.find((r: any) => daEscola(r) && doLote(r))
        if (existente?.get('recebimento_data')) {
          throw new Error('A escola já confirmou o recebimento deste atendimento — desfaça a confirmação antes de alterar.')
        }

        const quantidades: Record<string, string> = {}
        for (const campo of CAMPOS_QTD) {
          const colAtend = `atend_${campo}`
          if (atendimento !== 'ATENDIDA') { quantidades[colAtend] = ''; continue }
          const v = Number(body.quantidades?.[campo] ?? 0)
          const outrosLotes = rows.filter((r: any) => daEscola(r) && !doLote(r)).reduce((acc: number, r: any) => acc + qtdAtendidaRow(r, campo), 0)
          const restante = Number(resposta.get(campo) || 0) - outrosLotes
          if (!Number.isInteger(v) || v < 0) throw new Error('As quantidades atendidas devem ser números inteiros não negativos.')
          if (v > restante) {
            throw new Error(`${ROTULO_QTD[campo]}: só faltam ${Math.max(0, restante)} para esta escola (solicitado menos o já atendido em outros lotes).`)
          }
          quantidades[colAtend] = String(v)
        }
        if (atendimento === 'ATENDIDA' && Object.values(quantidades).every(v => Number(v) === 0)) {
          throw new Error('Informe ao menos um item a ser atendido (ou marque como não atendida).')
        }

        // Não deixa passar do saldo do lote (se a capacidade dele foi cadastrada):
        // soma o já atendido nas outras escolas do lote + o desta.
        const capacidade = porLote[String(lote)]
        if (atendimento === 'ATENDIDA' && capacidade) {
          for (const campo of CAMPOS_QTD) {
            const outras = rows.filter((r: any) => doLote(r) && !daEscola(r)).reduce((acc: number, r: any) => acc + qtdAtendidaRow(r, campo), 0)
            const saldo = Number(capacidade[campo] || 0) - outras
            if (Number(quantidades[`atend_${campo}`]) > saldo) {
              throw new Error(`Saldo do Lote ${lote} insuficiente em ${ROTULO_QTD[campo]}: disponível ${Math.max(0, saldo)}.`)
            }
          }
        }

        const dadosAntes: Record<string, string> = {
          lote: String(lote),
          atendimento: existente?.get('atendimento') ?? '',
          atendimento_motivo: existente?.get('atendimento_motivo') ?? '',
        }
        for (const campo of CAMPOS_QTD) dadosAntes[`atend_${campo}`] = existente?.get(`atend_${campo}`) ?? ''
        const dadosDepois = { lote: String(lote), atendimento, atendimento_motivo: motivo, ...quantidades }
        const agora = new Date().toISOString()
        const valores = {
          atendimento,
          atendimento_motivo: motivo,
          ...quantidades,
          atendimento_por: atendimento ? autorNome : '',
          atendimento_em: atendimento ? agora : '',
        }

        if (existente) {
          for (const [col, v] of Object.entries(valores)) existente.set(col, v)
          await existente.save()
        } else if (atendimento) {
          await sheet.addRow({
            id: crypto.randomUUID(),
            resposta_id: resposta.get('id'),
            escola_id: resposta.get('escola_id'),
            escola_nome: resposta.get('escola_nome') ?? '',
            lote: String(lote),
            ...valores,
          })
        }

        const historicoSheet = await getOrCreateSheet(doc, HISTORICO_SHEET, HISTORICO_COLUMNS)
        await historicoSheet.addRow({
          id: crypto.randomUUID(),
          resposta_id: resposta.get('id'),
          escola_id: resposta.get('escola_id'),
          escola_nome: resposta.get('escola_nome') ?? '',
          acao: 'atendimento',
          dados_antes: JSON.stringify(dadosAntes),
          dados_depois: JSON.stringify(dadosDepois),
          autor_id: user.id,
          autor_nome: autorNome,
          data_hora: agora,
        })

        return ok(corsHeaders, { success: true })
      }

      // Registra quando o atendimento (escola × lote) foi enviado à SECOMSE para
      // contratar o transporte. enviado_em vazio = desfaz (ainda não enviado).
      case 'definir_envio_secomse': {
        exigirRegionalAdmin(p)
        if (!body.atendimento_id) throw new Error('Atendimento não informado.')
        const enviadoEm = String(body.enviado_em ?? '')
        if (enviadoEm && isNaN(new Date(enviadoEm).getTime())) throw new Error('Data/hora de envio inválida.')

        const { rows } = await getAtendimentos(doc)
        const row = rows.find((r: any) => r.get('id') === String(body.atendimento_id))
        if (!row || row.get('atendimento') !== 'ATENDIDA') throw new Error('Atendimento não encontrado.')

        const lote = String(loteDe(row.get('lote')))
        const dadosAntes = { lote, secomse_enviado_em: row.get('secomse_enviado_em') ?? '' }
        const dadosDepois = { lote, secomse_enviado_em: enviadoEm }
        row.set('secomse_enviado_em', enviadoEm)
        row.set('secomse_registrado_por', enviadoEm ? autorNome : '')
        await row.save()

        const historicoSheet = await getOrCreateSheet(doc, HISTORICO_SHEET, HISTORICO_COLUMNS)
        await historicoSheet.addRow({
          id: crypto.randomUUID(),
          resposta_id: row.get('resposta_id'),
          escola_id: row.get('escola_id'),
          escola_nome: row.get('escola_nome') ?? '',
          acao: 'secomse',
          dados_antes: JSON.stringify(dadosAntes),
          dados_depois: JSON.stringify(dadosDepois),
          autor_id: user.id,
          autor_nome: autorNome,
          data_hora: new Date().toISOString(),
        })

        return ok(corsHeaders, { success: true })
      }

      case 'listar_historico': {
        const sheet = await getOrCreateSheet(doc, HISTORICO_SHEET, HISTORICO_COLUMNS)
        const rows = await sheet.getRows()
        let historico = rows.map((r: any) => rowToObject(r, HISTORICO_COLUMNS))
        if (p.role === 'school_manager') {
          historico = historico.filter((h: any) => h.escola_id === p.school_id)
        } else if (body.escola_id) {
          historico = historico.filter((h: any) => h.escola_id === String(body.escola_id))
        }
        historico.sort((a: any, b: any) => new Date(a.data_hora).getTime() - new Date(b.data_hora).getTime())
        return ok(corsHeaders, historico)
      }

      // O ID da planilha (SHEET_ID) fica só nos secrets do servidor — nunca é
      // embutido no bundle do frontend (ao contrário de variáveis VITE_*, que
      // ficam expostas no JS compilado). Só o link final é devolvido, e só
      // para regional_admin autenticado.
      case 'obter_link_planilha': {
        exigirRegionalAdmin(p)
        return ok(corsHeaders, { url: `https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit` })
      }

      default:
        throw new Error(`Ação "${action}" desconhecida.`)
    }
  } catch (error) {
    let message = error instanceof Error ? error.message : 'Erro desconhecido'
    console.error('[reforma-funap]', message)

    if (message.includes('[429]') || message.toLowerCase().includes('quota exceeded')) {
      cachedDoc = null
      message = 'Muitas ações em pouco tempo. Aguarde alguns segundos e tente novamente.'
    }

    return new Response(JSON.stringify({ error: message }), {
      headers: { ...getCorsHeaders(req.headers.get('origin')), 'Content-Type': 'application/json' },
      status: 400,
    })
  }
})

function ok(headers: Record<string, string>, data: unknown) {
  return new Response(JSON.stringify(data), {
    headers: { ...headers, 'Content-Type': 'application/json' },
    status: 200,
  })
}
