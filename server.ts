import express from 'express';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, Type, ThinkingLevel } from '@google/genai';
import dotenv from 'dotenv';

dotenv.config();

const PRIMARY_GEMINI_MODEL = 'gemini-4-hydrogen';
const FALLBACK_GEMINI_MODELS = ['gemini-3.1-flash-lite'];
const VALID_GEMINI_MODELS = new Set([PRIMARY_GEMINI_MODEL, ...FALLBACK_GEMINI_MODELS]);

function resolveGeminiModel(requested?: string): string {
  if (requested && VALID_GEMINI_MODELS.has(requested)) {
    return requested;
  }
  return PRIMARY_GEMINI_MODEL;
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim().replace(/^["']|["']$/g, '');
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY não configurada no servidor. Verifique Settings > Secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function repairIncompleteHtml(html: string): string {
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

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

function isAuthOrFatalGeminiError(err: any): boolean {
  const errMsg = (err?.message || '').toLowerCase();
  return (
    (errMsg.includes('api key') && (errMsg.includes('invalid') || errMsg.includes('not valid') || errMsg.includes('not found') || errMsg.includes('expired'))) ||
    errMsg.includes('api_key_invalid') ||
    errMsg.includes('permission_denied') ||
    errMsg.includes('caller does not have permission') ||
    errMsg.includes('invalid_argument')
  );
}

function isTransientGeminiError(err: any): boolean {
  const errMsg = (err?.message || '').toLowerCase();
  return (
    errMsg.includes('503') ||
    errMsg.includes('unavailable') ||
    errMsg.includes('high demand') ||
    errMsg.includes('overloaded') ||
    errMsg.includes('429') ||
    errMsg.includes('resource_exhausted') ||
    errMsg.includes('internal') ||
    errMsg.includes('500') ||
    errMsg.includes('fetch failed') ||
    errMsg.includes('econnreset') ||
    errMsg.includes('etimedout')
  );
}

async function generateGeminiContentWithFallback(
  ai: GoogleGenAI,
  prompt: string,
  preferredModel?: string,
  customConfig?: Record<string, any>
): Promise<string> {
  const primary = resolveGeminiModel(preferredModel);
  const modelsToTry = [primary, ...[PRIMARY_GEMINI_MODEL, ...FALLBACK_GEMINI_MODELS].filter(m => m !== primary)];
  const maxRetries = 3;
  const retryDelaysMs = [1000, 2000, 3000];
  const maxTotalMs = 45000;
  const startedAt = Date.now();

  let lastError: any = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (attempt > 0) {
      if (Date.now() - startedAt >= maxTotalMs) {
        break;
      }
      const delayMs = retryDelaysMs[attempt - 1] ?? 3000;
      console.warn(`[Gemini] Retentativa ${attempt}/${maxRetries} após ${delayMs}ms devido à indisponibilidade temporária...`);
      await sleep(delayMs);
    }

    let hadTransientError = false;

    for (const model of modelsToTry) {
      if (Date.now() - startedAt >= maxTotalMs) {
        break;
      }

      const controller = new AbortController();
      let timeoutId: ReturnType<typeof setTimeout> | undefined;

      try {
        const config: Record<string, any> = {
          ...customConfig,
          abortSignal: controller.signal,
        };
        if (model === 'gemini-4-hydrogen' && !config.thinkingConfig) {
          config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
        }

        const generatePromise = ai.models.generateContent({
          model,
          contents: prompt,
          config,
        });

        const timeoutPromise = new Promise<never>((_, reject) => {
          timeoutId = setTimeout(() => {
            controller.abort();
            reject(new Error(`Timeout de resposta no modelo ${model} (15s excedidos)`));
          }, 15000);
        });

        const response = await Promise.race([generatePromise, timeoutPromise]);

        if (response && response.text) {
          return response.text;
        }
      } catch (err: any) {
        console.warn(`[Gemini] Falha no modelo ${model} (tentativa ${attempt + 1}/${maxRetries + 1}):`, err?.message || err);
        lastError = err;
        if (isAuthOrFatalGeminiError(err)) {
          throw err;
        }
        if (isTransientGeminiError(err)) {
          hadTransientError = true;
        }
      } finally {
        if (timeoutId) {
          clearTimeout(timeoutId);
        }
      }
    }

    if (!hadTransientError) {
      break;
    }
  }

  throw lastError || new Error('Não foi possível obter resposta do Gemini com os modelos disponíveis.');
}

function getErrorStatus(error: any): number {
  const msg = (error?.message || '').toLowerCase();
  if (msg.includes('permission_denied') || msg.includes('403')) return 403;
  if (msg.includes('api_key_invalid') || msg.includes('invalid api key') || msg.includes('400')) return 400;
  if (msg.includes('resource_exhausted') || msg.includes('429')) return 429;
  if (msg.includes('unavailable') || msg.includes('high demand') || msg.includes('503')) return 503;
  return 500;
}

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json({ limit: '10mb' }));

  // API route to structure ticket description
  app.post('/api/structure-ticket', async (req, res) => {
    try {
      const {
        description,
        procedures,
        verifications,
        problemSolved,
        clientValidated,
        isEscalated,
        escalationDetails,
        isFormatMicro,
        formatMicroDetails,
        aiGuidelines,
        geminiModel,
      } = req.body;

      if (!description || typeof description !== 'string' || !description.trim()) {
        return res.status(400).json({ error: 'Description is required' });
      }

      const ai = getGeminiClient();

      let guidelinesContext = '';
      if (Array.isArray(aiGuidelines) && aiGuidelines.length > 0) {
        const guidelinesList = aiGuidelines.map((g: string) => `- ${g}`).join('\n');
        guidelinesContext = `\n\nDiretrizes a seguir:\n${guidelinesList}`;
      }

      let proceduresContext = '';
      if (Array.isArray(procedures) && procedures.length > 0) {
        const proceduresList = procedures.map((p: any) => `- ${p.name}: ${p.description}`).join('\n');
        proceduresContext += `\nAlém disso, os seguintes procedimentos técnicos foram executados com sucesso:\n${proceduresList}\nInclua menção direta a esses procedimentos nas ${isEscalated ? '"A tratativa"' : '"Ações realizadas"'}.`;
      }
      if (Array.isArray(verifications) && verifications.length > 0) {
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
          ? `Localização:\nCliente: Aposentado\nContato: ${escalationDetails?.contato || ''}`
          : `Localização:\nSetor: ${escalationDetails?.setor || ''}\nEdifício: ${escalationDetails?.edificio || ''}\nComplemento: ${escalationDetails?.complemento || ''}\nPonto de referência: ${escalationDetails?.pontoReferencia || ''}\nContato: ${escalationDetails?.contato || ''}\n${setorAbertoStr}\n${localStr}`;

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
          ? `Localização\n***********\nCliente: Aposentado\nContato: ${escalationDetails?.contato || ''}`
          : `Localização\n***********\nSetor: ${escalationDetails?.setor || ''}\nEdifício: ${escalationDetails?.edificio || ''}\nComplemento: ${escalationDetails?.complemento || ''}\nPonto de referência: ${escalationDetails?.pontoReferencia || ''}\nContato: ${escalationDetails?.contato || ''}\n${setorAbertoStr}\n${localStr}`;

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

      const rawText = await generateGeminiContentWithFallback(ai, prompt, geminiModel);
      const cleanedText = repairIncompleteHtml(
        rawText.trim().replace(/^```[a-z]*\s*/i, '').replace(/```$/i, '').trim()
      );

      res.json({ result: cleanedText });
    } catch (error: any) {
      console.error('Error in /api/structure-ticket:', error);
      res.status(getErrorStatus(error)).json({ error: error?.message || 'Failed to process ticket description' });
    }
  });

  // API route to generate a concise, professional ticket title
  app.post('/api/generate-title', async (req, res) => {
    try {
      const { currentTitle, description, category } = req.body;

      const ai = getGeminiClient();

      const prompt = `Você é um especialista em suporte de TI e ITSM.
Sua tarefa é criar ou aprimorar o TÍTULO do chamado técnico fornecido, tornando-o claro, conciso, padronizado, técnico e profissional (com tamanho ideal entre 4 a 10 palavras).

${currentTitle && String(currentTitle).trim() ? `Título Atual/Rascunho fornecido pelo usuário: "${currentTitle}"` : 'Nenhum título foi informado previamente pelo usuário.'}
${description && String(description).trim() ? `Relato/Descrição do Chamado: "${description}"` : ''}
${category && String(category).trim() ? `Categoria do Chamado: "${category}"` : ''}

Requisitos para o Título:
- Deve ser objetivo e usar terminologia técnica adequada de suporte técnico (ex: "Falha de Autenticação no Domínio", "Solicitação de Formatação e Reinstalação de SO", "Lentidão Excessiva no Sistema Operacional", "Configuração de Impressora em Rede").
- Se o usuário digitou um título básico (ex: "micro lento", "imp sem funcionar"), transforme-o na versão técnica e formal correspondente.
- Retorne APENAS o título gerado, sem aspas, sem formatação markdown, sem comentários ou explicações adicionais.`;

      const rawText = await generateGeminiContentWithFallback(ai, prompt);
      const title = rawText.trim().replace(/^["']|["']$/g, '').replace(/```/g, '').trim();

      res.json({ result: title });
    } catch (error: any) {
      console.error('Error in /api/generate-title:', error);
      res.status(getErrorStatus(error)).json({ error: error?.message || 'Failed to generate ticket title' });
    }
  });

  // API route to search knowledge base solutions
  app.post('/api/search-solutions', async (req, res) => {
    try {
      const { description, faqs, procedures, orientations, technicalDoubts, informations, tickets } = req.body;

      if (!description || typeof description !== 'string' || !description.trim()) {
        return res.status(400).json({ error: 'Description is required' });
      }

      const ai = getGeminiClient();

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
  procedimento: (f.procedure || '').replace(/<[^>]+>/g, ' ').substring(0, 300),
})))}

2. Orientações Técnicas:
${JSON.stringify((orientations || []).map((o: any) => ({
  id: o.id,
  titulo: o.name,
  categoria: o.category,
  descricao: (o.description || '').replace(/<[^>]+>/g, ' ').substring(0, 300),
  passos: (o.steps || '').replace(/<[^>]+>/g, ' ').substring(0, 300),
})))}

3. Dúvidas Técnicas com Supervisão:
${JSON.stringify((technicalDoubts || []).map((d: any) => ({
  id: d.id,
  titulo: d.title,
  categoria: d.category,
  sistema: d.system,
  problema: (d.problemDescription || '').replace(/<[^>]+>/g, ' ').substring(0, 300),
  solucaoSupervisao: (d.supervisorSolution || '').replace(/<[^>]+>/g, ' ').substring(0, 300),
})))}

4. Informações Técnicas Gerais:
${JSON.stringify((informations || []).map((inf: any) => ({
  id: inf.id,
  titulo: inf.title,
  conteudo: (inf.content || '').replace(/<[^>]+>/g, ' ').substring(0, 300),
})))}

5. Procedimentos Padronizados:
${JSON.stringify((procedures || []).map((p: any) => ({
  id: p.id,
  nome: p.name,
  categoria: p.category,
  descricao: (p.description || '').replace(/<[^>]+>/g, ' ').substring(0, 300),
})))}

6. Chamados Anteriores Concluídos:
${JSON.stringify((tickets || []).map((t: any) => ({
  id: t.id,
  categoria: t.category,
  descricao: (t.description || '').substring(0, 300),
  solucao: (t.structuredResult || '').replace(/<[^>]+>/g, ' ').substring(0, 300),
})))}

INSTRUÇÕES DE RESPOSTA:
Retorne EXCLUSIVAMENTE um objeto JSON com os IDs dos itens existentes apontados como relevantes para o operador acessar no app (máximo 4 IDs por categoria). Não crie novos IDs nem escreva respostas. Se não encontrar correspondência, deixe o array vazio [].`;

      const resultText = await generateGeminiContentWithFallback(ai, prompt, 'gemini-3.1-flash-lite', {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            faqs: { type: Type.ARRAY, items: { type: Type.STRING } },
            orientations: { type: Type.ARRAY, items: { type: Type.STRING } },
            technicalDoubts: { type: Type.ARRAY, items: { type: Type.STRING } },
            informations: { type: Type.ARRAY, items: { type: Type.STRING } },
            procedures: { type: Type.ARRAY, items: { type: Type.STRING } },
            tickets: { type: Type.ARRAY, items: { type: Type.STRING } },
          },
        },
      });
      let resultJson = {
        faqs: [] as string[],
        orientations: [] as string[],
        technicalDoubts: [] as string[],
        informations: [] as string[],
        procedures: [] as string[],
        tickets: [] as string[],
      };
      if (resultText) {
        try {
          const parsed = JSON.parse(resultText);
          resultJson = {
            faqs: parsed.faqs || [],
            orientations: parsed.orientations || [],
            technicalDoubts: parsed.technicalDoubts || [],
            informations: parsed.informations || [],
            procedures: parsed.procedures || [],
            tickets: parsed.tickets || [],
          };
        } catch (e) {
          console.error('Failed to parse AI response as JSON', e);
        }
      }

      res.json({ result: resultJson });
    } catch (error: any) {
      console.error('Error in /api/search-solutions:', error);
      res.status(getErrorStatus(error)).json({ error: error?.message || 'Failed to search solutions' });
    }
  });

  // Dedicated API route to search for the most correct FAQ using AI
  app.post('/api/search-faq-ai', async (req, res) => {
    try {
      const { query, faqs } = req.body;

      if (!query) {
        return res.status(400).json({ error: 'Query is required' });
      }

      if (!faqs || faqs.length === 0) {
        return res.json({ matchedFaqId: null, numberAndTitle: null });
      }

      const ai = getGeminiClient();

      const prompt = `Você é um especialista em busca na base de conhecimento de FAQs.
Sua única tarefa é analisar a consulta do usuário e encontrar a FAQ mais pertinente dentre a lista de FAQs cadastradas.
Retorne o ID da FAQ encontrada e a string contendo apenas o número e o título da FAQ (no formato exato: "FAQ# <número> — <título>"), sem explicações adicionais, sem texto extra.

CONSULTA DO USUÁRIO:
"${query}"

FAQS CADASTRADAS:
${JSON.stringify(faqs.map((f: any) => ({
  id: f.id,
  faqNumber: f.faqNumber,
  name: f.name,
  category: f.category,
  subject: f.subject,
  system: f.system,
  technicalInfo: f.technicalInfo,
  type: f.type,
})))}

Se nenhuma FAQ corresponder, retorne matchedFaqId como null e numberAndTitle como null.`;

      const text = await generateGeminiContentWithFallback(ai, prompt, PRIMARY_GEMINI_MODEL, {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            matchedFaqId: { type: Type.STRING, nullable: true },
            numberAndTitle: { type: Type.STRING, nullable: true },
          },
        },
      });
      let matchedFaqId = null;
      let numberAndTitle = null;
      if (text) {
        try {
          const parsed = JSON.parse(text);
          matchedFaqId = parsed.matchedFaqId;
          numberAndTitle = parsed.numberAndTitle;
        } catch (e) {
          console.error('Failed to parse FAQ AI search JSON:', e);
        }
      }

      res.json({ matchedFaqId, numberAndTitle });
    } catch (error: any) {
      console.error('Error in /api/search-faq-ai:', error);
      res.status(getErrorStatus(error)).json({ error: error?.message || 'Failed to search FAQ with AI' });
    }
  });

  // Dedicated API route for Contextual Diagnostic Search (Anti-hallucination candidate funnel)
  app.post('/api/diagnose-faq-context', async (req, res) => {
    try {
      const { complaint, candidates } = req.body;

      if (!complaint || typeof complaint !== 'string' || !complaint.trim()) {
        return res.status(400).json({ error: 'complaint is required' });
      }

      if (!candidates || !Array.isArray(candidates) || candidates.length === 0) {
        return res.json({
          diagnosticSummary: 'Nenhuma FAQ candidata disponível para avaliar.',
          technicalAdvice: '',
          recommendedFaqIds: [],
          reasonings: [],
        });
      }

      const ai = getGeminiClient();

      const prompt = `Você é um analista sênior da Central de Atendimento de TI do Senado Federal.
Sua missão é realizar a triagem do relato do cliente e identificar quais FAQs da lista abaixo de fato solucionam ou explicam o problema relatado.

RELATO DO CLIENTE:
"${complaint.trim()}"

FAQS CANDIDATAS DISPONÍVEIS (IDs reais da base):
${JSON.stringify(candidates.map((c: any) => ({
  id: c.id,
  faqNumber: c.faqNumber,
  name: c.name,
  system: c.system,
  subject: c.subject,
  service: c.service,
  observacoes: c.observacoes || '',
  summary: (c.procedureSnippet || '').slice(0, 250),
})))}

DIRETRIZES E REGRAS ESTRITAS (GARANTIA DE ZERO ALUCINAÇÃO):
1. Você SÓ PODE indicar IDs que constam EXATAMENTE na lista de candidatos acima. Jamais invente ou modifique IDs.
2. Selecione APENAS as FAQs que possuem relação direta com a causa ou solução do problema. Se apenas 1 ou 2 forem pertinentes, retorne apenas elas (máximo 6).
3. Se NENHUMA FAQ da lista resolver o problema relatado, retorne recommendedFaqIds vazio [].
4. diagnosticSummary: Uma frase técnica clara resumindo a causa provável ou o contexto do problema relatado.
5. technicalAdvice: Dica objetiva de atendimento ou verificação inicial (ex: "Verificar se o token de certificado está plugado", "Validar se a leitora de cartão acende luz").
6. Para cada FAQ recomendada, informe:
   - faqId: o ID exato da lista acima
   - relevanceScore: número inteiro de 50 a 100 indicando o grau de certeza
   - whyMatch: uma frase concisa justificando por que essa FAQ soluciona o caso.`;

      const responseText = await generateGeminiContentWithFallback(ai, prompt, PRIMARY_GEMINI_MODEL, {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            diagnosticSummary: { type: Type.STRING },
            technicalAdvice: { type: Type.STRING },
            recommendedFaqIds: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            reasonings: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  faqId: { type: Type.STRING },
                  relevanceScore: { type: Type.INTEGER },
                  whyMatch: { type: Type.STRING },
                },
                required: ['faqId', 'relevanceScore', 'whyMatch'],
              },
            },
          },
          required: ['diagnosticSummary', 'recommendedFaqIds', 'reasonings'],
        },
      });
      let parsed = {
        diagnosticSummary: '',
        technicalAdvice: '',
        recommendedFaqIds: [] as string[],
        reasonings: [] as any[],
      };

      if (responseText) {
        try {
          parsed = JSON.parse(responseText);
        } catch (e) {
          console.error('Error parsing Gemini JSON response:', e);
        }
      }

      const candidateIdSet = new Set(candidates.map((c: any) => c.id));
      const validFaqIds = (parsed.recommendedFaqIds || []).filter(id => candidateIdSet.has(id));
      const validReasonings = (parsed.reasonings || []).filter(r => candidateIdSet.has(r.faqId));

      res.json({
        diagnosticSummary: parsed.diagnosticSummary || 'Triagem técnica realizada.',
        technicalAdvice: parsed.technicalAdvice || '',
        recommendedFaqIds: validFaqIds,
        reasonings: validReasonings,
      });
    } catch (error: any) {
      console.error('Error in /api/diagnose-faq-context:', error);
      res.status(getErrorStatus(error)).json({ error: error?.message || 'Failed to diagnose FAQ with Gemini' });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use('/CSP', express.static(distPath));
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
