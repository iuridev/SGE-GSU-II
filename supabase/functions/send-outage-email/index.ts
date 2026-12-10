import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.7'
import { getCorsHeaders } from '../_shared/cors.ts'

serve(async (req: Request) => {
  const corsHeaders = getCorsHeaders(req.headers.get('origin'))
  // Trata requisições de pre-flight do CORS
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  try {
    const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY')
    const SUPABASE_URL = Deno.env.get('SUPABASE_URL')
    const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
    const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')

    if (!RESEND_API_KEY || !SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !SUPABASE_ANON_KEY) {
      throw new Error("Secrets do Supabase não configurados.")
    }

    // Valida que o chamador é um usuário autenticado
    const authHeader = req.headers.get('Authorization')
    if (!authHeader) throw new Error('Não autorizado.')

    const supabaseClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: authHeader } }
    })
    const { data: { user }, error: authError } = await supabaseClient.auth.getUser()
    if (authError || !user) throw new Error('Token inválido ou expirado.')

    const escapeHtml = (v: unknown): string => {
      if (v === null || v === undefined) return ''
      return String(v)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;')
    }

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
    const body = await req.json()
    const { type, schoolName, data, userName } = body
    const normalizedType = type?.toUpperCase()

    let subject = ""
    let htmlContent = ""
    let recipients = ['gsu.seom@educacao.sp.gov.br', 'gsu.sefisc@educacao.sp.gov.br'] // Destinatário padrão

    const now = new Date();
    // Ajuste manual: Londres (UTC) para Brasília (-3h) e soma 24h para amanhã
    const tomorrow = new Date(now.getTime() - (3 * 3600000) + (24 * 3600000));
    const year = tomorrow.getUTCFullYear();
    const month = String(tomorrow.getUTCMonth() + 1).padStart(2, '0');
    const day = String(tomorrow.getUTCDate()).padStart(2, '0');
    const tomorrowStr = `${year}-${month}-${day}`; 
    const displayDate = `${day}/${month}/${year}`;

    // --- LÓGICA 1: AGENDAMENTO AUTOMÁTICO DE CARROS ---
    if (normalizedType === 'CAR_SCHEDULE_AUTO') {
      const { data: schedules } = await supabase.from('car_schedules').select('*').eq('service_date', tomorrowStr);
      
      if (!schedules || schedules.length === 0) {
        return new Response(JSON.stringify({ success: true, message: `Sem carros para ${displayDate}.` }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 });
      }

      const aprovados = schedules.filter(s => s.status?.toUpperCase().includes('APROVADO') || s.status?.toUpperCase() === 'OK').map(s => s.requester_name);
      const aguardando = schedules.filter(s => !s.status?.toUpperCase().includes('APROVADO') && s.status?.toUpperCase() !== 'OK').map(s => s.requester_name);

      subject = `🚗 FROTA: Agendamentos para ${displayDate}`;
      htmlContent = `<div style="font-family: sans-serif; padding: 20px; color: #1e293b;">
        <h2>Frota Regional - ${displayDate}</h2>
        ${aprovados.length > 0 ? `<div style="padding: 15px; background: #ecfdf5; border-radius: 10px; border: 1px solid #a7f3d0; margin-bottom: 10px;"><p><b>✅ APROVADOS:</b></p><ul>${aprovados.map(n => `<li>${escapeHtml(n)}</li>`).join('')}</ul></div>` : ''}
        ${aguardando.length > 0 ? `<div style="padding: 15px; background: #fffbeb; border-radius: 10px; border: 1px solid #fde68a;"><p><b>⏳ AGUARDANDO:</b></p><ul>${aguardando.map(n => `<li>${escapeHtml(n)}</li>`).join('')}</ul></div>` : ''}
      </div>`;
    } 

    // --- LÓGICA 2: AGENDAMENTO AUTOMÁTICO DE AMBIENTES (DESATIVADO) ---
    else if (normalizedType === 'ROOM_SCHEDULE_AUTO') {
      return new Response(JSON.stringify({ success: true, message: 'E-mail de ambientes desativado.' }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 });
      recipients = ['gsu.seom@educacao.sp.gov.br', 'gsu.sefisc@educacao.sp.gov.br'];
      
      // Busca reservas onde amanhã está entre a data de início e a data de fim
      const { data: rooms, error: roomError } = await supabase
        .from('room_schedules')
        .select('*')
        .lte('start_date', tomorrowStr)
        .gte('end_date', tomorrowStr);

      if (roomError) throw new Error(`Erro no banco: ${roomError.message}`);

      if (!rooms || rooms.length === 0) {
        return new Response(JSON.stringify({ success: true, message: `Sem ambientes reservados para ${displayDate}.` }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 });
      }

      const ativos = rooms.filter(r => r.status?.toUpperCase().includes('APROVADO') || r.status?.toUpperCase() === 'SIM');

      if (ativos.length === 0) {
        return new Response(JSON.stringify({ success: true, message: `Existem reservas para ${displayDate}, mas nenhuma aprovada ainda.` }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 });
      }

      subject = `🏢 AMBIENTES: Reservas para ${displayDate}`;
      htmlContent = `
        <div style="font-family: sans-serif; padding: 20px; color: #1e293b;">
          <h2 style="color: #4f46e5;">Ocupação de Ambientes - ${displayDate}</h2>
          <p style="font-size: 14px; color: #64748b;">Segue a lista de ambientes reservados na Regional para amanhã:</p>
          <div style="margin-top: 20px;">
            ${ativos.map(r => `
              <div style="padding: 15px; border: 1px solid #e2e8f0; border-radius: 12px; margin-bottom: 10px; background: #f8fafc;">
                <p style="margin: 0; font-size: 11px; font-weight: 800; color: #6366f1; text-transform: uppercase;">LOCAL: ${escapeHtml(r.room_name)}</p>
                <p style="margin: 5px 0 0; font-size: 16px; font-weight: 900; color: #1e293b;">${escapeHtml(r.start_time)} às ${escapeHtml(r.end_time)}</p>
                <p style="margin: 5px 0 0; font-size: 10px; color: #94a3b8;">Período: ${escapeHtml(r.start_date.split('-').reverse().join('/'))} até ${escapeHtml(r.end_date.split('-').reverse().join('/'))}</p>
              </div>
            `).join('')}
          </div>
          <p style="margin-top: 30px; font-size: 10px; color: #94a3b8; text-align: center;">SGE-GSU INTELLIGENCE II</p>
        </div>
      `;
    }

    // --- FALLBACK PARA ALERTAS (PIPA/ENERGIA) ---
    else if (normalizedType === 'WATER_TRUCK' || normalizedType === 'POWER_OUTAGE') {
      subject = normalizedType === 'WATER_TRUCK' ? `💧 PIPA: ${schoolName}` : `⚠️ ENERGIA: ${schoolName}`;
      const contato = data?.contato
      const contatoHtml = contato
        ? `<div style="padding: 15px; background: #f1f5f9; border-radius: 10px; border: 1px solid #cbd5e1; margin-bottom: 15px;">
            <p style="margin: 0 0 8px; font-size: 11px; font-weight: 800; color: #475569; text-transform: uppercase;">Contato do solicitante na escola</p>
            <p style="margin: 0;"><b>Nome:</b> ${escapeHtml(contato.nome)}</p>
            <p style="margin: 5px 0 0;"><b>Cargo/Função:</b> ${escapeHtml(contato.cargo)}</p>
            <p style="margin: 5px 0 0;"><b>Telefone:</b> ${escapeHtml(contato.telefone)}</p>
          </div>`
        : ''
      htmlContent = `<div style="font-family: sans-serif; padding: 20px;"><h3>Solicitante: ${escapeHtml(userName)}</h3>${contatoHtml}<pre>${escapeHtml(data?.notes)}</pre></div>`;
    }

    // --- AVALIAÇÃO DE SATISFAÇÃO BAIXA (Fiscalização de Terceirizados) ---
    else if (normalizedType === 'LOW_SATISFACTION_RATING') {
      subject = `⚠️ AVALIAÇÃO BAIXA (nota ${escapeHtml(data?.nota)}): ${schoolName}`;
      htmlContent = `<div style="font-family: sans-serif; padding: 20px; color: #1e293b;">
        <h2 style="color: #dc2626;">Avaliação de satisfação baixa</h2>
        <div style="padding: 15px; background: #fef2f2; border-radius: 10px; border: 1px solid #fecaca; margin-bottom: 10px;">
          <p style="margin: 0;"><b>Escola:</b> ${escapeHtml(schoolName)}</p>
          <p style="margin: 5px 0 0;"><b>Serviço:</b> ${escapeHtml(data?.serviceTypeNome)}</p>
          <p style="margin: 5px 0 0;"><b>Nota:</b> ${escapeHtml(data?.nota)}/10</p>
          <p style="margin: 5px 0 0;"><b>Registrado por:</b> ${escapeHtml(userName)}</p>
        </div>
        ${data?.comentario ? `<p><b>Comentário:</b></p><pre style="white-space: pre-wrap; font-family: sans-serif;">${escapeHtml(data.comentario)}</pre>` : ''}
      </div>`;
    }

    // --- NOVA SOLICITAÇÃO DE AGENDAMENTO VIA TEAMS ---
    // Lê a solicitação com o token de quem chamou (RLS): só dispara para quem
    // enxerga o registro. Destinatário = e-mail do setor escolhido pela escola.
    else if (normalizedType === 'TEAMS_AGENDAMENTO') {
      const { data: ag, error: agErr } = await supabaseClient
        .from('teams_agendamentos')
        .select('setor, inicio, fim, assunto, contato_nome, contato_telefone, solicitante_nome, schools(name)')
        .eq('id', String(data?.agendamentoId || ''))
        .maybeSingle()
      if (agErr || !ag) throw new Error('Solicitação de agendamento não encontrada.')
      const emailsSetor: Record<string, string> = {
        SEOM: 'gsu.seom@educacao.sp.gov.br',
        SEFISC: 'gsu.sefisc@educacao.sp.gov.br',
      }
      recipients = [emailsSetor[ag.setor] || emailsSetor.SEOM]
      const fmt = (iso: string, opts: Intl.DateTimeFormatOptions) =>
        new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', ...opts })
      const dia = fmt(ag.inicio, { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' })
      const hIni = fmt(ag.inicio, { hour: '2-digit', minute: '2-digit' })
      const hFim = fmt(ag.fim, { hour: '2-digit', minute: '2-digit' })
      const escola = (ag as any).schools?.name || 'Escola'
      subject = `📅 TEAMS ${ag.setor}: solicitação de ${escola} — ${fmt(ag.inicio, { day: '2-digit', month: '2-digit' })} ${hIni}`
      htmlContent = `<div style="font-family: sans-serif; padding: 20px; color: #1e293b;">
        <h2 style="color: #4f46e5;">Nova solicitação de atendimento via Teams — ${escapeHtml(ag.setor)}</h2>
        <div style="padding: 15px; background: #eef2ff; border-radius: 10px; border: 1px solid #c7d2fe; margin-bottom: 15px;">
          <p style="margin: 0;"><b>Escola:</b> ${escapeHtml(escola)}</p>
          <p style="margin: 5px 0 0;"><b>Horário solicitado:</b> ${escapeHtml(dia)}, ${escapeHtml(hIni)} – ${escapeHtml(hFim)}</p>
          <p style="margin: 5px 0 0;"><b>Participante:</b> ${escapeHtml(ag.contato_nome)}</p>
          <p style="margin: 5px 0 0;"><b>Telefone:</b> ${escapeHtml(ag.contato_telefone)}</p>
          <p style="margin: 5px 0 0;"><b>Solicitado por:</b> ${escapeHtml(ag.solicitante_nome)}</p>
        </div>
        <p><b>Assunto:</b></p>
        <pre style="white-space: pre-wrap; font-family: sans-serif;">${escapeHtml(ag.assunto)}</pre>
        <p style="font-size: 13px; color: #64748b;">Para deferir, indeferir ou remarcar, acesse o SGE-GSU › Atendimento › Agendamento Teams (SEOM/SEFISC).</p>
      </div>`;
    }

    else {
      throw new Error('Tipo de e-mail não suportado.')
    }

    // DISPARO
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${RESEND_API_KEY}` },
      body: JSON.stringify({
        from: 'SGE-GSU <notificacoes@gse.ia.br>',
        to: recipients,
        subject: subject,
        html: htmlContent,
      }),
    });

    const resData = await res.json();
    if (!res.ok) throw new Error(`Erro Resend: ${resData.message}`);

    return new Response(JSON.stringify({ success: true, id: resData.id }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 200,
    });

  } catch (error: any) {
    return new Response(JSON.stringify({ error: error.message }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 });
  }
})