// A prova mede o adaptador real, não uma cópia aproximada da estrutura enviada ao provedor.
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { CHAT_PROTOCOLS, PROTOCOLS, type ChatRequest } from '../models/chat-protocols';
import { MAX_OUTPUT_TOKENS, contextEnvelope, estimateChatPayload } from './context-budget';

describe('context-budget', () => {
  // A1 (phase 12, F1): a reserva de saída é o menor entre o teto base, 25% da janela efetiva e a capacidade de saída confirmada; o orçamento de entrada é o que sobra depois dela e da margem.
  // Os números são os da spec, escritos à mão (e não recalculados pela mesma fórmula), para o teste reprovar uma regra trocada.
  it('A1: reserva de saída por janela e por capacidade confirmada, com o orçamento de entrada que sobra', () => {
    expect(MAX_OUTPUT_TOKENS).toBe(32_768);
    for (const [window, outputReserve, inputBudget] of [[65536, 16384, 47104], [131072, 32768, 96256], [262144, 32768, 227328], [524288, 32768, 489472]] as const) {
      expect(contextEnvelope(window, MAX_OUTPUT_TOKENS)).toEqual({ window, outputReserve, margin: 2048, inputBudget });
    }
    // Capacidade de saída confirmada menor que o resto limita a reserva e devolve o espaço à entrada; maior ou igual não a aumenta.
    expect(contextEnvelope(262144, MAX_OUTPUT_TOKENS, 4096)).toEqual({ window: 262144, outputReserve: 4096, margin: 2048, inputBudget: 256_000 });
    expect(contextEnvelope(65536, MAX_OUTPUT_TOKENS, 4096).outputReserve).toBe(4096);
    expect(contextEnvelope(65536, MAX_OUTPUT_TOKENS, 384_000).outputReserve).toBe(16384);
    expect(contextEnvelope(524288, MAX_OUTPUT_TOKENS, 131_072).outputReserve).toBe(32768);
    // Janela efetiva fora das opções (a capacidade de contexto do modelo limitando a escolha): 25% arredondado para baixo, e o teto base explícito menor ainda manda.
    expect(contextEnvelope(100_001, MAX_OUTPUT_TOKENS).outputReserve).toBe(25_000);
    expect(contextEnvelope(65536, 8192).outputReserve).toBe(8192);
    // O orçamento de entrada nunca fica negativo, mesmo numa janela absurdamente pequena.
    expect(contextEnvelope(1000, MAX_OUTPUT_TOKENS)).toMatchObject({ outputReserve: 250, inputBudget: 0 });
  });

  it.each(CHAT_PROTOCOLS)('conta corpo, schemas, escapes e pares no protocolo %s', (protocol) => {
    const request: ChatRequest = { model: 'opencode/deepseek-v4.1-flash', sessionId: 'private-header-only', maxTokens: 8192, turns: [
      { role: 'system', text: 'Regras' }, { role: 'user', text: '漢字🐾\\\n"'.repeat(200) },
      { role: 'assistant', text: '', toolCalls: [{ id: 'call', name: 'query', arguments: '{"value":"á"}' }] },
      { role: 'tool', callId: 'call', name: 'query', text: '{"rows":["é"]}' },
    ], tools: [{ name: 'query', description: 'Dados', parameters: { type: 'object', properties: { value: { type: 'string' } } } }] };
    const estimate = estimateChatPayload(request, protocol);
    expect(estimate.payloadBytes).toBe(Buffer.byteLength(JSON.stringify(PROTOCOLS[protocol].body(request)), 'utf8'));
    expect(estimate.estimatedInputTokens).toBeGreaterThan(estimate.payloadBytes);
    expect(estimateChatPayload({ ...request, sessionId: 'different' }, protocol)).toEqual(estimate);
    expect(estimate.reliable).toBe(true);
  });

  it('com o teto base explícito de 8.192 a reserva nunca o ultrapassa nos quatro presets (64k a 512k), incluindo o teto visual conhecido', () => {
    for (const window of [65536, 131072, 262144, 524288]) expect(contextEnvelope(window, 8192)).toEqual({ window, outputReserve: 8192, margin: 2048, inputBudget: window - 8192 - 2048 });
    // Janela efetiva menor que todo preset (capacidade confirmada do modelo limitando a escolha): a conta é a mesma, a função não depende da lista de opções.
    expect(contextEnvelope(32768, 8192)).toEqual({ window: 32768, outputReserve: 8192, margin: 2048, inputBudget: 22528 });
    expect(contextEnvelope(32768, 8192, 4096).outputReserve).toBe(4096);
    const image = estimateChatPayload({ model: 'opencode/deepseek-v4.1-flash', sessionId: 'test', maxTokens: 8192, turns: [{ role: 'user', text: 'Imagem', images: [{ mediaType: 'image/jpeg', base64: 'eA==' }] }] }, 'chat_completions');
    expect(image).toMatchObject({ reliable: true, images: 1, imageTokens: 1024 });
  });

  it('conta múltiplas imagens pelo teto visual e preserva integralmente texto, schemas e payload enviado', () => {
    const request: ChatRequest = { model: 'opencode/deepseek-v4.1-flash', sessionId: 'test', maxTokens: 8192, turns: [
      { role: 'system', text: 'Regras\\"漢字' }, { role: 'user', text: 'Compare duas imagens', images: [
        { mediaType: 'image/jpeg', base64: Buffer.alloc(40_000, 1).toString('base64') },
        { mediaType: 'image/jpeg', base64: Buffer.alloc(70_000, 2).toString('base64') },
      ] },
    ], tools: [{ name: 'query', description: 'Descrição UTF-8', parameters: { type: 'object', properties: { value: { type: 'string' } } } }] };
    const bodyBefore = JSON.stringify(PROTOCOLS.chat_completions.body(request));
    const hashBefore = createHash('sha256').update(bodyBefore).digest('hex');
    const textualRequest: ChatRequest = { ...request, turns: request.turns.map((turn) => turn.role === 'user' ? { ...turn, images: turn.images?.map((image) => ({ ...image, base64: '' })) } : turn) };
    const textualBytes = Buffer.byteLength(JSON.stringify(PROTOCOLS.chat_completions.body(textualRequest)), 'utf8');
    const estimate = estimateChatPayload(request, 'chat_completions');
    expect(estimate).toMatchObject({ reliable: true, images: 2, imageTokens: 2048, payloadBytes: textualBytes });
    expect(estimate.estimatedInputTokens).toBe(textualBytes + estimate.framingTokens + 2048);
    expect(estimate.estimatedInputTokens).toBeLessThan(contextEnvelope(32768, 8192).inputBudget);
    expect(estimateChatPayload({ ...request, turns: [...request.turns, { role: 'user', text: 'é'.repeat(500) }] }, 'chat_completions').payloadBytes).toBeGreaterThan(textualBytes + 1000);
    expect(createHash('sha256').update(JSON.stringify(PROTOCOLS.chat_completions.body(request))).digest('hex')).toBe(hashBefore);
    expect(JSON.stringify(PROTOCOLS.chat_completions.body(request))).toBe(bodyBefore);
  });

  it('mantém imagem sem teto confiável para outro provedor, ID ou protocolo', () => {
    const request: ChatRequest = { model: 'opencode/deepseek-v4.1-flash', sessionId: 'test', maxTokens: 8192, turns: [{ role: 'user', text: 'Imagem', images: [{ mediaType: 'image/jpeg', base64: 'YWJjZA==' }] }] };
    for (const protocol of ['responses', 'messages'] as const) expect(estimateChatPayload(request, protocol)).toMatchObject({ reliable: false, images: 1, imageTokens: 0 });
    expect(estimateChatPayload(request, 'chat_completions', 'other')).toMatchObject({ reliable: false, imageTokens: 0 });
    for (const model of ['opencode/vision-model', 'deepseek-v4.1', 'deepseek-v4.1-flash-other']) expect(estimateChatPayload({ ...request, model }, 'chat_completions')).toMatchObject({ reliable: false, imageTokens: 0 });
    expect(estimateChatPayload(request, 'messages').payloadBytes).toBe(Buffer.byteLength(JSON.stringify(PROTOCOLS.messages.body(request)), 'utf8'));
  });
});
