import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { getCorsHeaders } from '../_shared/cors.ts'

// Baixa a planilha mensal de fiscalização a partir do link do Google Drive /
// Planilhas que o chefe da SEFISC cola na página. O navegador não consegue
// baixar direto do Drive (CORS), então a função faz o download e devolve o
// arquivo em base64; a leitura do .xlsx acontece no front (SheetJS).
//
// Segurança: verify_jwt padrão + checagem de perfil regional_admin, e só
// aceita IDs de arquivo do Google (monta a URL aqui, nunca usa a URL do
// usuário diretamente) — não serve como proxy genérico.

const MAX_BYTES = 10 * 1024 * 1024
const PERFIS_PERMITIDOS = ['regional_admin', 'manage_admin', 'admin']

function extrairIdArquivo(url: string): string | null {
  let u: URL
  try { u = new URL(url.trim()) } catch { return null }
  if (!['docs.google.com', 'drive.google.com'].includes(u.hostname)) return null
  const porCaminho = u.pathname.match(/\/d\/([A-Za-z0-9_-]{10,})/)
  if (porCaminho) return porCaminho[1]
  const porParam = u.searchParams.get('id')
  if (porParam && /^[A-Za-z0-9_-]{10,}$/.test(porParam)) return porParam
  return null
}

function ehZip(bytes: Uint8Array) {
  // .xlsx é um zip: começa com "PK\x03\x04"
  return bytes.length > 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04
}

async function baixar(url: string): Promise<Uint8Array | null> {
  const resp = await fetch(url, { redirect: 'follow' })
  if (!resp.ok) return null
  const buf = new Uint8Array(await resp.arrayBuffer())
  if (buf.length > MAX_BYTES) throw new Error('Arquivo maior que 10 MB.')
  return ehZip(buf) ? buf : null
}

function paraBase64(bytes: Uint8Array) {
  let bin = ''
  const passo = 0x8000
  for (let i = 0; i < bytes.length; i += passo) {
    bin += String.fromCharCode(...bytes.subarray(i, i + passo))
  }
  return btoa(bin)
}

Deno.serve(async (req) => {
  const cors = getCorsHeaders(req.headers.get('origin'))
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

  try {
    const authHeader = req.headers.get('Authorization') ?? ''
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_ANON_KEY') ?? '',
      { global: { headers: { Authorization: authHeader } } },
    )
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return json({ error: 'Não autenticado.' }, 401)
    const { data: perfil } = await supabase.from('profiles').select('role').eq('id', user.id).single()
    if (!perfil || !PERFIS_PERMITIDOS.includes(String(perfil.role))) {
      return json({ error: 'Acesso restrito à administração regional.' }, 403)
    }

    const { url } = await req.json().catch(() => ({ url: '' }))
    const id = extrairIdArquivo(String(url ?? ''))
    if (!id) return json({ error: 'Link inválido. Use o link de compartilhamento do Google Drive/Planilhas.' }, 400)

    // .xlsx guardado no Drive → download direto; planilha nativa do Google
    // Planilhas → exportação como .xlsx. Tenta os dois.
    const bytes =
      (await baixar(`https://drive.google.com/uc?export=download&id=${id}`)) ??
      (await baixar(`https://docs.google.com/spreadsheets/d/${id}/export?format=xlsx`))

    if (!bytes) {
      return json({
        error: 'Não foi possível baixar a planilha. Verifique se o compartilhamento está como "Qualquer pessoa com o link" ou envie o arquivo .xlsx.',
      }, 422)
    }

    return json({ base64: paraBase64(bytes), tamanho: bytes.length })
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500)
  }
})
