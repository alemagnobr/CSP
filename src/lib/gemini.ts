/**
 * Fecha automaticamente quaisquer tags HTML abertas (<div>, <ul>, <li>, <strong>, etc.)
 * caso a resposta da IA termine incompleta ou truncada.
 */
export function repairIncompleteHtml(html: string): string {
  if (!html || !html.trim()) return html;
  let fixed = html.trim();

  const openDivs = (fixed.match(/<div(\s+[^>]*)?>/gi) || []).length;
  const closeDivs = (fixed.match(/<\/div>/gi) || []).length;

  const openLis = (fixed.match(/<li(\s+[^>]*)?>/gi) || []).length;
  const closeLis = (fixed.match(/<\/li>/gi) || []).length;
  if (openLis > closeLis) {
    fixed += '</li>'.repeat(openLis - closeLis);
  }

  const openUls = (fixed.match(/<ul(\s+[^>]*)?>/gi) || []).length;
  const closeUls = (fixed.match(/<\/ul>/gi) || []).length;
  if (openUls > closeUls) {
    fixed += '</ul>'.repeat(openUls - closeUls);
  }

  if (openDivs > closeDivs) {
    fixed += '</div>'.repeat(openDivs - closeDivs);
  }

  return fixed;
}

async function fetchOpenRouter(
  apiKey: string,
  model: string,
  messages: any[],
  extraBody: Record<string, any> = {}
): Promise<any> {
  const cleanApiKey = (apiKey || '')
    .trim()
    .replace(/^["']|["']$/g, '')
    .replace(/^Bearer\s+/i, '')
    .trim();

  if (!cleanApiKey) {
    throw new Error('OpenRouter API Error: Missing Authentication header');
  }

  const payload = {
    model: model,
    messages: messages,
    ...extraBody
  };

  const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${cleanApiKey}`,
      'HTTP-Referer': 'https://ai.studio.google.com/',
      'X-Title': 'SLA Tracker AI'
    },
    body: JSON.stringify(payload)
  });

  if (!res.ok) {
    let errorText = '';
    try {
      const errorData = await res.json();
      errorText = errorData.error?.message || res.statusText;
    } catch (e) {
      errorText = res.statusText;
    }

    if (errorText.includes('use this slug instead:')) {
      const match = errorText.match(/use this slug instead:\s*([a-zA-Z0-9\-\/_.:]+)/);
      if (match && match[1]) {
        const fallbackModel = match[1].trim();
        console.warn(`Retrying OpenRouter with suggested model slug: ${fallbackModel}`);

        const retryPayload = {
          ...payload,
          model: fallbackModel
        };

        const retryRes = await fetch('https://openrouter.ai/api/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${cleanApiKey}`,
            'HTTP-Referer': 'https://ai.studio.google.com/',
            'X-Title': 'SLA Tracker AI'
          },
          body: JSON.stringify(retryPayload)
        });

        if (retryRes.ok) {
          return await retryRes.json();
        } else {
          let retryErrorText = '';
          try {
            const retryErrorData = await retryRes.json();
            retryErrorText = retryErrorData.error?.message || retryRes.statusText;
          } catch (e) {
            retryErrorText = retryRes.statusText;
          }
          throw new Error(`OpenRouter API Error (Retry failed): ${retryErrorText}`);
        }
      }
    }

    throw new Error(`OpenRouter API Error: ${errorText}`);
  }

  return await res.json();
}

async function postToServerApi<T>(endpoint: string, body: any): Promise<T> {
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  const contentType = res.headers.get('content-type') || '';
  if (!res.ok) {
    if (contentType.includes('application/json')) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || `Erro HTTP ${res.status}${res.statusText ? ` (${res.statusText})` : ''}`);
    }
    if (res.status === 404 || res.status === 405) {
      throw new Error(
        `Endpoint do servidor indisponível neste endereço (HTTP ${res.status}). Se você estiver acessando pelo GitHub Pages, utilize a URL do servidor no AI Studio/Cloud Run ou selecione o provedor OpenRouter nas Configurações.`
      );
    }
    throw new Error(`Falha na requisição ao servidor (HTTP ${res.status}${res.statusText ? ` - ${res.statusText}` : ''}).`);
  }

  return await res.json();
}

export const generateTicketStructure = async (
  apiKey: string,
  provider: 'gemini' | 'openrouter',
  data: any
) => {
  if (provider !== 'openrouter') {
    const response = await postToServerApi<{ result: string }>('/api/structure-ticket', data);
    return (response.result || '').trim();
  }

  const { description, procedures, verifications, problemSolved, clientValidated, isEscalated, escalationDetails, isFormatMicro, formatMicroDetails, aiGuidelines } = data;

  let guidelinesContext = '';
  if (aiGuidelines && aiGuidelines.length > 0) {
    const guidelinesList = aiGuidelines.map((g: string) => `- ${g}`).join('\n');
    guidelinesContext = `\n\nDiretrizes a seguir:\n${guidelinesList}`;
  }

  let proceduresContext = '';
  if (procedures && procedures.length > 0) {
    const proceduresList = procedures.map((p: any) => `- ${p.name}: ${p.description}`).join('\n');
    proceduresContext += `\nAlém disso, os seguintes procedimentos técnicos foram executados com sucesso:\n${proceduresList}\nInclua menção direta a esses procedimentos nas ${isEscalated ? '"A tratativa"' : '"Ações realizadas"'}.`;
  }
  if (verifications && verifications.length > 0) {
    const verificationsList = verifications.map((v: any) => `- ${v.name}: ${v.description}`).join('\n');
    proceduresContext += `\nTambém foram realizadas as seguintes verificações com sucesso:\n${verificationsList}\nInclua menção a essas verificações nas ${isEscalated ? '"A tratativa"' : '"Ações realizadas"'}.`;
  }

  const validationSentences: string[] = [];
  if (problemSolved) {
    validationSentences.push('Problema solucionado.');
  }
  if (clientValidated) {
    validationSentences.push('Cliente validou o atendimento.');
  }
  const validationText = validationSentences.join(' ');

  let prompt = '';
  if (isEscalated) {
    const isAposentado = !!escalationDetails?.isAposentado;
    const isAberto = escalationDetails?.setorAbertoFechado === 'Aberto';
    const isFechado = escalationDetails?.setorAbertoFechado === 'Fechado';
    const isTele = escalationDetails?.local === 'Teletrabalho';
    const isSenado = escalationDetails?.local === 'Senado';
    const isExterno = escalationDetails?.local === 'Externo';

    const setorAbertoStr = `Setor:  (${isAberto ? 'x' : ' '}) Aberto   (${isFechado ? 'x' : ' '}) Fechado`;
    const localStr = `Local:  (${isTele ? 'x' : ' '}) Teletrabalho   (${isSenado ? 'x' : ' '}) Senado   (${isExterno ? 'x' : ' '}) Externo`;

    const localizacaoPrompt = isAposentado
      ? `Localização:
Cliente: Aposentado
Contato: ${escalationDetails?.contato || ''}`
      : `Localização:
Setor: ${escalationDetails?.setor || ''}
Edifício: ${escalationDetails?.edificio || ''}
Complemento: ${escalationDetails?.complemento || ''}
Ponto de referência: ${escalationDetails?.pontoReferencia || ''}
Contato: ${escalationDetails?.contato || ''}
${setorAbertoStr}
${localStr}`;

    prompt = `Você é um assistente técnico de TI e analista de suporte da Central de Atendimento do Senado Federal.
Sua tarefa é reestruturar o chamado técnico para ENCAMINHAMENTO PARA ATENDIMENTO ESPECIALIZADO em TEXTO PURO.
NÃO use nenhuma tag HTML (NÃO use <div>, <ul>, <li>, <p>, etc.).
NÃO use blocos markdown (não use \`\`\` nem asteriscos de negrito **).
Use estritamente texto puro e limpo.

ESTRUTURA OBRIGATÓRIA DA RESPOSTA:
A solicitação:
[Descrição concisa e objetiva da solicitação/problema, exemplo: Micro não liga]

A tratativa:
Após tratativas realizadas pelo analista de Nível 1, verificou-se a necessidade de atendimento especializado para solução do chamado.

${localizacaoPrompt}

REGRAS:
- Retorne EXCLUSIVAMENTE TEXTO PURO. Sem HTML e sem markdown.
- Em "A solicitação:", coloque apenas a descrição clara e concisa do problema.
- Em "A tratativa:", informe as tratativas de Nível 1 e o encaminhamento especializado. Se houver procedimentos informados, adicione-os sucintamente mantendo tom formal.
- Corrija erros gramaticais e mantenha tom técnico e direto.

RELATO DO ATENDIMENTO:
"${description}"
${proceduresContext}${guidelinesContext}
`;
  } else if (isFormatMicro) {
    const isLentidao = !!formatMicroDetails?.motivoLentidao || formatMicroDetails?.motivo === 'Lentidão';
    const isTrocaMicro = !!formatMicroDetails?.motivoTrocaMicro || formatMicroDetails?.motivo === 'Troca de micro';
    const isOutros = !!formatMicroDetails?.motivoOutrosCheck || formatMicroDetails?.motivo === 'Outros' || !!formatMicroDetails?.motivoOutros;
    const outrosComplemento = formatMicroDetails?.motivoOutros?.trim() ? `: ${formatMicroDetails.motivoOutros.trim()}` : '';

    const isChefeSim = formatMicroDetails?.autorizacaoChefe === 'Sim';
    const isChefeNao = formatMicroDetails?.autorizacaoChefe === 'Não';

    const isOutrosClientesSim = formatMicroDetails?.outrosClientes === 'Sim';
    const isOutrosClientesNao = formatMicroDetails?.outrosClientes === 'Não' || (!isOutrosClientesSim && formatMicroDetails?.outrosClientes);

    const isBackupSim = formatMicroDetails?.necessitaBackup === 'Sim';
    const isBackupNao = formatMicroDetails?.necessitaBackup === 'Não';

    const isAposentado = !!escalationDetails?.isAposentado;
    const isAberto = escalationDetails?.setorAbertoFechado === 'Aberto';
    const isFechado = escalationDetails?.setorAbertoFechado === 'Fechado';

    const isTele = escalationDetails?.local === 'Teletrabalho';
    const isSenado = escalationDetails?.local === 'Senado';
    const isExterno = escalationDetails?.local === 'Externo';

    const setorAbertoStr = `Setor aberto (${isAberto ? 'x' : ' '}) ou fechado (${isFechado ? 'x' : ' '}) `;
    const localStr = isExterno
      ? `Em teletrabalho ( ) ou no Senado ( ) ou Externo (x)`
      : `Em teletrabalho (${isTele ? 'x' : ' '}) ou no Senado (${isSenado ? 'x' : ' '})`;

    const localizacaoMicroPrompt = isAposentado
      ? `Localização
***********
Cliente: Aposentado
Contato: ${escalationDetails?.contato || ''}`
      : `Localização
***********
Setor: ${escalationDetails?.setor || ''}
Edifício: ${escalationDetails?.edificio || ''}
Complemento: ${escalationDetails?.complemento || ''}
Ponto de referência: ${escalationDetails?.pontoReferencia || ''}
Contato: ${escalationDetails?.contato || ''}
${setorAbertoStr}
${localStr}`;

    prompt = `Você é um assistente técnico de TI e analista de suporte da Central de Atendimento do Senado Federal.
Sua tarefa é reestruturar o chamado técnico para INSTALAÇÃO PADRÃO (FORMATAR MICRO) EXATAMENTE NO MODELO DE TEXTO PURO ABAIXO.
NÃO use nenhuma tag HTML (NÃO use <div>, <ul>, <li>, <p>, <br>, etc.).
NÃO use blocos markdown (não use \`\`\` nem asteriscos de negrito **).
Retorne EXCLUSIVAMENTE TEXTO PURO.

ESTRUTURA OBRIGATÓRIA DA RESPOSTA (SEJA FIEL AOS ESPAÇOS E PONTUAÇÃO):
Prezados,

A solicitação: [Resumo claro da solicitação, exemplo: Usuário solicita instalação padrão do equipamento. Sistema com erros graves]
A tratativa: Foi realizado o checklist de informações.

Motivo da solicitação:
(${isLentidao ? 'x' : ' '}) Lentidão
(${isTrocaMicro ? 'x' : ' '}) Troca de micro
(${isOutros ? 'x' : ' '}) Outros${outrosComplemento}

Autorização do chefe do setor:
(${isChefeSim ? 'x' : ' '}) Sim
(${isChefeNao ? 'x' : ' '}) Não

Outros clientes utilizam o micro:
(${isOutrosClientesSim ? 'x' : ' '}) Sim
(${isOutrosClientesNao ? 'x' : ' '}) Não

Necessita de backup:
(${isBackupSim ? 'x' : ' '}) Sim
(${isBackupNao ? 'x' : ' '}) Não

${localizacaoMicroPrompt}

REGRAS:
- Retorne EXCLUSIVAMENTE TEXTO PURO. Sem HTML e sem markdown.
- Em "A solicitação:", resuma a solicitação técnica de instalação padrão/formatação com base no relato.
- Em "A tratativa:", informe "Foi realizado o checklist de informações." e acrescente sucintamente testes prévios se tiverem sido executados.
- Preserve exatamente a estrutura do checklist com (x) ou ( ) conforme definido acima.
- Preserve exatamente a seção Localização e a linha com asteriscos ***********.

RELATO DO ATENDIMENTO:
"${description}"
${proceduresContext}${guidelinesContext}
`;
  } else {
    prompt = `Você é um assistente técnico de TI e analista de suporte.
Sua tarefa é reestruturar o relato do chamado técnico EXATAMENTE na estrutura de TEXTO PURO abaixo.
NÃO use nenhuma tag HTML (NÃO use <div>, <ul>, <li>, <p>, <br>, etc.).
NÃO use blocos markdown (não use \`\`\` nem asteriscos de negrito **).
Use estritamente texto puro e limpo.

ESTRUTURA OBRIGATÓRIA DA RESPOSTA:
Análise técnica:
[Relato claro, objetivo e profissional do problema informado pelo usuário]

Ações realizadas:
• [Primeira ação ou procedimento executado de forma concisa]
• [Segunda ação ou procedimento executado]
• [Demais ações executadas em tópicos bem organizados]

Resultado:
[Breve resumo da conclusão das tratativas]${validationText ? `\n\n${validationText}` : ''}

REGRAS:
- Retorne EXCLUSIVAMENTE TEXTO PURO. Sem HTML e sem formatação markdown.
- Nas "Ações realizadas", coloque as bolinhas em tópicos bem organizados ("• ") para cada procedimento/ação.
- Corrija erros gramaticais e mantenha tom técnico e direto.
- Não invente procedimentos que não foram informados nem no relato nem na lista de procedimentos.
- Não adicione saudações, introduções ou assinaturas ("Atenciosamente", "Obrigado", etc.).
${validationText ? `- Ao final da seção "Resultado:", inclua exatamente a frase: "${validationText}"` : ''}

RELATO DO ATENDIMENTO:
"${description}"
${proceduresContext}${guidelinesContext}
`;
  }

  const responseData = await fetchOpenRouter(
    apiKey,
    data.openRouterModel || 'openrouter/free',
    [{ role: 'user', content: prompt }],
    { max_tokens: 2048, temperature: 0.15 }
  );
  const content = responseData.choices?.[0]?.message?.content || '';
  return content.trim().replace(/^```[a-z]*\s*/i, '').replace(/```$/i, '').trim();
};

export const searchSolutions = async (apiKey: string, provider: 'gemini' | 'openrouter', data: any) => {
  if (provider !== 'openrouter') {
    const response = await postToServerApi<{ result: any }>('/api/search-solutions', data);
    return response.result || { faqs: [], orientations: [], technicalDoubts: [], informations: [], procedures: [], tickets: [] };
  }

  const { description, faqs, procedures, orientations, technicalDoubts, informations, tickets } = data;

  const prompt = `Você é um mecanismo inteligente de indexação e localização da base de conhecimento de suporte técnico.
IMPORTANTE: Você NÃO deve gerar textos, explicações, soluções ou inventar respostas. Sua ÚNICA função é apontar os links/IDs dos itens já cadastrados no aplicativo que possuem relação direta ou contextual com o problema relatado.

RELATO DO PROBLEMA / DEMANDA DO USUÁRIO:
"""
${description}
"""

ITENS CADASTRADOS NO APLICATIVO (BASE DE CONHECIMENTO):

1. FAQs (Perguntas Frequentes):
${JSON.stringify((faqs || []).map((f: any) => ({
  id: f.id,
  numero: f.faqNumber,
  titulo: f.name,
  assunto: f.subject,
  sistema: f.system,
  categoria: f.category,
  resumoTecnico: (f.technicalInfo || '').replace(/<[^>]+>/g, ' ').substring(0, 300),
  procedimento: (f.procedure || '').replace(/<[^>]+>/g, ' ').substring(0, 300)
})))}

2. Orientações Técnicas:
${JSON.stringify((orientations || []).map((o: any) => ({
  id: o.id,
  titulo: o.name,
  categoria: o.category,
  descricao: (o.description || '').replace(/<[^>]+>/g, ' ').substring(0, 300),
  passos: (o.steps || '').replace(/<[^>]+>/g, ' ').substring(0, 300)
})))}

3. Dúvidas Técnicas com Supervisão:
${JSON.stringify((technicalDoubts || []).map((d: any) => ({
  id: d.id,
  titulo: d.title,
  categoria: d.category,
  sistema: d.system,
  problema: (d.problemDescription || '').replace(/<[^>]+>/g, ' ').substring(0, 300),
  solucaoSupervisao: (d.supervisorSolution || '').replace(/<[^>]+>/g, ' ').substring(0, 300)
})))}

4. Informações Técnicas Gerais:
${JSON.stringify((informations || []).map((inf: any) => ({
  id: inf.id,
  titulo: inf.title,
  conteudo: (inf.content || '').replace(/<[^>]+>/g, ' ').substring(0, 300)
})))}

5. Procedimentos Padronizados:
${JSON.stringify((procedures || []).map((p: any) => ({
  id: p.id,
  nome: p.name,
  categoria: p.category,
  descricao: (p.description || '').replace(/<[^>]+>/g, ' ').substring(0, 300)
})))}

6. Chamados Anteriores Concluídos:
${JSON.stringify((tickets || []).map((t: any) => ({
  id: t.id,
  categoria: t.category,
  descricao: (t.description || '').substring(0, 300),
  solucao: (t.structuredResult || '').replace(/<[^>]+>/g, ' ').substring(0, 300)
})))}

INSTRUÇÕES DE RESPOSTA:
Retorne EXCLUSIVAMENTE um objeto JSON com os IDs dos itens existentes apontados como relevantes para o operador acessar no app (máximo 4 IDs por categoria). Não crie novos IDs nem escreva respostas. Se não encontrar correspondência, deixe o array vazio [].

Formato JSON esperado:
{
  "faqs": ["id_faq1", "id_faq2"],
  "orientations": ["id_orientacao1"],
  "technicalDoubts": ["id_duvida1"],
  "informations": ["id_info1"],
  "procedures": ["id_procedimento1"],
  "tickets": ["id_chamado1"]
}`;

  const responseData = await fetchOpenRouter(
    apiKey,
    data.openRouterModel || 'openrouter/free',
    [{ role: 'user', content: prompt }],
    { response_format: { type: 'json_object' }, max_tokens: 1200 }
  );
  const resultText = responseData.choices?.[0]?.message?.content || '{}';

  try {
    const parsed = JSON.parse(resultText);
    return {
      faqs: parsed.faqs || [],
      orientations: parsed.orientations || [],
      technicalDoubts: parsed.technicalDoubts || [],
      informations: parsed.informations || [],
      procedures: parsed.procedures || [],
      tickets: parsed.tickets || []
    };
  } catch (e) {
    return { faqs: [], orientations: [], technicalDoubts: [], informations: [], procedures: [], tickets: [] };
  }
};

export const generateProfessionalTitle = async (
  apiKey: string,
  provider: 'gemini' | 'openrouter',
  data: { currentTitle?: string; description?: string; category?: string; openRouterModel?: string }
): Promise<string> => {
  if (provider !== 'openrouter') {
    const response = await postToServerApi<{ result: string }>('/api/generate-title', data);
    return (response.result || '').trim();
  }

  const { currentTitle, description, category, openRouterModel } = data;

  const prompt = `Você é um especialista em suporte de TI e ITSM.
Sua tarefa é criar ou aprimorar o TÍTULO do chamado técnico fornecido, tornando-o claro, conciso, padronizado, técnico e profissional (com tamanho ideal entre 4 a 10 palavras).

${currentTitle && currentTitle.trim() ? `Título Atual/Rascunho fornecido pelo usuário: "${currentTitle}"` : 'Nenhum título foi informado previamente pelo usuário.'}
${description && description.trim() ? `Relato/Descrição do Chamado: "${description}"` : ''}
${category && category.trim() ? `Categoria do Chamado: "${category}"` : ''}

Requisitos para o Título:
- Deve ser objetivo e usar terminologia técnica adequada de suporte técnico (ex: "Falha de Autenticação no Domínio", "Solicitação de Formatação e Reinstalação de SO", "Lentidão Excessiva no Sistema Operacional", "Configuração de Impressora em Rede").
- Se o usuário digitou um título básico (ex: "micro lento", "imp sem funcionar"), transforme-o na versão técnica e formal correspondente.
- Retorne APENAS o título gerado, sem aspas, sem formatação markdown, sem comentários ou explicações adicionais.`;

  const responseData = await fetchOpenRouter(
    apiKey,
    openRouterModel || 'openrouter/free',
    [{ role: 'user', content: prompt }],
    { max_tokens: 100 }
  );
  const content = responseData.choices?.[0]?.message?.content || '';
  return content.trim().replace(/^["']|["']$/g, '').replace(/```/g, '');
};

export function formatAiError(errorMsg: string, provider: 'gemini' | 'openrouter'): string {
  try {
    const parsed = JSON.parse(errorMsg);
    if (parsed.error) {
      const innerMessage = parsed.error.message || '';
      const status = parsed.error.status || '';
      const lowerInner = innerMessage.toLowerCase();
      const rawLower = errorMsg.toLowerCase();

      if (status === 'PERMISSION_DENIED' || lowerInner.includes('permission') || lowerInner.includes('denied')) {
        return `Acesso Negado (403): O Google Gemini recusou a chamada. Verifique a chave de API do Gemini no painel Settings > Secrets.`;
      }

      if (rawLower.includes('api_key_invalid') || lowerInner.includes('api key not valid') || lowerInner.includes('invalid api key')) {
        return `Chave de API do Gemini inválida ou não configurada no servidor. Verifique a chave em Settings > Secrets.`;
      }

      return `${status ? `Erro [${status}]: ` : ''}${innerMessage || errorMsg}`;
    }
  } catch (e) {
    // Not a JSON string, continue with regex/string checks
  }

  const lowerMsg = errorMsg.toLowerCase();

  if (lowerMsg.includes('permission_denied') || lowerMsg.includes('caller does not have permission') || lowerMsg.includes('403')) {
    return `Acesso Negado: Verifique a chave de API do Gemini configurada no painel Settings > Secrets.`;
  }

  if (lowerMsg.includes('api key not found') || lowerMsg.includes('api key not valid') || lowerMsg.includes('invalid api key') || lowerMsg.includes('api_key_invalid') || lowerMsg.includes('gemini_api_key')) {
    if (provider === 'gemini') {
      return `Chave de API do Gemini não configurada ou inválida no servidor. Verifique a configuração em Settings > Secrets.`;
    }
    return `Chave de API inválida: A chave fornecida para o provedor OpenRouter não é válida. Verifique se copiou a chave inteira corretamente nas Configurações.`;
  }

  if (provider === 'gemini') {
    if (lowerMsg.includes('high demand') || lowerMsg.includes('unavailable') || lowerMsg.includes('503') || lowerMsg.includes('resource_exhausted') || lowerMsg.includes('429')) {
      return `Servidores do Google com Alta Demanda Temporária (UNAVAILABLE/429): Os servidores do Gemini estão com picos temporários de tráfego. Você pode clicar no botão "Preencher Estrutura Padrão (Sem IA)" para concluir imediatamente sem depender de IA, ou aguardar alguns instantes.`;
    }
  }

  if (provider === 'openrouter') {
    if (
      lowerMsg.includes('missing authentication header') ||
      lowerMsg.includes('no api key in the authorization header') ||
      lowerMsg.includes('user not found') ||
      lowerMsg.includes('unauthorized') ||
      lowerMsg.includes('401')
    ) {
      return `Chave da API OpenRouter ausente ou inválida: Verifique se você salvou uma chave OpenRouter válida (iniciando com "sk-or-v1-...") em Configurações > Provedor e Chaves de IA, sem espaços extras ou prefixo "Bearer".`;
    }

    if (lowerMsg.includes('unavailable') || lowerMsg.includes('free')) {
      return `Modelo Gratuito Indisponível no OpenRouter: O modelo gratuito selecionado está temporariamente indisponível ou com fila. Tente selecionar outro modelo gratuito (como DeepSeek R1 Free, Llama 3.3 Free ou Qwen 2.5 Free) no menu de IA na barra superior ou nas Configurações, ou use o Google Gemini diretamente!`;
    }

    if (lowerMsg.includes('credit') || lowerMsg.includes('insufficient_funds') || lowerMsg.includes('balance') || lowerMsg.includes('insufficient credits')) {
      return `Crédito Insuficiente: Sua conta no OpenRouter não possui saldo/crédito para realizar essa chamada com o modelo pago recomendado de fallback. Por favor, adicione saldo ao OpenRouter ou use o Google Gemini diretamente.`;
    }
  }

  return errorMsg;
}
