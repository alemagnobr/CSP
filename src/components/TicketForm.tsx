/**
 * TicketForm Component
 * 
 * Provides ticket editing, timer tracking, AI-powered summary structuring,
 * predefined FAQ/Solution suggestions, and interactive procedure/verification checklists.
 * 
 * Features:
 * - Drag and Drop (using native HTML5 Drag & Drop) to reorder procedures and verifications.
 * - Live countdown timer and SLA status display.
 * - Auto-saving to Firestore and integration with Gemini / OpenRouter API.
 */
import { Play, Pause, Copy, Code, Trash2, Sparkles, Search, Save, Loader2, X, Edit3, Info, Plus, Check, AlertTriangle, ArrowLeft, ChevronDown, ChevronUp, GripVertical, Repeat, BookmarkPlus, ExternalLink, FileText, BookOpen } from 'lucide-react';
import React, { useState, useEffect, useRef } from 'react';
import { ActiveTicket, AppSettings, Ticket, PredefinedSolution } from '@/types';
import { cn, stripAndFormatHtml, parseTicketHtmlSections, buildStandardTicketHtml, buildEscalationTicketHtml, buildFormatMicroTicketText, copyHtmlToClipboard } from '@/lib/utils';
import { generateTicketStructure, searchSolutions, generateProfessionalTitle, formatAiError, repairIncompleteHtml } from '@/lib/gemini';
import { SolutionSearchModal } from './SolutionSearchModal';

interface TicketFormProps {
  key?: React.Key;
  ticket: ActiveTicket;
  onUpdate: (ticket: ActiveTicket) => void;
  onFinish: (ticket: ActiveTicket) => void;
  onDuplicate: (ticket: ActiveTicket) => void;
  onUpdateSettings: (settings: AppSettings) => void;
  isActive: boolean;
  appSettings: AppSettings;
  onNavigate?: (route: string) => void;
  finishedTickets: Ticket[];
}

function formatTime(seconds: number) {
  const m = Math.floor(seconds / 60).toString().padStart(2, '0');
  const s = (seconds % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
}

export function TicketForm({ ticket, onUpdate, onFinish, onDuplicate, onUpdateSettings, isActive, appSettings, onNavigate, finishedTickets }: TicketFormProps) {
  const [isPaused, setIsPaused] = useState(ticket.isPaused || false);
  const [isAiLoading, setIsAiLoading] = useState(false);
  const [aiResult, setAiResult] = useState<string | null>(ticket.structuredResult || null);
  const [aiViewMode, setAiViewMode] = useState<'preview' | 'code'>('preview');

  const [draggedProcIndex, setDraggedProcIndex] = useState<number | null>(null);
  const [draggedVerifIndex, setDraggedVerifIndex] = useState<number | null>(null);
  const [isAddingCategory, setIsAddingCategory] = useState(false);
  const [newCategory, setNewCategory] = useState('');
  const [showNoAiSolutionModal, setShowNoAiSolutionModal] = useState(false);
  const [showPredefinedSolutions, setShowPredefinedSolutions] = useState(false);
  const [predefinedSearchTerm, setPredefinedSearchTerm] = useState('');
  const [isSearchingSolution, setIsSearchingSolution] = useState(false);
  const [searchedSolution, setSearchedSolution] = useState<{
    faqs: any[];
    procedures: any[];
    orientations: any[];
    technicalDoubts: any[];
    informations: any[];
    tickets: Ticket[];
  } | null>(null);
  const [selectedSolutionItem, setSelectedSolutionItem] = useState<{ type: string; item: any } | null>(null);
  const [copiedTitle, setCopiedTitle] = useState(false);
  const [copiedResult, setCopiedResult] = useState(false);
  const [copiedRawHtml, setCopiedRawHtml] = useState(false);
  const [copiedTextResult, setCopiedTextResult] = useState(false);
  const [copiedSectionId, setCopiedSectionId] = useState<string | null>(null);
  const [copiedSolutionHtml, setCopiedSolutionHtml] = useState(false);
  const [copiedSolutionText, setCopiedSolutionText] = useState(false);
  const [copiedPredefinedId, setCopiedPredefinedId] = useState<string | null>(null);
  const [copiedPredefinedHtmlId, setCopiedPredefinedHtmlId] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [isGeneratingTitle, setIsGeneratingTitle] = useState(false);

  // Direct Verifications and Procedures Creation/Deletion State
  const [isCreatingVerif, setIsCreatingVerif] = useState(false);
  const [newVerifName, setNewVerifName] = useState('');
  const [newVerifDesc, setNewVerifDesc] = useState('');

  const [isCreatingProc, setIsCreatingProc] = useState(false);
  const [newProcName, setNewProcName] = useState('');
  const [newProcDesc, setNewProcDesc] = useState('');
  const [newProcColor, setNewProcColor] = useState('#3b82f6');

  const handleAddVerificationInForm = () => {
    if (newVerifName.trim() && newVerifDesc.trim()) {
      const newVerif = {
        id: Date.now().toString(),
        name: newVerifName.trim(),
        description: newVerifDesc.trim()
      };
      onUpdateSettings({
        ...appSettings,
        verifications: [...(appSettings.verifications || []), newVerif]
      });
      setNewVerifName('');
      setNewVerifDesc('');
      setIsCreatingVerif(false);
    }
  };

  const handleRemoveVerificationInForm = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    const updatedVerifs = (appSettings.verifications || []).filter(v => v.id !== id);
    onUpdateSettings({
      ...appSettings,
      verifications: updatedVerifs
    });
    if (ticketRef.current.selectedVerifications?.includes(id)) {
      handleChange('selectedVerifications', ticketRef.current.selectedVerifications.filter(vId => vId !== id));
    }
  };

  const handleAddProcedureInForm = () => {
    if (newProcName.trim() && newProcDesc.trim()) {
      const newProc = {
        id: Date.now().toString(),
        name: newProcName.trim(),
        description: newProcDesc.trim(),
        color: newProcColor
      };
      onUpdateSettings({
        ...appSettings,
        procedures: [...(appSettings.procedures || []), newProc]
      });
      setNewProcName('');
      setNewProcDesc('');
      setNewProcColor('#3b82f6');
      setIsCreatingProc(false);
    }
  };

  const handleRemoveProcedureInForm = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    const updatedProcs = (appSettings.procedures || []).filter(p => p.id !== id);
    onUpdateSettings({
      ...appSettings,
      procedures: updatedProcs
    });
    if (ticketRef.current.selectedProcedures?.includes(id)) {
      handleChange('selectedProcedures', ticketRef.current.selectedProcedures.filter(pId => pId !== id));
    }
  };

  const handleCopyResult = async () => {
    if (aiResult) {
      if (ticket.isFormatMicro) {
        const textToCopy = buildFormatMicroTicketText(aiResult, {
          formatMicroDetails: ticket.formatMicroDetails,
          escalationDetails: ticket.escalationDetails,
          ticket: ticket
        });
        await navigator.clipboard.writeText(textToCopy);
        setCopiedResult(true);
        setTimeout(() => setCopiedResult(false), 2000);
        return;
      }
      const htmlToCopy = buildStandardTicketHtml(aiResult, {
        isEscalated: ticket.isEscalated,
        isFormatMicro: ticket.isFormatMicro,
        formatMicroDetails: ticket.formatMicroDetails,
        escalationDetails: ticket.escalationDetails,
        ticket: ticket,
        includeSatisfaction: !ticket.isEscalated
      });
      await copyHtmlToClipboard(htmlToCopy, stripAndFormatHtml(aiResult));
      setCopiedResult(true);
      setTimeout(() => setCopiedResult(false), 2000);
    }
  };

  const handleCopyRawHtml = async () => {
    if (aiResult) {
      if (ticket.isFormatMicro) {
        const textToCopy = buildFormatMicroTicketText(aiResult, {
          formatMicroDetails: ticket.formatMicroDetails,
          escalationDetails: ticket.escalationDetails,
          ticket: ticket
        });
        await navigator.clipboard.writeText(textToCopy);
        setCopiedRawHtml(true);
        setTimeout(() => setCopiedRawHtml(false), 2000);
        return;
      }
      const htmlToCopy = buildStandardTicketHtml(aiResult, {
        isEscalated: ticket.isEscalated,
        isFormatMicro: ticket.isFormatMicro,
        formatMicroDetails: ticket.formatMicroDetails,
        escalationDetails: ticket.escalationDetails,
        ticket: ticket,
        includeSatisfaction: !ticket.isEscalated
      });
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(htmlToCopy);
      } else {
        await copyHtmlToClipboard(htmlToCopy, htmlToCopy);
      }
      setCopiedRawHtml(true);
      setTimeout(() => setCopiedRawHtml(false), 2000);
    }
  };

  const handleCopyTextResult = () => {
    if (aiResult) {
      const plainText = ticket.isFormatMicro
        ? buildFormatMicroTicketText(aiResult, {
            formatMicroDetails: ticket.formatMicroDetails,
            escalationDetails: ticket.escalationDetails,
            ticket: ticket
          })
        : stripAndFormatHtml(aiResult);
      navigator.clipboard.writeText(plainText);
      setCopiedTextResult(true);
      setTimeout(() => setCopiedTextResult(false), 2000);
    }
  };

  const ticketRef = useRef(ticket);
  const onUpdateRef = useRef(onUpdate);

  useEffect(() => {
    setIsPaused(ticket.isPaused || false);
    setAiResult(ticket.structuredResult || null);
    setIsAddingCategory(false);
    setNewCategory('');
    setAiViewMode('preview');
  }, [ticket.tabId || ticket.id]);

  useEffect(() => {
    ticketRef.current = ticket;
  }, [ticket]);

  useEffect(() => {
    onUpdateRef.current = onUpdate;
  }, [onUpdate]);

  // Timer logic
  const lastTickRef = useRef(Date.now());

  useEffect(() => {
    if (!isActive || isPaused) {
      lastTickRef.current = Date.now();
      return;
    }

    lastTickRef.current = Date.now();
    const interval = setInterval(() => {
      const now = Date.now();
      const diff = Math.floor((now - lastTickRef.current) / 1000);
      if (diff > 0) {
        lastTickRef.current = now;
        const currentTicket = ticketRef.current;
        const updated = { ...currentTicket, durationSeconds: currentTicket.durationSeconds + diff };
        ticketRef.current = updated;
        onUpdateRef.current(updated);
      }
    }, 1000);

    return () => clearInterval(interval);
  }, [isActive, isPaused]);

  const handleChange = (field: keyof ActiveTicket, value: any) => {
    const baseTicket = ticketRef.current;
    let updated: ActiveTicket = { ...baseTicket, [field]: value };

    if (field === 'associatedFaqId' && value) {
      const selectedFaq = appSettings.faqs?.find(f => f.id === value);
      if (selectedFaq) {
        const faqProcIds = selectedFaq.associatedProcedureIds || (selectedFaq.associatedProcedureId ? [selectedFaq.associatedProcedureId] : []);
        if (faqProcIds.length > 0) {
          const currentProcs = baseTicket.selectedProcedures || [];
          const mergedProcs = Array.from(new Set([...currentProcs, ...faqProcIds]));
          updated = {
            ...updated,
            associatedFaqId: value,
            selectedProcedures: mergedProcs
          };
        }
      }
    }
    ticketRef.current = updated;
    onUpdate(updated);
  };

  const handleMoveProcedure = (index: number, direction: 'up' | 'down') => {
    const list = [...(appSettings.procedures || [])];
    if (direction === 'up' && index > 0) {
      const temp = list[index];
      list[index] = list[index - 1];
      list[index - 1] = temp;
    } else if (direction === 'down' && index < list.length - 1) {
      const temp = list[index];
      list[index] = list[index + 1];
      list[index + 1] = temp;
    }
    onUpdateSettings({ ...appSettings, procedures: list });
  };

  const handleDragOverProc = (e: React.DragEvent, overIndex: number) => {
    e.preventDefault();
    if (draggedProcIndex === null || draggedProcIndex === overIndex) return;
    
    const list = [...(appSettings.procedures || [])];
    const draggedItem = list[draggedProcIndex];
    list.splice(draggedProcIndex, 1);
    list.splice(overIndex, 0, draggedItem);
    
    setDraggedProcIndex(overIndex);
    onUpdateSettings({ ...appSettings, procedures: list });
  };

  const handleMoveVerification = (index: number, direction: 'up' | 'down') => {
    const list = [...(appSettings.verifications || [])];
    if (direction === 'up' && index > 0) {
      const temp = list[index];
      list[index] = list[index - 1];
      list[index - 1] = temp;
    } else if (direction === 'down' && index < list.length - 1) {
      const temp = list[index];
      list[index] = list[index + 1];
      list[index + 1] = temp;
    }
    onUpdateSettings({ ...appSettings, verifications: list });
  };

  const handleDragOverVerif = (e: React.DragEvent, overIndex: number) => {
    e.preventDefault();
    if (draggedVerifIndex === null || draggedVerifIndex === overIndex) return;
    
    const list = [...(appSettings.verifications || [])];
    const draggedItem = list[draggedVerifIndex];
    list.splice(draggedVerifIndex, 1);
    list.splice(overIndex, 0, draggedItem);
    
    setDraggedVerifIndex(overIndex);
    onUpdateSettings({ ...appSettings, verifications: list });
  };

  const handleFinalizeIA = async () => {
    const currentTicket = ticketRef.current;
    if (!currentTicket.description.trim()) return;
    setAiError(null);
    
    const provider = appSettings.aiProvider || 'gemini';
    const apiKey = provider === 'openrouter' ? (appSettings.openRouterApiKey || '').trim() : '';

    if (provider === 'openrouter' && !apiKey) {
      setAiError('Por favor, configure sua chave da API OpenRouter nas Configurações primeiro.');
      return;
    }
    
    setIsAiLoading(true);
    try {
      // Preserve selection order by mapping over the selected arrays instead of filtering the source arrays
      const selectedProcs = (currentTicket.selectedProcedures || [])
        .map(id => appSettings.procedures?.find(p => p.id === id))
        .filter(Boolean) as typeof appSettings.procedures;
        
      const selectedVerifs = (currentTicket.selectedVerifications || [])
        .map(id => appSettings.verifications?.find(v => v.id === id))
        .filter(Boolean) as typeof appSettings.verifications;
      
      const resultText = await generateTicketStructure(apiKey, provider, { 
        description: currentTicket.description,
        procedures: selectedProcs.map(p => ({ name: p.name, description: p.description })),
        verifications: selectedVerifs.map(v => ({ name: v.name, description: v.description })),
        problemSolved: currentTicket.problemSolved,
        clientValidated: currentTicket.clientValidated,
        isEscalated: currentTicket.isEscalated,
        escalationDetails: currentTicket.escalationDetails,
        isFormatMicro: currentTicket.isFormatMicro,
        formatMicroDetails: currentTicket.formatMicroDetails,
        aiGuidelines: appSettings.aiGuidelines,
        aiPromptStandard: appSettings.aiPromptStandard,
        geminiModel: appSettings.geminiModel,
        openRouterModel: appSettings.openRouterModel
      });
      
      if (resultText) {
        let finalResult = resultText.trim();
        // Remove markdown formatting if present
        finalResult = finalResult.replace(/^```[a-z]*\s*/i, '').replace(/```$/i, '').trim();
        if (currentTicket.isEscalated) {
          finalResult = buildEscalationTicketHtml(finalResult, {
            escalationDetails: currentTicket.escalationDetails,
            ticket: currentTicket
          });
        }
        setAiResult(finalResult);
      }
    } catch (error) {
      console.error('Failed to structure ticket:', error);
      setAiError(formatAiError((error as Error).message, provider));
    } finally {
      setIsAiLoading(false);
    }
  };

  const handleInstantFallbackStructure = () => {
    const currentTicket = ticketRef.current;
    let text = '';
    if (currentTicket.isFormatMicro) {
      text = buildFormatMicroTicketText('', {
        formatMicroDetails: currentTicket.formatMicroDetails,
        escalationDetails: currentTicket.escalationDetails,
        ticket: currentTicket
      });
    } else if (currentTicket.isEscalated) {
      text = buildEscalationTicketHtml(currentTicket.description, {
        escalationDetails: currentTicket.escalationDetails,
        ticket: currentTicket
      });
    } else {
      const selectedProcs = (currentTicket.selectedProcedures || [])
        .map(id => appSettings.procedures?.find(p => p.id === id))
        .filter(Boolean);

      const procsList = selectedProcs.length > 0
        ? selectedProcs.map(p => `• ${p?.name}: ${p?.description}`).join('\n')
        : '• Verificações preliminares e testes técnicos executados conforme padrão.';

      const resultSentence = currentTicket.problemSolved ? 'Problema solucionado. ' : '';
      const validSentence = currentTicket.clientValidated ? 'Cliente validou o atendimento.' : '';

      text = `Análise técnica:
${currentTicket.description.trim() || 'Atendimento técnico prestado ao usuário.'}

Ações realizadas:
${procsList}

Resultado:
${resultSentence}${validSentence || 'Procedimento concluído com sucesso.'}`.trim();
    }

    setAiError(null);
    setAiResult(text);
  };

  const handleSearchSolution = async () => {
    const currentTicket = ticketRef.current;
    if (!currentTicket.description.trim()) return;
    setAiError(null);

    const provider = appSettings.aiProvider || 'gemini';
    const apiKey = provider === 'openrouter' ? (appSettings.openRouterApiKey || '').trim() : '';

    if (provider === 'openrouter' && !apiKey) {
      setAiError('Por favor, configure sua chave da API OpenRouter nas Configurações primeiro.');
      return;
    }
    
    setIsSearchingSolution(true);
    setSearchedSolution(null);
    setSelectedSolutionItem(null);
    try {
      const ticketsToSearch = finishedTickets.slice(0, 50);
      const resultJson = await searchSolutions(apiKey, provider, {
        description: currentTicket.description,
        faqs: appSettings.faqs || [],
        procedures: appSettings.procedures || [],
        orientations: appSettings.orientations || [],
        technicalDoubts: appSettings.technicalDoubts || [],
        informations: appSettings.informations || [],
        tickets: ticketsToSearch.map(t => ({
          id: t.id,
          description: t.description,
          structuredResult: t.structuredResult,
          category: t.category,
          status: t.status
        })),
        openRouterModel: appSettings.openRouterModel
      });
      
      if (resultJson) {
        const faqsMatched = (appSettings.faqs || []).filter(f => (resultJson.faqs || []).includes(f.id));
        const proceduresMatched = (appSettings.procedures || []).filter(p => (resultJson.procedures || []).includes(p.id));
        const orientationsMatched = (appSettings.orientations || []).filter(o => (resultJson.orientations || []).includes(o.id));
        const technicalDoubtsMatched = (appSettings.technicalDoubts || []).filter(d => (resultJson.technicalDoubts || []).includes(d.id));
        const informationsMatched = (appSettings.informations || []).filter(inf => (resultJson.informations || []).includes(inf.id));
        const ticketsMatched = ticketsToSearch.filter(t => (resultJson.tickets || []).includes(t.id));
        
        setSearchedSolution({
          faqs: faqsMatched,
          procedures: proceduresMatched,
          orientations: orientationsMatched,
          technicalDoubts: technicalDoubtsMatched,
          informations: informationsMatched,
          tickets: ticketsMatched
        });
        setIsPaused(true); // Pause timer while reviewing
      }
    } catch (error) {
      console.error('Failed to search solutions:', error);
      setAiError(formatAiError((error as Error).message, provider));
    } finally {
      setIsSearchingSolution(false);
    }
  };

  const handleEditResult = () => {
    if (aiResult) {
      handleChange('description', aiResult);
      setAiResult(null);
      setIsPaused(false); // Resume timer
    }
  };

  const handleSaveResult = () => {
    const currentTicket = ticketRef.current;
    const finalTicket = {
      ...currentTicket,
      id: currentTicket.id?.trim() || Date.now().toString(),
      description: currentTicket.description,
      structuredResult: aiResult || currentTicket.structuredResult
    };

    onFinish(finalTicket);
    setAiResult(null);
  };

  const handleSaveWithValidation = () => {
    const currentTicket = ticketRef.current;
    const finalTicket = {
      ...currentTicket,
      id: currentTicket.id?.trim() || Date.now().toString()
    };
    onFinish(finalTicket);
  };

  const handleGenerateTitle = async () => {
    setAiError(null);
    const provider = appSettings.aiProvider || 'gemini';
    const apiKey = provider === 'openrouter' ? (appSettings.openRouterApiKey || '').trim() : '';

    if (provider === 'openrouter' && !apiKey) {
      setAiError('Por favor, configure sua chave da API OpenRouter nas Configurações primeiro.');
      return;
    }

    setIsGeneratingTitle(true);
    try {
      const currentTicket = ticketRef.current;
      const generated = await generateProfessionalTitle(apiKey, provider, {
        currentTitle: currentTicket.title || '',
        description: currentTicket.description || '',
        category: currentTicket.category || '',
        openRouterModel: appSettings.openRouterModel
      });

      if (generated) {
        handleChange('title', generated);
      }
    } catch (error) {
      console.error('Failed to generate title:', error);
      setAiError(formatAiError((error as Error).message, provider));
    } finally {
      setIsGeneratingTitle(false);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-6 shadow-sm relative">
      {/* AI Result Modal Overlay */}
      {aiResult && (
        <div 
          className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center z-[100] p-4 animate-in fade-in duration-200"
          onClick={() => setAiResult(null)}
        >
          <div 
            className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-5xl w-full h-[85vh] max-h-[750px] flex flex-col p-6 animate-in zoom-in-95 duration-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-3 flex-wrap">
                <h3 className="text-lg font-bold text-slate-800 flex items-center gap-2">
                  <Sparkles className="h-5 w-5 text-blue-600" />
                  Revisão e Finalização do Chamado
                </h3>
                <div className="flex items-center gap-2 bg-blue-50 text-blue-700 px-3 py-1 rounded-full text-xs font-bold border border-blue-200">
                  <span className="w-2 h-2 rounded-full bg-blue-600 animate-ping"></span>
                  <span>Tempo em andamento: {formatTime(ticket.durationSeconds)}</span>
                </div>
              </div>
              <button 
                onClick={() => setAiResult(null)}
                className="p-2 hover:bg-slate-100 rounded-full text-slate-500 transition-colors cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            


            {/* Título do Chamado com botão de copiar */}
            <div className="mb-4 bg-slate-50 border border-slate-200/90 rounded-xl p-3 sm:p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shadow-2xs">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 shrink-0">Título:</span>
                <span className="text-sm font-bold text-slate-800 truncate" title={ticket.title || 'Sem título'}>
                  {ticket.title || '(Sem título informado)'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(ticket.title || '');
                  setCopiedTitle(true);
                  setTimeout(() => setCopiedTitle(false), 2000);
                }}
                disabled={!ticket.title}
                className={cn(
                  "flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg border transition-all cursor-pointer shrink-0 shadow-2xs self-start sm:self-auto",
                  copiedTitle
                    ? "bg-emerald-50 text-emerald-700 border-emerald-300"
                    : "bg-white text-slate-700 border-slate-200 hover:bg-blue-50 hover:text-blue-700 hover:border-blue-200 disabled:opacity-50 disabled:cursor-not-allowed"
                )}
                title="Copiar apenas o título do chamado"
              >
                {copiedTitle ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5 text-slate-500" />}
                <span>{copiedTitle ? 'Título Copiado!' : 'Copiar Título'}</span>
              </button>
            </div>
            
            <div className="flex-1 flex flex-col md:flex-row gap-4 mb-6 min-h-0">
              <div className="flex-1 overflow-y-auto bg-slate-50 border border-slate-200 rounded-lg p-4 flex flex-col">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 pb-3 mb-3 shrink-0">
                  <div className="flex gap-1.5 bg-slate-200/60 p-1 rounded-lg">
                    <button
                      onClick={() => setAiViewMode('preview')}
                      className={cn(
                        "px-3 py-1 rounded-md text-xs font-bold transition-all cursor-pointer",
                        aiViewMode === 'preview'
                          ? "bg-white text-slate-800 shadow-xs"
                          : "text-slate-500 hover:text-slate-700"
                      )}
                    >
                      Visualização Formatada
                    </button>
                    <button
                      onClick={() => setAiViewMode('code')}
                      className={cn(
                        "px-3 py-1 rounded-md text-xs font-bold transition-all cursor-pointer",
                        aiViewMode === 'code'
                          ? "bg-white text-slate-800 shadow-xs"
                          : "text-slate-500 hover:text-slate-700"
                      )}
                    >
                      Texto Completo (Editar)
                    </button>
                  </div>

                  <div className="flex items-center gap-2 self-start sm:self-auto">
                    <button
                      type="button"
                      onClick={handleCopyTextResult}
                      className="flex items-center gap-1.5 text-xs font-bold text-slate-700 hover:text-indigo-600 transition-colors bg-white hover:bg-slate-50 border border-slate-200 px-3 py-1.5 rounded-lg cursor-pointer shadow-2xs"
                      title="Copiar texto limpo (ideal para chamados ou chats)"
                    >
                      {copiedTextResult ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <FileText className="h-3.5 w-3.5 text-indigo-600" />}
                      {copiedTextResult ? <span className="text-emerald-600">Texto Copiado!</span> : <span>Copiar Texto</span>}
                    </button>

                    <button
                      type="button"
                      onClick={handleCopyRawHtml}
                      className="flex items-center gap-1.5 text-xs font-bold text-slate-700 hover:text-purple-600 transition-colors bg-white hover:bg-slate-50 border border-slate-200 px-3 py-1.5 rounded-lg cursor-pointer shadow-2xs"
                      title="Copiar código-fonte HTML formatado (para colar na aba de código-fonte/HTML do chamado)"
                    >
                      {copiedRawHtml ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Code className="h-3.5 w-3.5 text-purple-600" />}
                      {copiedRawHtml ? <span className="text-emerald-600">Código Copiado!</span> : <span>Copiar Código HTML</span>}
                    </button>
                  </div>
                </div>
                <div className="flex-1 min-h-0 overflow-y-auto">
                  {aiViewMode === 'preview' ? (
                    <div className="space-y-3">
                      {(() => {
                        if (ticket.isFormatMicro) {
                          const formattedText = buildFormatMicroTicketText(aiResult, {
                            formatMicroDetails: ticket.formatMicroDetails,
                            escalationDetails: ticket.escalationDetails,
                            ticket: ticket
                          });
                          return (
                            <div className="bg-white rounded-xl border border-indigo-200/90 shadow-2xs p-5 relative">
                              <div className="flex items-center justify-between pb-3 mb-3 border-b border-indigo-50">
                                <span className="font-bold text-sm text-indigo-900 flex items-center gap-2">
                                  <FileText className="h-4 w-4 text-indigo-600" />
                                  Instalação Padrão (Modelo em Texto Puro)
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    navigator.clipboard.writeText(formattedText);
                                    setCopiedTextResult(true);
                                    setTimeout(() => setCopiedTextResult(false), 2000);
                                  }}
                                  className="flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 transition-all cursor-pointer shadow-2xs"
                                >
                                  {copiedTextResult ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                                  <span>{copiedTextResult ? 'Copiado!' : 'Copiar Texto'}</span>
                                </button>
                              </div>
                              <pre className="whitespace-pre-wrap font-mono text-xs text-slate-800 leading-relaxed select-text bg-slate-50 p-4 rounded-lg border border-slate-200 overflow-x-auto">
                                {formattedText}
                              </pre>
                            </div>
                          );
                        }

                        if (ticket.isEscalated) {
                          const escalationHtml = buildEscalationTicketHtml(aiResult, {
                            escalationDetails: ticket.escalationDetails,
                            ticket: ticket
                          });
                          return (
                            <div className="bg-white rounded-xl border border-slate-200/90 shadow-2xs p-4">
                              <div
                                className="select-text leading-relaxed"
                                onCopy={(e) => {
                                  const selection = window.getSelection();
                                  if (selection && selection.toString()) {
                                    e.clipboardData.setData('text/plain', selection.toString());
                                    e.preventDefault();
                                  }
                                }}
                                dangerouslySetInnerHTML={{ __html: escalationHtml }}
                              />
                            </div>
                          );
                        }

                        const parsedSections = parseTicketHtmlSections(aiResult);

                        // Se encontrou as seções, renderiza cada uma em seu próprio card com o botão "Copiar" no topo direito
                        if (parsedSections.length > 0) {
                          // Extrai o bloco de pesquisa de satisfação se existir no HTML original
                          const researchMatch = aiResult?.match(/<!--\{cke_protected\}[\s\S]*?PESQUISA[\s\S]*?<\/div>\s*<\/div>/i) ||
                                                aiResult?.match(/<div[^>]*background:\s*#fffbeb[\s\S]*?<\/div>\s*<\/div>/i);
                          const researchHtml = researchMatch ? researchMatch[0] : null;

                          return (
                            <div className="space-y-3">
                              {parsedSections.map((sec) => {
                                const isCopied = copiedSectionId === sec.id;
                                return (
                                  <div 
                                    key={sec.id}
                                    className="bg-white rounded-xl border border-slate-200/90 shadow-2xs p-4 transition-all hover:border-slate-300 relative group"
                                  >
                                    <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-100">
                                      <span className="font-bold text-sm text-slate-800">
                                        {sec.title}:
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          navigator.clipboard.writeText(sec.content);
                                          setCopiedSectionId(sec.id);
                                          setTimeout(() => setCopiedSectionId(null), 2000);
                                        }}
                                        className={cn(
                                          "flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-md border transition-all cursor-pointer shadow-2xs",
                                          isCopied
                                            ? "bg-emerald-50 text-emerald-700 border-emerald-300"
                                            : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-indigo-50 hover:text-indigo-700 hover:border-indigo-200"
                                        )}
                                        title={`Copiar apenas o texto de: ${sec.title}`}
                                      >
                                        {isCopied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5 opacity-60" />}
                                        <span>{isCopied ? 'Copiado!' : 'Copiar'}</span>
                                      </button>
                                    </div>

                                    {/* Conteúdo formatado com suporte a cópia de texto limpo */}
                                    <div 
                                      className="text-sm text-slate-700 leading-relaxed select-text"
                                      onCopy={(e) => {
                                        const selection = window.getSelection();
                                        if (selection && selection.toString()) {
                                          e.clipboardData.setData('text/plain', selection.toString());
                                          e.preventDefault();
                                        }
                                      }}
                                      dangerouslySetInnerHTML={{ __html: sec.htmlContent || sec.content }}
                                    />
                                  </div>
                                );
                              })}

                              {/* Pesquisa de satisfação ou Assinatura de Escalonamento */}
                              {ticket.isEscalated ? (
                                <div className="rounded-xl border border-slate-200 bg-white p-3.5 text-slate-700 text-xs shadow-2xs">
                                  <p className="font-semibold text-slate-800 mb-1">Atenciosamente,</p>
                                  <p className="text-slate-600">--<br />
                                    <strong><em>{ticket.user?.name || 'Alexandre Magno dos Santos Linhares'}</em></strong><br />
                                    <em>Analista De Suporte Junior<br />
                                    Senado Federal | PRODASEN | COATEN | SEARP<br />
                                    Ramal: (61) 3303- 2000</em>
                                  </p>
                                </div>
                              ) : researchHtml ? (
                                <div 
                                  className="text-sm text-slate-700 leading-relaxed select-text pt-1"
                                  dangerouslySetInnerHTML={{ __html: researchHtml }}
                                />
                              ) : (
                                <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-amber-900 text-xs shadow-2xs">
                                  <div className="font-bold text-amber-950 mb-1">Sua opinião é importante!</div>
                                  <div className="leading-relaxed">
                                    Após o fechamento deste chamado, <em><u>você receberá um novo e-mail com um link para a pesquisa de satisfação</u></em>. Sua participação é muito importante para melhorarmos continuamente nosso atendimento.<br />
                                    <br />
                                    Muito obrigado!
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        }

                        // Fallback: caso o HTML tenha formato não convencional, exibe o container clássico
                        return (
                          <div 
                            className="prose prose-slate max-w-none text-sm text-slate-700 p-4 bg-white rounded-lg border border-slate-200 shadow-xs leading-relaxed select-text"
                            onCopy={(e) => {
                              const selection = window.getSelection();
                              if (selection && selection.toString()) {
                                e.clipboardData.setData('text/plain', selection.toString());
                                e.preventDefault();
                              }
                            }}
                            dangerouslySetInnerHTML={{ __html: aiResult || '' }}
                          />
                        );
                      })()}
                    </div>
                  ) : (
                    <textarea
                      value={aiResult || ''}
                      onChange={(e) => setAiResult(e.target.value)}
                      placeholder="Cole ou edite o código HTML aqui..."
                      className="w-full h-full min-h-[300px] font-mono text-xs text-slate-800 leading-relaxed bg-white rounded-lg border border-slate-200 p-4 shadow-xs focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none"
                    />
                  )}
                </div>
              </div>
              
              <div className="w-full md:w-80 overflow-y-auto bg-slate-50 border border-slate-200 rounded-lg p-4 shrink-0 flex flex-col justify-between">
                <div>
                  <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-3">Dados do Chamado</h4>
                  
                  {ticket.id && ticket.id.trim() && (
                    <div className="p-2.5 rounded-lg border border-slate-200 bg-white shadow-2xs mb-3">
                      <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-0.5">
                        Chamado
                      </span>
                      <span className="text-sm font-semibold text-slate-800">
                        {ticket.id}
                      </span>
                    </div>
                  )}

                  <div className="space-y-4 mt-4">
                    <div>
                      <span className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-0.5">Login de Rede</span>
                      <span className="text-sm font-medium text-slate-800">{ticket.networkLogin || <span className="text-slate-400 italic">Não informado</span>}</span>
                    </div>
                    <div>
                      <span className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-0.5">Ramal</span>
                      <span className="text-sm font-medium text-slate-800">{ticket.extension || <span className="text-slate-400 italic">Não informado</span>}</span>
                    </div>
                    <div>
                      <span className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-0.5">Celular</span>
                      <span className="text-sm font-medium text-slate-800">{ticket.mobile || <span className="text-slate-400 italic">Não informado</span>}</span>
                    </div>
                    <div>
                      <span className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-0.5">Email</span>
                      <span className="text-sm font-medium text-slate-800">{ticket.clientEmail || <span className="text-slate-400 italic">Não informado</span>}</span>
                    </div>
                    <div className="pt-2 border-t border-slate-200">
                      <span className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-0.5">Endereço Lógico</span>
                      <div className="text-sm font-medium text-slate-800 flex flex-col gap-1 mt-1">
                        <span>Micro: {ticket.microLogicalAddress || '-'}</span>
                        <span>Imp: {ticket.printerLogicalAddress || '-'}</span>
                        <span>Mon: {ticket.monitorLogicalAddress || '-'}</span>
                        <span>Outros: {ticket.otherLogicalAddress || '-'}</span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
            
            <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100">
              <button 
                onClick={handleEditResult}
                className="flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-bold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 transition-colors cursor-pointer"
              >
                <Edit3 className="h-4 w-4" />
                Adicionar/editar informações
              </button>
              <button 
                onClick={handleSaveResult}
                className="flex items-center gap-2 px-6 py-2.5 rounded-lg text-sm font-bold text-white bg-blue-600 hover:bg-blue-700 transition-colors shadow-sm cursor-pointer"
              >
                <Save className="h-4 w-4" />
                Gravar chamado
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Searched Solution Modal Overlay */}
      {searchedSolution && (
        <div 
          className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center z-[100] p-4 animate-in fade-in duration-200"
          onClick={() => { setSearchedSolution(null); setSelectedSolutionItem(null); setIsPaused(false); }}
        >
          <div 
            className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-5xl w-full h-[85vh] max-h-[750px] flex flex-col p-6 animate-in zoom-in-95 duration-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-3">
                {selectedSolutionItem && (
                  <button 
                    onClick={() => setSelectedSolutionItem(null)}
                    className="flex items-center gap-1.5 px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-lg transition-colors cursor-pointer"
                    title="Voltar para a lista de soluções"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    Voltar
                  </button>
                )}
                <div>
                  <h3 className="text-lg font-bold text-slate-800 flex items-center gap-2">
                    <Sparkles className="h-5 w-5 text-violet-600" />
                    {selectedSolutionItem ? 'Registro da Base de Conhecimento' : 'Itens da Base Apontados pela IA'}
                  </h3>
                  <p className="text-xs text-slate-500">
                    A IA apenas localizou os registros e links cadastrados no app relacionados ao contexto do chamado.
                  </p>
                </div>
              </div>
              <button 
                onClick={() => { setSearchedSolution(null); setSelectedSolutionItem(null); setIsPaused(false); }}
                className="p-2 hover:bg-slate-100 rounded-full text-slate-500 transition-colors cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            
            <div className="flex-1 overflow-y-auto bg-slate-50 border border-slate-200 rounded-lg p-6 mb-6 min-h-0">
              {selectedSolutionItem ? (
                <div className="space-y-4">
                  {/* Origin Banner */}
                  <div className="p-3 bg-white border border-slate-200 rounded-xl flex items-center justify-between gap-3 shadow-2xs">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Origem cadastrada no app:</span>
                      <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-800 border border-slate-200 uppercase">
                        {selectedSolutionItem.type === 'faq' ? `FAQ #${selectedSolutionItem.item.faqNumber || selectedSolutionItem.item.id}` :
                         selectedSolutionItem.type === 'orientation' ? 'Orientação Técnica' :
                         selectedSolutionItem.type === 'doubt' ? 'Dúvida Técnica' :
                         selectedSolutionItem.type === 'information' ? 'Informativo Técnico' :
                         selectedSolutionItem.type === 'procedure' ? 'Procedimento' : `Chamado Anterior #${selectedSolutionItem.item.id}`}
                      </span>
                    </div>
                    <span className="text-[11px] text-slate-400">
                      ID: {selectedSolutionItem.item.id}
                    </span>
                  </div>

                  {selectedSolutionItem.type === 'faq' && (
                    <>
                      <h4 className="font-bold text-slate-800 mb-2">{selectedSolutionItem.item.name}</h4>
                      <div className="bg-white p-4 rounded-lg border border-slate-200 text-sm">
                        <strong className="block text-slate-600 mb-2">Informação Técnica:</strong>
                        {(selectedSolutionItem.item.technicalInfo || '').includes('<') && (selectedSolutionItem.item.technicalInfo || '').includes('>') ? (
                          <div className="text-slate-700 leading-relaxed [&>p]:mb-2 [&>ul]:list-disc [&>ul]:ml-4 [&>ol]:list-decimal [&>ol]:ml-4" dangerouslySetInnerHTML={{ __html: selectedSolutionItem.item.technicalInfo }} />
                        ) : (
                          <p className="whitespace-pre-wrap font-sans text-slate-700">{selectedSolutionItem.item.technicalInfo}</p>
                        )}
                      </div>
                      {selectedSolutionItem.item.procedure && (
                        <div className="bg-white p-4 rounded-lg border border-slate-200 text-sm mt-4">
                          <strong className="block text-slate-600 mb-2">Procedimento:</strong>
                          {(selectedSolutionItem.item.procedure || '').includes('<') && (selectedSolutionItem.item.procedure || '').includes('>') ? (
                            <div className="text-slate-700 leading-relaxed [&>p]:mb-2 [&>ul]:list-disc [&>ul]:ml-4 [&>ol]:list-decimal [&>ol]:ml-4" dangerouslySetInnerHTML={{ __html: selectedSolutionItem.item.procedure }} />
                          ) : (
                            <p className="whitespace-pre-wrap font-sans text-slate-700">{selectedSolutionItem.item.procedure}</p>
                          )}
                        </div>
                      )}
                    </>
                  )}
                  {selectedSolutionItem.type === 'procedure' && (
                    <>
                      <h4 className="font-bold text-slate-800 mb-2">{selectedSolutionItem.item.name}</h4>
                      <div className="bg-white p-4 rounded-lg border border-slate-200 text-sm">
                        <strong className="block text-slate-600 mb-2">Descrição do Procedimento:</strong>
                        {(selectedSolutionItem.item.description || '').includes('<') && (selectedSolutionItem.item.description || '').includes('>') ? (
                          <div className="text-slate-700 leading-relaxed [&>p]:mb-2 [&>ul]:list-disc [&>ul]:ml-4 [&>ol]:list-decimal [&>ol]:ml-4" dangerouslySetInnerHTML={{ __html: selectedSolutionItem.item.description }} />
                        ) : (
                          <p className="whitespace-pre-wrap font-sans text-slate-700">{selectedSolutionItem.item.description}</p>
                        )}
                      </div>
                    </>
                  )}
                  {selectedSolutionItem.type === 'doubt' && (
                    <>
                      <h4 className="font-bold text-slate-800 mb-2">{selectedSolutionItem.item.title}</h4>
                      <div className="bg-white p-4 rounded-lg border border-slate-200 text-sm">
                        <strong className="block text-slate-600 mb-2">Problema Relatado:</strong>
                        <p className="whitespace-pre-wrap font-sans text-slate-700 mb-4">{selectedSolutionItem.item.problemDescription}</p>
                        {selectedSolutionItem.item.supervisorSolution && (
                          <>
                            <strong className="block text-emerald-700 mb-2">Solução / Orientação da Supervisão:</strong>
                            {(selectedSolutionItem.item.supervisorSolution || '').includes('<') && (selectedSolutionItem.item.supervisorSolution || '').includes('>') ? (
                              <div className="text-slate-700 leading-relaxed [&>p]:mb-2 [&>ul]:list-disc [&>ul]:ml-4 [&>ol]:list-decimal [&>ol]:ml-4" dangerouslySetInnerHTML={{ __html: selectedSolutionItem.item.supervisorSolution }} />
                            ) : (
                              <p className="whitespace-pre-wrap font-sans text-slate-700 bg-emerald-50/50 p-3 rounded-lg border border-emerald-200">{selectedSolutionItem.item.supervisorSolution}</p>
                            )}
                          </>
                        )}
                      </div>
                    </>
                  )}
                  {selectedSolutionItem.type === 'information' && (
                    <>
                      <h4 className="font-bold text-slate-800 mb-2">{selectedSolutionItem.item.title}</h4>
                      <div className="bg-white p-4 rounded-lg border border-slate-200 text-sm">
                        <strong className="block text-slate-600 mb-2">Conteúdo Informativo:</strong>
                        {(selectedSolutionItem.item.content || '').includes('<') && (selectedSolutionItem.item.content || '').includes('>') ? (
                          <div className="text-slate-700 leading-relaxed [&>p]:mb-2 [&>ul]:list-disc [&>ul]:ml-4 [&>ol]:list-decimal [&>ol]:ml-4" dangerouslySetInnerHTML={{ __html: selectedSolutionItem.item.content }} />
                        ) : (
                          <p className="whitespace-pre-wrap font-sans text-slate-700">{selectedSolutionItem.item.content}</p>
                        )}
                      </div>
                    </>
                  )}
                  {selectedSolutionItem.type === 'orientation' && (
                    <>
                      <h4 className="font-bold text-slate-800 mb-2">{selectedSolutionItem.item.name}</h4>
                      <div className="bg-white p-4 rounded-lg border border-slate-200 text-sm">
                        <strong className="block text-slate-600 mb-2">Orientação:</strong>
                        {(selectedSolutionItem.item.description || '').includes('<') && (selectedSolutionItem.item.description || '').includes('>') ? (
                          <div className="text-slate-700 leading-relaxed [&>p]:mb-2 [&>ul]:list-disc [&>ul]:ml-4 [&>ol]:list-decimal [&>ol]:ml-4" dangerouslySetInnerHTML={{ __html: selectedSolutionItem.item.description }} />
                        ) : (
                          <p className="whitespace-pre-wrap font-sans text-slate-700">{selectedSolutionItem.item.description}</p>
                        )}
                      </div>
                    </>
                  )}
                  {selectedSolutionItem.type === 'ticket' && (
                    <>
                      <h4 className="font-bold text-slate-800 mb-2">Chamado {selectedSolutionItem.item.id}</h4>
                      <div className="bg-white p-4 rounded-lg border border-slate-200 text-sm">
                        <strong className="block text-slate-600 mb-2">Relato Inicial:</strong>
                        <p className="whitespace-pre-wrap text-slate-700 mb-4">{selectedSolutionItem.item.description}</p>
                        <strong className="block text-slate-600 mb-2">Estruturação (Solução):</strong>
                        {selectedSolutionItem.item.structuredResult && (
                          selectedSolutionItem.item.structuredResult.includes('<') && selectedSolutionItem.item.structuredResult.includes('>') ? (
                            <div 
                              className="p-4 bg-slate-50 border border-slate-200 rounded-lg text-sm leading-relaxed text-slate-800 [&>p]:mb-2 [&>ul]:list-disc [&>ul]:ml-4 [&>ol]:list-decimal [&>ol]:ml-4"
                              dangerouslySetInnerHTML={{ __html: selectedSolutionItem.item.structuredResult }}
                            />
                          ) : (
                            <p className="whitespace-pre-wrap font-sans text-sm text-slate-700 p-4 bg-slate-50 border border-slate-200 rounded-lg">
                              {selectedSolutionItem.item.structuredResult}
                            </p>
                          )
                        )}
                      </div>
                    </>
                  )}
                </div>
              ) : (
                <div className="space-y-4">
                  {(searchedSolution.faqs.length === 0 && searchedSolution.procedures.length === 0 && searchedSolution.orientations.length === 0 && searchedSolution.technicalDoubts.length === 0 && searchedSolution.informations.length === 0 && searchedSolution.tickets.length === 0) ? (
                    <p className="text-slate-500 text-center py-8">Nenhuma solução encontrada na base de conhecimento com este contexto.</p>
                  ) : (
                    <>
                      {searchedSolution.faqs.length > 0 && (
                        <div>
                          <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">FAQs Relacionadas ({searchedSolution.faqs.length})</h4>
                          <div className="space-y-2">
                            {searchedSolution.faqs.map(faq => (
                              <button
                                key={faq.id}
                                onClick={() => setSelectedSolutionItem({ type: 'faq', item: faq })}
                                className="w-full text-left p-3.5 bg-white border border-slate-200 rounded-xl hover:border-purple-400 hover:shadow-sm transition-all cursor-pointer flex items-center justify-between gap-3 group"
                              >
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2 mb-1">
                                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-purple-50 text-purple-700 border border-purple-200 uppercase">
                                      FAQ #{faq.faqNumber || faq.id}
                                    </span>
                                    {faq.category && (
                                      <span className="text-[10px] text-slate-400 font-medium">
                                        {faq.category}
                                      </span>
                                    )}
                                  </div>
                                  <span className="font-bold text-slate-800 text-sm group-hover:text-purple-700 transition-colors block">
                                    {faq.name}
                                  </span>
                                  <span className="text-xs text-slate-500 truncate block mt-0.5">
                                    {faq.subject ? `${faq.subject} • ` : ''}{faq.service || 'Base de Conhecimento'}
                                  </span>
                                </div>
                                <div className="flex items-center gap-1.5 px-3 py-1.5 bg-purple-50 text-purple-700 rounded-lg text-xs font-bold shrink-0 group-hover:bg-purple-600 group-hover:text-white transition-all">
                                  <span>Abrir</span>
                                  <ExternalLink className="h-3.5 w-3.5" />
                                </div>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                      
                      {searchedSolution.orientations.length > 0 && (
                        <div className="mt-4">
                          <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Orientações Técnicas ({searchedSolution.orientations.length})</h4>
                          <div className="space-y-2">
                            {searchedSolution.orientations.map(ori => (
                              <button
                                key={ori.id}
                                onClick={() => setSelectedSolutionItem({ type: 'orientation', item: ori })}
                                className="w-full text-left p-3.5 bg-white border border-slate-200 rounded-xl hover:border-amber-400 hover:shadow-sm transition-all cursor-pointer flex items-center justify-between gap-3 group"
                              >
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2 mb-1">
                                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200 uppercase">
                                      Orientação
                                    </span>
                                    {ori.category && (
                                      <span className="text-[10px] text-slate-400 font-medium">
                                        {ori.category}
                                      </span>
                                    )}
                                  </div>
                                  <span className="font-bold text-slate-800 text-sm group-hover:text-amber-700 transition-colors block">
                                    {ori.name}
                                  </span>
                                  {ori.description && (
                                    <span className="text-xs text-slate-500 truncate block mt-0.5">
                                      {ori.description.replace(/<[^>]+>/g, ' ')}
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center gap-1.5 px-3 py-1.5 bg-amber-50 text-amber-700 rounded-lg text-xs font-bold shrink-0 group-hover:bg-amber-600 group-hover:text-white transition-all">
                                  <span>Abrir</span>
                                  <ExternalLink className="h-3.5 w-3.5" />
                                </div>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {searchedSolution.technicalDoubts && searchedSolution.technicalDoubts.length > 0 && (
                        <div className="mt-4">
                          <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Dúvidas Técnicas com Supervisão ({searchedSolution.technicalDoubts.length})</h4>
                          <div className="space-y-2">
                            {searchedSolution.technicalDoubts.map(doubt => (
                              <button
                                key={doubt.id}
                                onClick={() => setSelectedSolutionItem({ type: 'doubt', item: doubt })}
                                className="w-full text-left p-3.5 bg-white border border-slate-200 rounded-xl hover:border-emerald-400 hover:shadow-sm transition-all cursor-pointer flex items-center justify-between gap-3 group"
                              >
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2 mb-1">
                                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 uppercase">
                                      Dúvida Esclarecida
                                    </span>
                                    {doubt.category && (
                                      <span className="text-[10px] text-slate-400 font-medium">
                                        {doubt.category}
                                      </span>
                                    )}
                                  </div>
                                  <span className="font-bold text-slate-800 text-sm group-hover:text-emerald-700 transition-colors block">
                                    {doubt.title}
                                  </span>
                                  <span className="text-xs text-slate-500 truncate block mt-0.5">
                                    {doubt.problemDescription}
                                  </span>
                                </div>
                                <div className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-50 text-emerald-700 rounded-lg text-xs font-bold shrink-0 group-hover:bg-emerald-600 group-hover:text-white transition-all">
                                  <span>Abrir</span>
                                  <ExternalLink className="h-3.5 w-3.5" />
                                </div>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {searchedSolution.informations && searchedSolution.informations.length > 0 && (
                        <div className="mt-4">
                          <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Informações Técnicas ({searchedSolution.informations.length})</h4>
                          <div className="space-y-2">
                            {searchedSolution.informations.map(inf => (
                              <button
                                key={inf.id}
                                onClick={() => setSelectedSolutionItem({ type: 'information', item: inf })}
                                className="w-full text-left p-3.5 bg-white border border-slate-200 rounded-xl hover:border-cyan-400 hover:shadow-sm transition-all cursor-pointer flex items-center justify-between gap-3 group"
                              >
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2 mb-1">
                                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-cyan-50 text-cyan-700 border border-cyan-200 uppercase">
                                      Informativo
                                    </span>
                                  </div>
                                  <span className="font-bold text-slate-800 text-sm group-hover:text-cyan-700 transition-colors block">
                                    {inf.title}
                                  </span>
                                  <span className="text-xs text-slate-500 truncate block mt-0.5">
                                    {inf.content?.replace(/<[^>]+>/g, ' ')}
                                  </span>
                                </div>
                                <div className="flex items-center gap-1.5 px-3 py-1.5 bg-cyan-50 text-cyan-700 rounded-lg text-xs font-bold shrink-0 group-hover:bg-cyan-600 group-hover:text-white transition-all">
                                  <span>Abrir</span>
                                  <ExternalLink className="h-3.5 w-3.5" />
                                </div>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {searchedSolution.procedures.length > 0 && (
                        <div className="mt-4">
                          <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Procedimentos ({searchedSolution.procedures.length})</h4>
                          <div className="space-y-2">
                            {searchedSolution.procedures.map(proc => (
                              <button
                                key={proc.id}
                                onClick={() => setSelectedSolutionItem({ type: 'procedure', item: proc })}
                                className="w-full text-left p-3.5 bg-white border border-slate-200 rounded-xl hover:border-blue-400 hover:shadow-sm transition-all cursor-pointer flex items-center justify-between gap-3 group"
                              >
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2 mb-1">
                                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200 uppercase">
                                      Procedimento
                                    </span>
                                    {proc.category && (
                                      <span className="text-[10px] text-slate-400 font-medium">
                                        {proc.category}
                                      </span>
                                    )}
                                  </div>
                                  <span className="font-bold text-slate-800 text-sm group-hover:text-blue-700 transition-colors block">
                                    {proc.name}
                                  </span>
                                </div>
                                <div className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-50 text-blue-700 rounded-lg text-xs font-bold shrink-0 group-hover:bg-blue-600 group-hover:text-white transition-all">
                                  <span>Abrir</span>
                                  <ExternalLink className="h-3.5 w-3.5" />
                                </div>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                      
                      {searchedSolution.tickets.length > 0 && (
                        <div className="mt-4">
                          <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Chamados Anteriores ({searchedSolution.tickets.length})</h4>
                          <div className="space-y-2">
                            {searchedSolution.tickets.map(t => (
                              <button
                                key={t.id}
                                onClick={() => setSelectedSolutionItem({ type: 'ticket', item: t })}
                                className="w-full text-left p-3.5 bg-white border border-slate-200 rounded-xl hover:border-indigo-400 hover:shadow-sm transition-all cursor-pointer flex items-center justify-between gap-3 group"
                              >
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2 mb-1">
                                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200 uppercase">
                                      Chamado #{t.id}
                                    </span>
                                    {t.category && (
                                      <span className="text-[10px] text-slate-400 font-medium">
                                        {t.category}
                                      </span>
                                    )}
                                  </div>
                                  <span className="text-xs text-slate-600 truncate block mt-0.5 group-hover:text-slate-900 transition-colors">
                                    {t.description}
                                  </span>
                                </div>
                                <div className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 text-slate-700 rounded-lg text-xs font-bold shrink-0 group-hover:bg-indigo-600 group-hover:text-white transition-all">
                                  <span>Abrir</span>
                                  <ExternalLink className="h-3.5 w-3.5" />
                                </div>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
            
            <div className="flex items-center justify-between pt-4 border-t border-slate-100">
              {selectedSolutionItem ? (
                <div className="flex items-center gap-2">
                  <button 
                    onClick={() => setSelectedSolutionItem(null)}
                    className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-bold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 transition-colors cursor-pointer"
                  >
                    Voltar para resultados
                  </button>
                  <button 
                    onClick={() => {
                      const item = selectedSolutionItem.item;
                      const textToAppend = selectedSolutionItem.type === 'faq'
                        ? (item.procedure || item.technicalInfo || item.name)
                        : selectedSolutionItem.type === 'procedure'
                        ? (item.description || item.name)
                        : selectedSolutionItem.type === 'orientation'
                        ? (item.description || item.name)
                        : selectedSolutionItem.type === 'doubt'
                        ? (item.supervisorSolution || item.problemDescription || item.title)
                        : selectedSolutionItem.type === 'information'
                        ? (item.content || item.title)
                        : (item.structuredResult || item.description || '');
                      const cleanText = textToAppend.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
                      const current = ticket.description || '';
                      const updated = current.trim() ? `${current}\n\n${cleanText}` : cleanText;
                      handleChange('description', updated);
                      setSearchedSolution(null);
                      setSelectedSolutionItem(null);
                      setIsPaused(false);
                    }}
                    className="flex items-center gap-1.5 px-3.5 py-2 text-white bg-slate-900 hover:bg-slate-800 rounded-lg text-xs font-bold transition-all shadow-xs cursor-pointer"
                    title="Inserir texto da solução na descrição livre do chamado"
                  >
                    <Plus className="h-4 w-4" />
                    Mesclar no Chamado
                  </button>
                  {selectedSolutionItem.type === 'ticket' && selectedSolutionItem.item.structuredResult && (
                    <button
                      onClick={() => {
                        navigator.clipboard.writeText(selectedSolutionItem.item.structuredResult);
                        setCopiedSolutionHtml(true);
                        setTimeout(() => setCopiedSolutionHtml(false), 2000);
                      }}
                      className="flex items-center gap-1.5 px-3.5 py-2 text-blue-600 hover:text-blue-800 bg-white hover:bg-blue-50 border border-blue-200 rounded-lg text-xs font-bold transition-all shadow-xs cursor-pointer"
                      title="Copiar código HTML da solução"
                    >
                      {copiedSolutionHtml ? <Check className="h-4 w-4 text-emerald-600" /> : <Code className="h-4 w-4" />}
                      {copiedSolutionHtml ? 'HTML Copiado!' : 'Copiar HTML'}
                    </button>
                  )}
                  {selectedSolutionItem.type === 'ticket' && (
                    <button
                      onClick={() => {
                        const cleanText = (selectedSolutionItem.item.structuredResult || selectedSolutionItem.item.description || '').replace(/<[^>]*>/g, '');
                        navigator.clipboard.writeText(cleanText);
                        setCopiedSolutionText(true);
                        setTimeout(() => setCopiedSolutionText(false), 2000);
                      }}
                      className="flex items-center gap-1.5 px-3.5 py-2 text-slate-600 hover:text-slate-800 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg text-xs font-bold transition-all shadow-xs cursor-pointer"
                      title="Copiar texto da solução"
                    >
                      {copiedSolutionText ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
                      {copiedSolutionText ? 'Texto Copiado!' : 'Copiar Texto'}
                    </button>
                  )}
                </div>
              ) : <div />}
              <button 
                onClick={() => { setSearchedSolution(null); setSelectedSolutionItem(null); setIsPaused(false); }}
                className="flex items-center gap-2 px-6 py-2.5 rounded-lg text-sm font-bold text-white bg-blue-600 hover:bg-blue-700 transition-colors shadow-sm ml-auto cursor-pointer"
              >
                Voltar ao chamado
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Validation Error Banner */}
      {validationError && (
        <div className="mb-6 p-4 bg-red-50 border-2 border-red-400 text-red-900 rounded-xl flex items-center justify-between shadow-sm animate-in fade-in slide-in-from-top-2 duration-200">
          <div className="flex items-center gap-3 font-bold text-sm">
            <AlertTriangle className="h-5 w-5 text-red-600 shrink-0" />
            <span>{validationError}</span>
          </div>
          <button 
            type="button"
            onClick={() => setValidationError(null)}
            className="p-1 hover:bg-red-100 rounded-lg text-red-700 transition-colors cursor-pointer"
            title="Fechar aviso"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center justify-end gap-4 mb-6 pb-4 border-b border-slate-100">
        <div className="flex items-center gap-4 text-sm text-slate-600 flex-wrap w-full justify-between sm:justify-end">
          <div className="flex items-center gap-2 bg-slate-100 px-3 py-1.5 rounded-md font-bold text-slate-700">
            {formatTime(ticket.durationSeconds)}
          </div>
          <button 
            type="button"
            onClick={() => {
              setIsPaused(!isPaused);
              onUpdate({ ...ticket, isPaused: !isPaused });
            }}
            className="flex items-center gap-1.5 hover:text-blue-600 transition-colors font-medium cursor-pointer"
          >
            {isPaused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
            {isPaused ? 'Retomar' : 'Pausar'}
          </button>
          <button 
            type="button"
            onClick={() => onDuplicate(ticket)}
            className="flex items-center gap-1.5 hover:text-blue-600 transition-colors font-medium cursor-pointer">
            <Copy className="h-4 w-4" />
            Duplicar
          </button>
          <span className="text-slate-400 text-xs">Rascunho salvo no navegador</span>
        </div>
      </div>

      <div className="space-y-6">
        {/* Caixa de Título do Chamado com Gerador de Título IA */}
        <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-4 shadow-2xs">
          <label className="block text-slate-700 text-xs font-bold uppercase tracking-wider mb-2 flex items-center justify-between">
            <span className="flex items-center gap-1.5">
              <Edit3 className="h-4 w-4 text-blue-600" />
              Título / Assunto do Chamado
            </span>
            {ticket.title && (
              <span className="text-[11px] font-normal text-slate-400 font-sans normal-case">
                {ticket.title.length} caracteres
              </span>
            )}
          </label>
          <div className="flex flex-col sm:flex-row gap-2.5">
            <input 
              type="text" 
              value={ticket.title || ''}
              onChange={(e) => handleChange('title', e.target.value)}
              placeholder="Digite o título do chamado ou clique em 'Gerar Título (IA)' para aprimorá-lo..."
              className="flex-1 p-2.5 rounded-lg border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm font-medium text-slate-800 placeholder:text-slate-400 shadow-2xs" 
            />
            <button
              type="button"
              onClick={handleGenerateTitle}
              disabled={isGeneratingTitle || (!ticket.title?.trim() && !ticket.description?.trim())}
              className="flex items-center justify-center gap-2 px-4 py-2.5 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white rounded-lg text-sm font-bold shadow-xs transition-all disabled:opacity-50 disabled:cursor-not-allowed shrink-0 cursor-pointer active:scale-95"
              title="Aperte para transformar e aperfeiçoar o título em linguagem técnica e profissional usando IA"
            >
              {isGeneratingTitle ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Sparkles className="h-4 w-4 text-amber-300" />
              )}
              <span>{isGeneratingTitle ? 'Gerando Título...' : 'Gerar Título (IA)'}</span>
            </button>
          </div>
          <p className="text-[11px] text-slate-500 mt-2 flex items-center gap-1">
            <Info className="h-3.5 w-3.5 text-slate-400 shrink-0" />
            Digite um título rascunho ou clique em <strong>Gerar Título (IA)</strong> para transformá-lo em uma versão técnica e formal.
          </p>
        </div>

        {/* Campo Chamado (Número do Chamado) posicionado abaixo de Título / Assunto */}
        <div>
          <label htmlFor="ticket-id-field" className="block text-slate-500 text-xs font-bold uppercase tracking-wider mb-2">
            Chamado
          </label>
          <div className="relative">
            <input 
              id="ticket-id-field"
              type="text" 
              value={ticket.id || ''}
              onChange={(e) => {
                handleChange('id', e.target.value);
                if (validationError && e.target.value.trim()) {
                  setValidationError(null);
                }
              }}
              placeholder="Digite o nº do chamado (opcional)..."
              className="w-full sm:w-80 p-2.5 rounded-lg border border-slate-200 hover:border-slate-300 text-sm font-bold text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 shadow-2xs transition-all placeholder:font-normal placeholder:text-slate-400"
            />
          </div>
        </div>

        <div className="grid grid-cols-4 gap-4">
          <div>
            <label className="block text-slate-500 text-xs font-bold uppercase tracking-wider mb-2">Login de rede</label>
            <input 
              type="text" 
              value={ticket.networkLogin}
              onChange={(e) => handleChange('networkLogin', e.target.value)}
              className="w-full p-2.5 rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm" 
            />
          </div>
          <div>
            <label className="block text-slate-500 text-xs font-bold uppercase tracking-wider mb-2">Ramal</label>
            <input 
              type="text" 
              value={ticket.extension}
              onChange={(e) => handleChange('extension', e.target.value)}
              className="w-full p-2.5 rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm" 
            />
          </div>
          <div>
            <label className="block text-slate-500 text-xs font-bold uppercase tracking-wider mb-2">Celular</label>
            <input 
              type="text" 
              value={ticket.mobile}
              onChange={(e) => handleChange('mobile', e.target.value)}
              className="w-full p-2.5 rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm" 
            />
          </div>
          <div>
            <label className="block text-slate-500 text-xs font-bold uppercase tracking-wider mb-2">Email</label>
            <input 
              type="email" 
              value={ticket.clientEmail || ''}
              onChange={(e) => handleChange('clientEmail', e.target.value)}
              className="w-full p-2.5 rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm" 
            />
          </div>
        </div>

        <div className="grid grid-cols-4 gap-4">
          <div>
            <label className="block text-slate-500 text-xs font-bold uppercase tracking-wider mb-2">End. lógico micro</label>
            <input 
              type="text" 
              value={ticket.microLogicalAddress}
              onChange={(e) => handleChange('microLogicalAddress', e.target.value)}
              className="w-full p-2.5 rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm" 
            />
          </div>
          <div>
            <label className="block text-slate-500 text-xs font-bold uppercase tracking-wider mb-2">End. lógico impressora</label>
            <input 
              type="text" 
              value={ticket.printerLogicalAddress}
              onChange={(e) => handleChange('printerLogicalAddress', e.target.value)}
              className="w-full p-2.5 rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm" 
            />
          </div>
          <div>
            <label className="block text-slate-500 text-xs font-bold uppercase tracking-wider mb-2">End. lógico monitor</label>
            <input 
              type="text" 
              value={ticket.monitorLogicalAddress}
              onChange={(e) => handleChange('monitorLogicalAddress', e.target.value)}
              className="w-full p-2.5 rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm" 
            />
          </div>
          <div>
            <label className="block text-slate-500 text-xs font-bold uppercase tracking-wider mb-2">End. lógico (Outros)</label>
            <input 
              type="text" 
              value={ticket.otherLogicalAddress || ''}
              onChange={(e) => handleChange('otherLogicalAddress', e.target.value)}
              className="w-full p-2.5 rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm" 
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4 mb-6">
          <div>
            <label className="block text-slate-500 text-xs font-bold uppercase tracking-wider mb-2">Categoria</label>
            {isAddingCategory ? (
              <div className="flex gap-2">
                <input
                  type="text"
                  autoFocus
                  value={newCategory}
                  onChange={e => setNewCategory(e.target.value)}
                  className="w-full p-2.5 rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
                  placeholder="Nova categoria..."
                />
                <button 
                  onClick={() => {
                    if (newCategory.trim() && !appSettings.categories.includes(newCategory.trim())) {
                      onUpdateSettings({ ...appSettings, categories: [...appSettings.categories, newCategory.trim()] });
                      handleChange('category', newCategory.trim());
                    } else if (appSettings.categories.includes(newCategory.trim())) {
                      handleChange('category', newCategory.trim());
                    }
                    setIsAddingCategory(false);
                    setNewCategory('');
                  }} 
                  className="px-3 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors"
                >
                  Confirmar
                </button>
                <button 
                  onClick={() => setIsAddingCategory(false)} 
                  className="px-3 bg-slate-200 text-slate-600 rounded-lg hover:bg-slate-300 transition-colors"
                >
                  Cancelar
                </button>
              </div>
            ) : (
              <div className="flex gap-2">
                <select
                  value={ticket.category || ''}
                  onChange={(e) => handleChange('category', e.target.value)}
                  className="w-full p-2.5 rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm bg-white"
                >
                  <option value="">Selecione uma categoria...</option>
                  {appSettings.categories.map(cat => (
                    <option key={cat} value={cat}>{cat}</option>
                  ))}
                </select>
                <button 
                  onClick={() => setIsAddingCategory(true)} 
                  className="px-4 border border-slate-200 text-slate-600 rounded-lg hover:bg-slate-50 transition-colors flex items-center justify-center font-bold text-sm"
                >
                  + Adicionar
                </button>
              </div>
            )}
          </div>
          <div>
            <label className="block text-slate-500 text-xs font-bold uppercase tracking-wider mb-2">Associar FAQ (Opcional)</label>
            <select
              value={ticket.associatedFaqId || ''}
              onChange={(e) => handleChange('associatedFaqId', e.target.value)}
              className="w-full p-2.5 rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm bg-white"
            >
              <option value="">Nenhuma FAQ associada</option>
              {(appSettings.faqs || []).map(faq => (
                <option key={faq.id} value={faq.id}>{faq.faqNumber || faq.id} - {faq.name}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="mb-6 bg-slate-50 border border-slate-100 rounded-lg p-4">
          <div className="flex flex-col sm:flex-row gap-6 mb-2">
            <label className="flex items-center cursor-pointer relative">
              <input 
                type="checkbox" 
                className="sr-only" 
                checked={ticket.isEscalated || false} 
                onChange={(e) => {
                  const checked = e.target.checked;
                  handleChange('isEscalated', checked);
                  if (checked && !ticket.escalationDetails) {
                    const contatoParts = [];
                    if (ticket.extension) contatoParts.push(`Ramal: ${ticket.extension}`);
                    if (ticket.mobile) contatoParts.push(`Celular: ${ticket.mobile}`);
                    const contato = contatoParts.join(' / ');
                    
                    handleChange('escalationDetails', {
                      setor: '',
                      edificio: '',
                      complemento: '',
                      pontoReferencia: '',
                      contato: contato,
                      setorAbertoFechado: '',
                      local: 'Senado'
                    });
                  }
                }} 
              />
              <div className={`relative w-11 h-6 rounded-full transition-colors ${ticket.isEscalated ? 'bg-indigo-600' : 'bg-slate-300'}`}>
                <div className={`absolute top-1 left-1 bg-white w-4 h-4 rounded-full transition-transform ${ticket.isEscalated ? 'translate-x-5' : ''}`}></div>
              </div>
              <span className="ml-3 text-sm font-bold text-slate-700">Escalonamento</span>
            </label>

            <label className="flex items-center cursor-pointer relative">
              <input 
                type="checkbox" 
                className="sr-only" 
                checked={ticket.isFormatMicro || false} 
                onChange={(e) => {
                  const checked = e.target.checked;
                  handleChange('isFormatMicro', checked);
                  if (checked) {
                    if (!ticket.formatMicroDetails) {
                      handleChange('formatMicroDetails', {
                        motivo: '',
                        motivoLentidao: false,
                        motivoTrocaMicro: false,
                        motivoOutrosCheck: false,
                        motivoOutros: '',
                        autorizacaoChefe: '',
                        outrosClientes: '',
                        necessitaBackup: ''
                      });
                    }
                    if (!ticket.escalationDetails) {
                      handleChange('escalationDetails', {
                        setor: '',
                        edificio: '',
                        complemento: '',
                        pontoReferencia: '',
                        contato: '',
                        setorAbertoFechado: '',
                        local: ''
                      });
                    }
                  }
                }} 
              />
              <div className={`relative w-11 h-6 rounded-full transition-colors ${ticket.isFormatMicro ? 'bg-indigo-600' : 'bg-slate-300'}`}>
                <div className={`absolute top-1 left-1 bg-white w-4 h-4 rounded-full transition-transform ${ticket.isFormatMicro ? 'translate-x-5' : ''}`}></div>
              </div>
              <span className="ml-3 text-sm font-bold text-slate-700">Instalação padrão (Formatar Micro)</span>
            </label>
          </div>
          
          {ticket.isEscalated && ticket.escalationDetails && (
            <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4 bg-white p-4 rounded-lg border border-indigo-100">
               <div className="col-span-1 md:col-span-2">
                 <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Dados do Escalonamento</h4>
                 
                 {/* Opção Aposentado */}
                 <div className="flex items-center gap-2 mb-3 bg-indigo-50/70 border border-indigo-200/70 p-2.5 rounded-lg">
                   <label className="flex items-center gap-2 cursor-pointer text-xs font-bold text-indigo-950 select-none">
                     <input
                       type="checkbox"
                       checked={!!ticket.escalationDetails.isAposentado}
                       onChange={(e) => handleChange('escalationDetails', {
                         ...ticket.escalationDetails!,
                         isAposentado: e.target.checked
                       })}
                       className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500 border-indigo-300 cursor-pointer"
                     />
                     <span>Cliente Aposentado</span>
                   </label>
                   <span className="text-[11px] text-indigo-700 font-normal">
                     (se marcado, exibe e registra apenas o campo de contato)
                   </span>
                 </div>
               </div>

               {ticket.escalationDetails.isAposentado ? (
                 <div className="col-span-1 md:col-span-2">
                   <label className="block text-slate-600 text-xs font-bold uppercase tracking-wider mb-1">
                     Contato (Telefone / Celular / E-mail)
                   </label>
                   <input
                     type="text"
                     value={ticket.escalationDetails.contato}
                     onChange={(e) => handleChange('escalationDetails', { ...ticket.escalationDetails!, contato: e.target.value })}
                     placeholder="Informe telefone, ramal ou e-mail de contato do aposentado..."
                     className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 shadow-2xs"
                     autoFocus
                   />
                 </div>
               ) : (
                 <>
                   <div>
                      <label className="block text-slate-500 text-[10px] font-bold uppercase tracking-wider mb-1">Setor</label>
                      <input
                        type="text"
                        value={ticket.escalationDetails.setor || ''}
                        onChange={(e) => handleChange('escalationDetails', { ...ticket.escalationDetails!, setor: e.target.value })}
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                      />
                   </div>
                   <div>
                      <label className="block text-slate-500 text-[10px] font-bold uppercase tracking-wider mb-1">Edifício</label>
                      <input
                        type="text"
                        value={ticket.escalationDetails.edificio}
                        onChange={(e) => handleChange('escalationDetails', { ...ticket.escalationDetails!, edificio: e.target.value })}
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                      />
                   </div>
                   <div>
                      <label className="block text-slate-500 text-[10px] font-bold uppercase tracking-wider mb-1">Complemento</label>
                      <input
                        type="text"
                        value={ticket.escalationDetails.complemento}
                        onChange={(e) => handleChange('escalationDetails', { ...ticket.escalationDetails!, complemento: e.target.value })}
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                      />
                   </div>
                   <div className="md:col-span-2">
                      <label className="block text-slate-500 text-[10px] font-bold uppercase tracking-wider mb-1">Ponto de referência</label>
                      <input
                        type="text"
                        value={ticket.escalationDetails.pontoReferencia}
                        onChange={(e) => handleChange('escalationDetails', { ...ticket.escalationDetails!, pontoReferencia: e.target.value })}
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                      />
                   </div>
                   <div>
                      <label className="block text-slate-500 text-[10px] font-bold uppercase tracking-wider mb-1">Contato</label>
                      <input
                        type="text"
                        value={ticket.escalationDetails.contato}
                        onChange={(e) => handleChange('escalationDetails', { ...ticket.escalationDetails!, contato: e.target.value })}
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                      />
                   </div>
                   
                   <div>
                      <label className="block text-slate-500 text-[10px] font-bold uppercase tracking-wider mb-1">Setor</label>
                      <div className="flex items-center gap-4 h-[38px] px-3 bg-slate-50 border border-slate-200 rounded-lg">
                        <label className="flex items-center gap-1.5 cursor-pointer">
                          <input type="radio" name={`setor-${ticket.id}`} checked={ticket.escalationDetails.setorAbertoFechado === 'Aberto'} onChange={() => handleChange('escalationDetails', { ...ticket.escalationDetails!, setorAbertoFechado: 'Aberto' })} className="text-indigo-600 focus:ring-indigo-500" />
                          <span className="text-sm text-slate-700">Aberto</span>
                        </label>
                        <label className="flex items-center gap-1.5 cursor-pointer">
                          <input type="radio" name={`setor-${ticket.id}`} checked={ticket.escalationDetails.setorAbertoFechado === 'Fechado'} onChange={() => handleChange('escalationDetails', { ...ticket.escalationDetails!, setorAbertoFechado: 'Fechado' })} className="text-indigo-600 focus:ring-indigo-500" />
                          <span className="text-sm text-slate-700">Fechado</span>
                        </label>
                      </div>
                   </div>
                   
                   <div className="md:col-span-2">
                      <label className="block text-slate-500 text-[10px] font-bold uppercase tracking-wider mb-1">Local</label>
                      <div className="flex items-center gap-4 h-[38px] px-3 bg-slate-50 border border-slate-200 rounded-lg">
                        <label className="flex items-center gap-1.5 cursor-pointer">
                          <input type="radio" name={`local-${ticket.id}`} checked={ticket.escalationDetails.local === 'Teletrabalho'} onChange={() => handleChange('escalationDetails', { ...ticket.escalationDetails!, local: 'Teletrabalho' })} className="text-indigo-600 focus:ring-indigo-500" />
                          <span className="text-sm text-slate-700">Teletrabalho</span>
                        </label>
                        <label className="flex items-center gap-1.5 cursor-pointer">
                          <input type="radio" name={`local-${ticket.id}`} checked={ticket.escalationDetails.local === 'Senado'} onChange={() => handleChange('escalationDetails', { ...ticket.escalationDetails!, local: 'Senado' })} className="text-indigo-600 focus:ring-indigo-500" />
                          <span className="text-sm text-slate-700">Senado</span>
                        </label>
                        <label className="flex items-center gap-1.5 cursor-pointer">
                          <input type="radio" name={`local-${ticket.id}`} checked={ticket.escalationDetails.local === 'Externo'} onChange={() => handleChange('escalationDetails', { ...ticket.escalationDetails!, local: 'Externo' })} className="text-indigo-600 focus:ring-indigo-500" />
                          <span className="text-sm text-slate-700">Externo</span>
                        </label>
                      </div>
                   </div>
                 </>
               )}
             </div>
           )}

          {ticket.isFormatMicro && ticket.formatMicroDetails && (
            <div className="mt-4 bg-white p-4 rounded-lg border border-indigo-200 animate-in fade-in duration-200 space-y-4">
              <div className="border-b border-indigo-100 pb-2">
                <h4 className="text-xs font-bold text-indigo-900 uppercase tracking-wider">
                  Checklist da Instalação Padrão (Formatar Micro)
                </h4>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Preencha os itens abaixo. O chamado será gerado em texto puro exatamente no modelo padronizado.
                </p>
              </div>

              {/* Motivo da solicitação com checkboxes */}
              <div>
                <label className="block text-slate-600 text-xs font-bold uppercase tracking-wider mb-2">
                  Motivo da solicitação:
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="flex items-center gap-2 text-xs text-slate-700 font-medium cursor-pointer bg-slate-50 p-2.5 rounded-lg border border-slate-200 hover:bg-indigo-50/50">
                    <input
                      type="checkbox"
                      checked={!!ticket.formatMicroDetails.motivoLentidao || ticket.formatMicroDetails.motivo === 'Lentidão'}
                      onChange={(e) => handleChange('formatMicroDetails', {
                        ...ticket.formatMicroDetails!,
                        motivoLentidao: e.target.checked
                      })}
                      className="rounded text-indigo-600 focus:ring-indigo-500 h-4 w-4"
                    />
                    <span>Lentidão</span>
                  </label>

                  <label className="flex items-center gap-2 text-xs text-slate-700 font-medium cursor-pointer bg-slate-50 p-2.5 rounded-lg border border-slate-200 hover:bg-indigo-50/50">
                    <input
                      type="checkbox"
                      checked={!!ticket.formatMicroDetails.motivoTrocaMicro || ticket.formatMicroDetails.motivo === 'Troca de micro'}
                      onChange={(e) => handleChange('formatMicroDetails', {
                        ...ticket.formatMicroDetails!,
                        motivoTrocaMicro: e.target.checked
                      })}
                      className="rounded text-indigo-600 focus:ring-indigo-500 h-4 w-4"
                    />
                    <span>Troca de micro</span>
                  </label>

                  <label className="flex items-center gap-2 text-xs text-slate-700 font-medium cursor-pointer bg-slate-50 p-2.5 rounded-lg border border-slate-200 hover:bg-indigo-50/50">
                    <input
                      type="checkbox"
                      checked={!!ticket.formatMicroDetails.motivoOutrosCheck || ticket.formatMicroDetails.motivo === 'Outros' || !!ticket.formatMicroDetails.motivoOutros}
                      onChange={(e) => handleChange('formatMicroDetails', {
                        ...ticket.formatMicroDetails!,
                        motivoOutrosCheck: e.target.checked
                      })}
                      className="rounded text-indigo-600 focus:ring-indigo-500 h-4 w-4"
                    />
                    <span>Outros</span>
                  </label>
                </div>

                {(ticket.formatMicroDetails.motivoOutrosCheck || ticket.formatMicroDetails.motivo === 'Outros' || !!ticket.formatMicroDetails.motivoOutros) && (
                  <input
                    type="text"
                    value={ticket.formatMicroDetails.motivoOutros || ''}
                    onChange={(e) => handleChange('formatMicroDetails', { ...ticket.formatMicroDetails!, motivoOutros: e.target.value })}
                    placeholder="Especifique o outro motivo (ex: Apresentando erros no sistema Windows 10)..."
                    className="w-full mt-2 px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                )}
              </div>

              {/* Perguntas de Validação */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2 border-t border-slate-100">
                <div>
                  <label className="block text-slate-600 text-[11px] font-bold uppercase tracking-wider mb-1.5">
                    Autorização do chefe do setor:
                  </label>
                  <div className="flex gap-4">
                    <label className="flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer font-medium">
                      <input
                        type="radio"
                        name={`autorizacao-${ticket.id}`}
                        checked={ticket.formatMicroDetails.autorizacaoChefe === 'Sim'}
                        onChange={() => handleChange('formatMicroDetails', { ...ticket.formatMicroDetails!, autorizacaoChefe: 'Sim' })}
                        className="text-indigo-600 focus:ring-indigo-500"
                      />
                      Sim
                    </label>
                    <label className="flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer font-medium">
                      <input
                        type="radio"
                        name={`autorizacao-${ticket.id}`}
                        checked={ticket.formatMicroDetails.autorizacaoChefe === 'Não'}
                        onChange={() => handleChange('formatMicroDetails', { ...ticket.formatMicroDetails!, autorizacaoChefe: 'Não' })}
                        className="text-indigo-600 focus:ring-indigo-500"
                      />
                      Não
                    </label>
                  </div>
                </div>

                <div>
                  <label className="block text-slate-600 text-[11px] font-bold uppercase tracking-wider mb-1.5">
                    Outros clientes utilizam o micro:
                  </label>
                  <div className="flex gap-4">
                    <label className="flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer font-medium">
                      <input
                        type="radio"
                        name={`outrosClientes-${ticket.id}`}
                        checked={ticket.formatMicroDetails.outrosClientes === 'Sim'}
                        onChange={() => handleChange('formatMicroDetails', { ...ticket.formatMicroDetails!, outrosClientes: 'Sim' })}
                        className="text-indigo-600 focus:ring-indigo-500"
                      />
                      Sim
                    </label>
                    <label className="flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer font-medium">
                      <input
                        type="radio"
                        name={`outrosClientes-${ticket.id}`}
                        checked={ticket.formatMicroDetails.outrosClientes === 'Não'}
                        onChange={() => handleChange('formatMicroDetails', { ...ticket.formatMicroDetails!, outrosClientes: 'Não' })}
                        className="text-indigo-600 focus:ring-indigo-500"
                      />
                      Não
                    </label>
                  </div>
                </div>

                <div>
                  <label className="block text-slate-600 text-[11px] font-bold uppercase tracking-wider mb-1.5">
                    Necessita de backup:
                  </label>
                  <div className="flex gap-4">
                    <label className="flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer font-medium">
                      <input
                        type="radio"
                        name={`backup-${ticket.id}`}
                        checked={ticket.formatMicroDetails.necessitaBackup === 'Sim'}
                        onChange={() => handleChange('formatMicroDetails', { ...ticket.formatMicroDetails!, necessitaBackup: 'Sim' })}
                        className="text-indigo-600 focus:ring-indigo-500"
                      />
                      Sim
                    </label>
                    <label className="flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer font-medium">
                      <input
                        type="radio"
                        name={`backup-${ticket.id}`}
                        checked={ticket.formatMicroDetails.necessitaBackup === 'Não'}
                        onChange={() => handleChange('formatMicroDetails', { ...ticket.formatMicroDetails!, necessitaBackup: 'Não' })}
                        className="text-indigo-600 focus:ring-indigo-500"
                      />
                      Não
                    </label>
                  </div>
                </div>
              </div>

              {/* Localização do Equipamento (se Escalonamento não estiver ativo) */}
              {!ticket.isEscalated && ticket.escalationDetails && (
                <div className="pt-3 border-t border-slate-100">
                  <h5 className="text-xs font-bold text-slate-600 uppercase tracking-wider mb-3">
                    Localização do Equipamento:
                  </h5>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-slate-500 text-[10px] font-bold uppercase tracking-wider mb-1">Setor</label>
                      <input
                        type="text"
                        value={ticket.escalationDetails.setor || ''}
                        onChange={(e) => handleChange('escalationDetails', { ...ticket.escalationDetails!, setor: e.target.value })}
                        placeholder="Ex: Projetos ENGEMIL"
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-500 text-[10px] font-bold uppercase tracking-wider mb-1">Edifício</label>
                      <input
                        type="text"
                        value={ticket.escalationDetails.edificio || ''}
                        onChange={(e) => handleChange('escalationDetails', { ...ticket.escalationDetails!, edificio: e.target.value })}
                        placeholder="Ex: PRODASEN - Ala E"
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-500 text-[10px] font-bold uppercase tracking-wider mb-1">Complemento</label>
                      <input
                        type="text"
                        value={ticket.escalationDetails.complemento || ''}
                        onChange={(e) => handleChange('escalationDetails', { ...ticket.escalationDetails!, complemento: e.target.value })}
                        placeholder="Ex: Sala do ENGEMIL"
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-500 text-[10px] font-bold uppercase tracking-wider mb-1">Ponto de referência</label>
                      <input
                        type="text"
                        value={ticket.escalationDetails.pontoReferencia || ''}
                        onChange={(e) => handleChange('escalationDetails', { ...ticket.escalationDetails!, pontoReferencia: e.target.value })}
                        placeholder="Ex: Ao lado do refeitorio"
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-500 text-[10px] font-bold uppercase tracking-wider mb-1">Contato</label>
                      <input
                        type="text"
                        value={ticket.escalationDetails.contato || ''}
                        onChange={(e) => handleChange('escalationDetails', { ...ticket.escalationDetails!, contato: e.target.value })}
                        placeholder="Ex: 3030"
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-500 text-[10px] font-bold uppercase tracking-wider mb-1">Setor</label>
                      <div className="flex items-center gap-4 h-[38px] px-3 bg-slate-50 border border-slate-200 rounded-lg">
                        <label className="flex items-center gap-1.5 cursor-pointer">
                          <input type="radio" name={`format-setor-${ticket.id}`} checked={ticket.escalationDetails.setorAbertoFechado === 'Aberto'} onChange={() => handleChange('escalationDetails', { ...ticket.escalationDetails!, setorAbertoFechado: 'Aberto' })} className="text-indigo-600 focus:ring-indigo-500" />
                          <span className="text-sm text-slate-700">Aberto</span>
                        </label>
                        <label className="flex items-center gap-1.5 cursor-pointer">
                          <input type="radio" name={`format-setor-${ticket.id}`} checked={ticket.escalationDetails.setorAbertoFechado === 'Fechado'} onChange={() => handleChange('escalationDetails', { ...ticket.escalationDetails!, setorAbertoFechado: 'Fechado' })} className="text-indigo-600 focus:ring-indigo-500" />
                          <span className="text-sm text-slate-700">Fechado</span>
                        </label>
                      </div>
                    </div>
                    <div className="md:col-span-2">
                      <label className="block text-slate-500 text-[10px] font-bold uppercase tracking-wider mb-1">Local</label>
                      <div className="flex items-center gap-4 h-[38px] px-3 bg-slate-50 border border-slate-200 rounded-lg">
                        <label className="flex items-center gap-1.5 cursor-pointer">
                          <input type="radio" name={`format-local-${ticket.id}`} checked={ticket.escalationDetails.local === 'Teletrabalho'} onChange={() => handleChange('escalationDetails', { ...ticket.escalationDetails!, local: 'Teletrabalho' })} className="text-indigo-600 focus:ring-indigo-500" />
                          <span className="text-sm text-slate-700">Teletrabalho</span>
                        </label>
                        <label className="flex items-center gap-1.5 cursor-pointer">
                          <input type="radio" name={`format-local-${ticket.id}`} checked={ticket.escalationDetails.local === 'Senado'} onChange={() => handleChange('escalationDetails', { ...ticket.escalationDetails!, local: 'Senado' })} className="text-indigo-600 focus:ring-indigo-500" />
                          <span className="text-sm text-slate-700">Senado</span>
                        </label>
                        <label className="flex items-center gap-1.5 cursor-pointer">
                          <input type="radio" name={`format-local-${ticket.id}`} checked={ticket.escalationDetails.local === 'Externo'} onChange={() => handleChange('escalationDetails', { ...ticket.escalationDetails!, local: 'Externo' })} className="text-indigo-600 focus:ring-indigo-500" />
                          <span className="text-sm text-slate-700">Externo</span>
                        </label>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div>
          <div className="flex flex-col">
            <label className="block text-slate-500 text-xs font-bold uppercase tracking-wider mb-2">
              Descrição livre
            </label>
            <textarea 
              value={ticket.description}
              onChange={(e) => handleChange('description', e.target.value)}
              placeholder="Descreva a demanda, a solicitação e a tratativa/solução..."
              className="w-full min-h-[160px] p-3 rounded-lg border border-amber-200 bg-amber-50/40 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-amber-500 resize-y text-sm transition-colors"
            />
            <div className="flex justify-end mt-2 mb-4 gap-2">
              <button 
                type="button"
                onClick={() => {
                  setPredefinedSearchTerm('');
                  setShowPredefinedSolutions(true);
                }}
                className="flex items-center gap-1.5 px-3 py-1.5 border border-emerald-200 bg-emerald-50/70 text-sm font-semibold text-emerald-700 rounded-lg hover:bg-emerald-100/80 hover:text-emerald-800 transition-colors shadow-2xs cursor-pointer"
                title="Ver e aplicar soluções padrão cadastradas"
              >
                <BookOpen className="h-3.5 w-3.5 text-emerald-600" />
                Soluções Padrão
              </button>

              <button 
                type="button"
                onClick={() => setShowNoAiSolutionModal(true)}
                className="flex items-center gap-1.5 px-3 py-1.5 border border-blue-200 bg-blue-50/60 text-sm font-semibold text-blue-700 rounded-lg hover:bg-blue-100/80 hover:text-blue-800 transition-colors shadow-2xs cursor-pointer"
                title="Buscar soluções em FAQs, orientações e chamados sem gastar IA"
              >
                <Search className="h-3.5 w-3.5 text-blue-600" />
                Buscar Solução (Sem IA)
              </button>

              <button 
                type="button"
                onClick={handleSearchSolution}
                disabled={isSearchingSolution || !ticket.description.trim()}
                className="flex items-center gap-1.5 px-3.5 py-1.5 border border-violet-200 bg-violet-50/70 text-sm font-semibold text-violet-700 rounded-lg hover:bg-violet-100/80 hover:text-violet-800 transition-colors shadow-2xs cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                title="Buscar soluções contextuais em FAQs, orientações, dúvidas técnicas e chamados usando IA"
              >
                {isSearchingSolution ? <Loader2 className="h-3.5 w-3.5 animate-spin text-violet-600" /> : <Sparkles className="h-3.5 w-3.5 text-violet-600" />}
                {isSearchingSolution ? 'Buscando na Base...' : 'Buscar Solução (IA)'}
              </button>
            </div>
          </div>

          {/* Verificações Section */}
          <div className="mb-4 p-4 bg-slate-50 border border-slate-100 rounded-lg">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-bold text-slate-800">Verificações</h3>
              <button
                type="button"
                onClick={() => setIsCreatingVerif(!isCreatingVerif)}
                className="flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-800 transition-colors cursor-pointer"
                title="Cadastrar verificação no próprio chamado"
              >
                <Plus className="h-3.5 w-3.5" />
                {isCreatingVerif ? "Fechar formulário" : "Cadastrar verificação"}
              </button>
            </div>

            {/* Inline Creation Form for Verificações */}
            {isCreatingVerif && (
              <div className="mb-4 p-3 bg-white border border-blue-200 rounded-lg shadow-2xs space-y-2 animate-in fade-in duration-150">
                <div className="text-xs font-bold text-blue-700 uppercase tracking-wide">Nova Verificação</div>
                <input
                  type="text"
                  value={newVerifName}
                  onChange={(e) => setNewVerifName(e.target.value)}
                  placeholder="Nome (ex: Ping no Servidor)"
                  className="w-full px-3 py-1.5 border border-slate-200 rounded-md text-xs text-slate-800 focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
                <input
                  type="text"
                  value={newVerifDesc}
                  onChange={(e) => setNewVerifDesc(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleAddVerificationInForm()}
                  placeholder="Descrição do que deve ser checado..."
                  className="w-full px-3 py-1.5 border border-slate-200 rounded-md text-xs text-slate-800 focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setIsCreatingVerif(false)}
                    className="px-3 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded transition-colors"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    onClick={handleAddVerificationInForm}
                    disabled={!newVerifName.trim() || !newVerifDesc.trim()}
                    className="px-3 py-1 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded transition-colors disabled:opacity-50"
                  >
                    Adicionar
                  </button>
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
              {(appSettings.verifications || []).map((verif, index) => {
                const allSelectedIds = [...(ticket.selectedVerifications || []), ...(ticket.selectedProcedures || [])];
                const globalIndex = allSelectedIds.indexOf(verif.id);
                const isChecked = globalIndex !== -1;
                return (
                  <div 
                    key={verif.id} 
                    draggable={true}
                    onDragStart={() => setDraggedVerifIndex(index)}
                    onDragEnd={() => setDraggedVerifIndex(null)}
                    onDragOver={(e) => handleDragOverVerif(e, index)}
                    className={`flex items-center gap-1.5 group/item hover:bg-slate-100/70 p-1 rounded-md transition-colors border border-transparent ${
                      draggedVerifIndex === index 
                        ? "opacity-30 border-dashed border-blue-400 bg-blue-50/50 scale-[0.98]" 
                        : ""
                    }`}
                  >
                    <div 
                      className="cursor-grab active:cursor-grabbing text-slate-300 hover:text-slate-500 shrink-0 p-0.5 rounded hover:bg-slate-200/50 opacity-0 group-hover/item:opacity-100 transition-opacity"
                      title="Arraste para reordenar"
                    >
                      <GripVertical className="h-3.5 w-3.5" />
                    </div>
                    <div className="relative flex items-center justify-center shrink-0">
                      <input 
                        type="checkbox" 
                        id={`verif-${verif.id}`}
                        checked={isChecked}
                        onChange={(e) => {
                          const currentVerifs = ticket.selectedVerifications || [];
                          const updatedVerifs = e.target.checked 
                            ? [...currentVerifs, verif.id]
                            : currentVerifs.filter(id => id !== verif.id);
                          handleChange('selectedVerifications', updatedVerifs);
                        }}
                        className="w-4 h-4 text-blue-600 rounded border-slate-300 focus:ring-blue-500"
                      />
                      {isChecked && (
                        <div className="absolute -top-2 -right-2 bg-blue-600 text-white text-[9px] font-bold w-3.5 h-3.5 rounded-full flex items-center justify-center pointer-events-none shadow-sm border border-white">
                          {globalIndex + 1}
                        </div>
                      )}
                    </div>
                    <label htmlFor={`verif-${verif.id}`} className="text-sm text-slate-700 font-medium cursor-pointer flex-1 truncate" title={verif.name}>
                      {verif.name}
                    </label>

                    <div className="flex items-center gap-0.5 opacity-0 group-hover/item:opacity-100 transition-opacity">
                      <button
                        type="button"
                        onClick={() => handleMoveVerification(index, 'up')}
                        disabled={index === 0}
                        className="p-0.5 text-slate-400 hover:text-blue-600 disabled:opacity-20 transition-colors"
                        title="Mover para trás/esquerda"
                      >
                        <ChevronUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleMoveVerification(index, 'down')}
                        disabled={index === (appSettings.verifications || []).length - 1}
                        className="p-0.5 text-slate-400 hover:text-blue-600 disabled:opacity-20 transition-colors"
                        title="Mover para frente/direita"
                      >
                        <ChevronDown className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div className="group relative shrink-0">
                      <Info className="h-3.5 w-3.5 text-slate-400 cursor-help" />
                      <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 w-48 p-2 bg-slate-800 text-white text-xs rounded shadow-lg opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none z-10">
                        {verif.description}
                        <div className="absolute top-full left-1/2 -translate-x-1/2 -mt-1 border-4 border-transparent border-t-slate-800"></div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={(e) => handleRemoveVerificationInForm(verif.id, e)}
                      className="p-0.5 text-slate-300 hover:text-red-600 opacity-0 group-hover/item:opacity-100 transition-opacity shrink-0 cursor-pointer"
                      title="Excluir verificação"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
            {(appSettings.verifications || []).length === 0 && !isCreatingVerif && (
              <p className="text-xs text-slate-400 italic">Nenhuma verificação cadastrada. Clique em '+ Cadastrar verificação' para adicionar.</p>
            )}
          </div>

          {/* Procedimentos Executados Section */}
          <div className="mb-6 p-4 bg-slate-50 border border-slate-100 rounded-lg">
            <div className="flex items-center justify-between mb-3">
              <label className="block text-slate-500 text-xs font-bold uppercase tracking-wider">Procedimentos Executados</label>
              <button
                type="button"
                onClick={() => setIsCreatingProc(!isCreatingProc)}
                className="flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-800 transition-colors cursor-pointer"
                title="Cadastrar procedimento no próprio chamado"
              >
                <Plus className="h-3.5 w-3.5" />
                {isCreatingProc ? "Fechar formulário" : "Cadastrar procedimento"}
              </button>
            </div>

            {/* Inline Creation Form for Procedimentos */}
            {isCreatingProc && (
              <div className="mb-4 p-3 bg-white border border-blue-200 rounded-lg shadow-2xs space-y-2 animate-in fade-in duration-150">
                <div className="text-xs font-bold text-blue-700 uppercase tracking-wide">Novo Procedimento</div>
                <input
                  type="text"
                  value={newProcName}
                  onChange={(e) => setNewProcName(e.target.value)}
                  placeholder="Comando / Nome (ex: gpupdate /force)"
                  className="w-full px-3 py-1.5 border border-slate-200 rounded-md text-xs text-slate-800 focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
                <input
                  type="text"
                  value={newProcDesc}
                  onChange={(e) => setNewProcDesc(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleAddProcedureInForm()}
                  placeholder="Descrição do procedimento..."
                  className="w-full px-3 py-1.5 border border-slate-200 rounded-md text-xs text-slate-800 focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
                <div className="flex items-center gap-2">
                  <span className="text-xs text-slate-500 font-medium">Cor de realce:</span>
                  <input
                    type="color"
                    value={newProcColor}
                    onChange={(e) => setNewProcColor(e.target.value)}
                    className="w-7 h-7 p-0.5 border border-slate-200 rounded cursor-pointer"
                    title="Selecione a cor do indicador"
                  />
                </div>
                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setIsCreatingProc(false)}
                    className="px-3 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded transition-colors"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    onClick={handleAddProcedureInForm}
                    disabled={!newProcName.trim() || !newProcDesc.trim()}
                    className="px-3 py-1 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded transition-colors disabled:opacity-50"
                  >
                    Adicionar
                  </button>
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
              {(appSettings.procedures || []).map((proc, index) => {
                const allSelectedIds = [...(ticket.selectedVerifications || []), ...(ticket.selectedProcedures || [])];
                const globalIndex = allSelectedIds.indexOf(proc.id);
                const isChecked = globalIndex !== -1;
                return (
                  <div 
                    key={proc.id} 
                    draggable={true}
                    onDragStart={() => setDraggedProcIndex(index)}
                    onDragEnd={() => setDraggedProcIndex(null)}
                    onDragOver={(e) => handleDragOverProc(e, index)}
                    className={`flex items-center gap-1.5 group/item hover:bg-slate-100/70 p-1 rounded-md transition-colors border border-transparent ${
                      draggedProcIndex === index 
                        ? "opacity-30 border-dashed border-blue-400 bg-blue-50/50 scale-[0.98]" 
                        : ""
                    }`}
                  >
                    <div 
                      className="cursor-grab active:cursor-grabbing text-slate-300 hover:text-slate-500 shrink-0 p-0.5 rounded hover:bg-slate-200/50 opacity-0 group-hover/item:opacity-100 transition-opacity"
                      title="Arraste para reordenar"
                    >
                      <GripVertical className="h-3.5 w-3.5" />
                    </div>
                    <div className="relative flex items-center justify-center shrink-0">
                      <input 
                        type="checkbox" 
                        id={`proc-${proc.id}`}
                        checked={isChecked}
                        onChange={(e) => {
                          const current = ticket.selectedProcedures || [];
                          const updated = e.target.checked 
                            ? [...current, proc.id]
                            : current.filter(id => id !== proc.id);
                          handleChange('selectedProcedures', updated);
                        }}
                        className="w-4 h-4 text-blue-600 rounded border-slate-300 focus:ring-blue-500"
                      />
                      {isChecked && (
                        <div className="absolute -top-2 -right-2 bg-blue-600 text-white text-[9px] font-bold w-3.5 h-3.5 rounded-full flex items-center justify-center pointer-events-none shadow-sm border border-white">
                          {globalIndex + 1}
                        </div>
                      )}
                    </div>
                    <label htmlFor={`proc-${proc.id}`} className="text-sm text-slate-700 font-medium cursor-pointer flex-1 truncate flex items-center gap-1.5" title={proc.name}>
                      {proc.color && (
                        <span 
                          className="w-2.5 h-2.5 rounded-full shrink-0" 
                          style={{ backgroundColor: proc.color }}
                          title={`Cor: ${proc.color}`}
                        />
                      )}
                      <span className="truncate">{proc.name}</span>
                    </label>
                    
                    <div className="flex items-center gap-0.5 opacity-0 group-hover/item:opacity-100 transition-opacity">
                      <button
                        type="button"
                        onClick={() => handleMoveProcedure(index, 'up')}
                        disabled={index === 0}
                        className="p-0.5 text-slate-400 hover:text-blue-600 disabled:opacity-20 transition-colors"
                        title="Mover para trás/esquerda"
                      >
                        <ChevronUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleMoveProcedure(index, 'down')}
                        disabled={index === (appSettings.procedures || []).length - 1}
                        className="p-0.5 text-slate-400 hover:text-blue-600 disabled:opacity-20 transition-colors"
                        title="Mover para frente/direita"
                      >
                        <ChevronDown className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div className="group relative shrink-0">
                      <Info className="h-3.5 w-3.5 text-slate-400 cursor-help" />
                      <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 w-48 p-2 bg-slate-800 text-white text-xs rounded shadow-lg opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none z-10">
                        {proc.description}
                        <div className="absolute top-full left-1/2 -translate-x-1/2 -mt-1 border-4 border-transparent border-t-slate-800"></div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={(e) => handleRemoveProcedureInForm(proc.id, e)}
                      className="p-0.5 text-slate-300 hover:text-red-600 opacity-0 group-hover/item:opacity-100 transition-opacity shrink-0 cursor-pointer"
                      title="Excluir procedimento"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
            {(appSettings.procedures || []).length === 0 && !isCreatingProc && (
              <p className="text-xs text-slate-400 italic">Nenhum procedimento cadastrado. Clique em '+ Cadastrar procedimento' para adicionar.</p>
            )}
          </div>

          {!ticket.isEscalated && (
            <div className="mb-6 p-4 bg-slate-50 border border-slate-100 rounded-lg flex flex-col gap-3">
              <div className="flex items-center gap-2">
                <input 
                  type="checkbox" 
                  id="problemSolved"
                  checked={ticket.problemSolved || false}
                  onChange={(e) => handleChange('problemSolved', e.target.checked)}
                  className="w-4 h-4 text-blue-600 rounded border-slate-300 focus:ring-blue-500 cursor-pointer"
                />
                <label htmlFor="problemSolved" className="text-sm text-slate-700 font-medium cursor-pointer">
                  Após os procedimentos, o problema foi solucionado?
                </label>
              </div>
              <div className="flex items-center gap-2">
                <input 
                  type="checkbox" 
                  id="clientValidated"
                  checked={ticket.clientValidated || false}
                  onChange={(e) => handleChange('clientValidated', e.target.checked)}
                  className="w-4 h-4 text-blue-600 rounded border-slate-300 focus:ring-blue-500 cursor-pointer"
                />
                <label htmlFor="clientValidated" className="text-sm text-slate-700 font-medium cursor-pointer">
                  Cliente validou o chamado?
                </label>
              </div>
            </div>
          )}
        </div>

        {aiError && (
          <div className="mb-4 p-4 bg-red-50 border border-red-200 text-red-800 rounded-lg flex items-start gap-3 relative animate-in fade-in slide-in-from-top-2 duration-200">
            <AlertTriangle className="h-5 w-5 text-red-600 shrink-0 mt-0.5" />
            <div className="flex-1 text-sm">
              <strong className="font-bold block mb-0.5">Erro no processamento da IA:</strong>
              <p className="leading-relaxed whitespace-pre-line">{aiError}</p>
              
              <div className="mt-3 flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={handleInstantFallbackStructure}
                  className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold transition-colors shadow-2xs flex items-center gap-1.5 cursor-pointer"
                  title="Gera a estrutura do chamado diretamente com os dados preenchidos, sem depender de servidores externos"
                >
                  <FileText className="h-3.5 w-3.5" />
                  Preencher Estrutura Padrão (Sem IA)
                </button>
              </div>

              {appSettings.aiProvider === 'openrouter' && aiError.toLowerCase().includes('unavailable') && (
                <div className="mt-2 text-xs text-red-700 font-medium bg-red-100/50 p-2 rounded border border-red-200/50">
                  💡 O modelo gratuito selecionado no OpenRouter está congestionado ou indisponível no momento. Tente selecionar outro modelo gratuito (como <strong className="font-bold">DeepSeek R1 Free</strong> ou <strong className="font-bold">Llama 3.3 70B Free</strong>) na barra superior ou nas Configurações!
                </div>
              )}
              {appSettings.aiProvider !== 'openrouter' && (aiError.toLowerCase().includes('unavailable') || aiError.toLowerCase().includes('high demand') || aiError.includes('503')) && (
                <div className="mt-2 text-xs text-red-700 font-medium bg-red-100/50 p-2 rounded border border-red-200/50">
                  💡 Os servidores do Google Gemini registraram pico temporário de demanda. O sistema tentou modelos reservas automaticamente. Você pode usar o botão acima <strong>Preencher Estrutura Padrão (Sem IA)</strong> para finalizar imediatamente ou tentar novamente em instantes.
                </div>
              )}
              {aiError.includes('PERMISSION_DENIED') && (
                <div className="mt-2 text-xs text-red-700 font-medium bg-red-100/50 p-2 rounded border border-red-200/50">
                  💡 Permissão negada pelo Google Gemini. Verifique se a chave GEMINI_API_KEY em Settings &gt; Secrets é válida e está ativa.
                </div>
              )}
            </div>
            <button 
              onClick={() => setAiError(null)}
              className="text-red-500 hover:text-red-700 p-1 rounded-full hover:bg-red-100 transition-colors"
              title="Fechar"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        <div className="flex items-center justify-between pt-6 mt-6 border-t border-slate-100">
          <button 
            onClick={handleFinalizeIA}
            disabled={!ticket.description.trim() || isAiLoading}
            className={cn(
              "flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-bold transition-colors shadow-sm",
              ticket.description.trim() && !isAiLoading
                ? "bg-indigo-50 text-indigo-700 border border-indigo-200 hover:bg-indigo-100" 
                : "text-slate-400 border border-slate-200 bg-slate-50 cursor-not-allowed"
            )}
          >
            {isAiLoading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Sparkles className="h-4 w-4" />
            )}
            {isAiLoading ? 'Processando...' : 'Finalizar (IA)'}
          </button>
          
          <button 
            type="button"
            onClick={handleSaveWithValidation}
            className="flex items-center gap-2 px-6 py-2.5 rounded-lg text-sm font-bold text-white bg-blue-600 hover:bg-blue-700 transition-colors shadow-sm cursor-pointer active:scale-95"
          >
            <Save className="h-4 w-4" />
            Gravar e finalizar
          </button>
        </div>
      </div>

      {/* Modal Sobreposto para Busca de Soluções sem IA */}
      <SolutionSearchModal
        isOpen={showNoAiSolutionModal}
        onClose={() => setShowNoAiSolutionModal(false)}
        description={ticket.description}
        appSettings={appSettings}
        finishedTickets={finishedTickets}
        ticket={ticket}
        onUpdate={onUpdate}
      />

      {/* Modal de Soluções Padrão */}
      {showPredefinedSolutions && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-2xl w-full max-h-[85vh] flex flex-col overflow-hidden">
            <div className="p-4 border-b border-slate-100 flex items-center justify-between bg-slate-50">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-emerald-100 text-emerald-700 rounded-lg">
                  <BookOpen className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="font-bold text-slate-800 text-base">Soluções Padrão</h3>
                  <p className="text-xs text-slate-500">Selecione uma resposta padrão para inserir no chamado</p>
                </div>
              </div>
              <button 
                type="button"
                onClick={() => setShowPredefinedSolutions(false)}
                className="p-1.5 hover:bg-slate-200/60 rounded-full text-slate-400 hover:text-slate-600 transition-colors cursor-pointer"
                title="Fechar"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="p-4 border-b border-slate-100 bg-white">
              <div className="relative">
                <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  value={predefinedSearchTerm}
                  onChange={(e) => setPredefinedSearchTerm(e.target.value)}
                  placeholder="Buscar soluções cadastradas por título ou conteúdo..."
                  className="w-full pl-9 pr-4 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  autoFocus
                />
              </div>
            </div>

            <div className="p-4 overflow-y-auto flex-1 space-y-3">
              {(() => {
                const solutions = (appSettings.predefinedSolutions || []).filter(s => 
                  !predefinedSearchTerm.trim() || 
                  s.title.toLowerCase().includes(predefinedSearchTerm.toLowerCase()) ||
                  s.content.toLowerCase().includes(predefinedSearchTerm.toLowerCase())
                );

                if (solutions.length === 0) {
                  return (
                    <div className="py-12 text-center text-slate-400">
                      <BookOpen className="h-10 w-10 mx-auto mb-2 opacity-30 text-emerald-600" />
                      <p className="text-sm font-medium">Nenhuma solução padrão encontrada.</p>
                      <p className="text-xs mt-1 text-slate-400">Você pode cadastrar novas soluções no menu lateral em <strong>Configurações &gt; Soluções Padrão</strong>.</p>
                    </div>
                  );
                }

                return solutions.map((sol) => {
                  const isCopied = copiedPredefinedId === sol.id;
                  const isHtmlCopied = copiedPredefinedHtmlId === sol.id;
                  return (
                    <div key={sol.id} className="p-3.5 bg-slate-50 hover:bg-slate-100/80 rounded-xl border border-slate-200 transition-all flex flex-col gap-2 group">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h4 className="font-bold text-sm text-slate-800">{sol.title}</h4>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard.writeText(stripAndFormatHtml(sol.content));
                              setCopiedPredefinedId(sol.id);
                              setTimeout(() => setCopiedPredefinedId(null), 2000);
                            }}
                            className={cn(
                              "px-2.5 py-1 text-xs font-semibold rounded-md border transition-all cursor-pointer flex items-center gap-1 shadow-2xs",
                              isCopied 
                                ? "bg-emerald-50 text-emerald-700 border-emerald-300"
                                : "bg-white border-slate-200 hover:bg-slate-50 text-slate-600"
                            )}
                            title="Copiar texto formatado para área de transferência"
                          >
                            {isCopied ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                            {isCopied ? 'Copiado!' : 'Copiar'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const hasHtmlTags = /<[a-z][\s\S]*>/i.test(sol.content || '');
                              const htmlToCopy = hasHtmlTags
                                ? sol.content
                                : buildStandardTicketHtml(sol.content, { ticket });
                              navigator.clipboard.writeText(htmlToCopy);
                              setCopiedPredefinedHtmlId(sol.id);
                              setTimeout(() => setCopiedPredefinedHtmlId(null), 2000);
                            }}
                            className={cn(
                              "px-2.5 py-1 text-xs font-semibold rounded-md border transition-all cursor-pointer flex items-center gap-1 shadow-2xs",
                              isHtmlCopied 
                                ? "bg-purple-50 text-purple-700 border-purple-300"
                                : "bg-white border-purple-200 hover:bg-purple-50 text-purple-700"
                            )}
                            title="Copiar código HTML da solução padrão"
                          >
                            {isHtmlCopied ? <Check className="h-3 w-3 text-purple-600" /> : <Code className="h-3 w-3" />}
                            {isHtmlCopied ? 'HTML Copiado!' : 'Copiar HTML'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const formattedContent = stripAndFormatHtml(sol.content);
                              const currentDesc = ticket.description?.trim();
                              const newDesc = currentDesc ? `${currentDesc}\n\n${formattedContent}` : formattedContent;
                              handleChange('description', newDesc);
                              setShowPredefinedSolutions(false);
                            }}
                            className="px-2.5 py-1 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-md transition-colors shadow-2xs cursor-pointer flex items-center gap-1"
                            title="Inserir na descrição do chamado"
                          >
                            <Check className="h-3 w-3" />
                            Aplicar no chamado
                          </button>
                        </div>
                      </div>
                      <p className="text-xs text-slate-600 line-clamp-3 whitespace-pre-line leading-relaxed bg-white/60 p-2 rounded-md border border-slate-200/50">
                        {stripAndFormatHtml(sol.content)}
                      </p>
                    </div>
                  );
                });
              })()}
            </div>

            <div className="p-3 bg-slate-50 border-t border-slate-100 flex justify-end">
              <button
                type="button"
                onClick={() => setShowPredefinedSolutions(false)}
                className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 text-sm font-semibold rounded-lg transition-colors cursor-pointer"
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
