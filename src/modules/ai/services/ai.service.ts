import {
  BadRequestException,
  BadGatewayException,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
  ConflictException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ChatRequestDto, RagQueryDto } from '../dto/chat.dto';
import { normalizeChatRequest } from '../dto/chat-limits';
import { NotesRepository } from '../../notes/repositories/notes.repository';
import { SpecializedDocumentsService } from '../../notes/services/specialized-documents.service';
import { extractSearchableText } from '../../notes/services/note-text-extractor';

export interface GeneratedAiImage {
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  data: string;
}

export interface AiChatResponse {
  edits?: Array<{ target: string; before: string; after: string }>;
  images?: GeneratedAiImage[];
  reply: string;
  model: string;
  provider: string;
  timestamp: string;
  userMessage?: StoredAiMessage;
  assistantMessage?: StoredAiMessage;
}

export interface StoredAiMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  error: boolean;
  images?: GeneratedAiImage[];
}

export interface AiHistoryPage {
  messages: StoredAiMessage[];
  hasMore: boolean;
  nextBefore: number | null;
}

export interface RagChunkHit {
  noteId: string;
  title: string;
  docType: string;
  space: string;
  snippet: string;
  score: number;
}

export interface RagIndexResult {
  indexedDocuments: number;
  indexedChunks: number;
}

export interface RagQueryResult {
  hits: RagChunkHit[];
}

@Injectable()
export class AiService {
  private readonly logger = new Logger(AiService.name);

  constructor(
    private readonly configService: ConfigService,
    @Optional() private readonly notesRepository?: NotesRepository,
    @Optional() private readonly specializedDocsService?: SpecializedDocumentsService,
  ) {}

  /**
   * Reenvía una solicitud ya autenticada a FastAPI, propietario de prompts y credenciales cloud.
   */
  async chat(dto: ChatRequestDto, userId: string): Promise<AiChatResponse> {
    return this.request<AiChatResponse>('POST', '/internal/chat', userId, normalizeChatRequest(dto));
  }

  async history(userId: string, before?: string, conversationId?: string): Promise<AiHistoryPage> {
    if (before !== undefined && (!/^\d+$/.test(before) || !Number.isSafeInteger(Number(before)) || Number(before) < 1)) {
      throw new BadRequestException('El cursor del historial no es válido.');
    }
    const params = new URLSearchParams();
    if (before) params.set('before', before);
    if (conversationId) params.set('conversationId', this.conversationId(conversationId));
    return this.request<AiHistoryPage>('GET', `/internal/history${params.size ? `?${params}` : ''}`, userId);
  }

  async clearHistory(userId: string, conversationId?: string): Promise<{ cleared: boolean }> {
    return this.request('DELETE', `/internal/history${conversationId ? `?conversationId=${this.conversationId(conversationId)}` : ''}`, userId);
  }

  conversations(userId: string) { return this.request('GET', '/internal/conversations', userId); }
  createConversation(userId: string, title: string) { return this.request('POST', '/internal/conversations', userId, { title }); }
  renameConversation(userId: string, id: string, title: string) { return this.request('PATCH', `/internal/conversations/${this.conversationId(id)}`, userId, { title }); }
  deleteConversation(userId: string, id: string) { return this.request('DELETE', `/internal/conversations/${this.conversationId(id)}`, userId); }

  async indexSpaceRag(userId: string, space?: string): Promise<RagIndexResult> {
    if (!this.notesRepository) {
      throw new ServiceUnavailableException('El repositorio de notas no está disponible para indexar RAG.');
    }
    const normalizedSpace = space?.trim();
    const notes = await this.notesRepository.findAllByUser(
      userId,
      normalizedSpace && normalizedSpace !== 'all' ? normalizedSpace : undefined,
    );

    const payloadDocs: Array<{
      noteId: string;
      title: string;
      docType: string;
      space: string;
      text: string;
    }> = [];

    for (const note of notes) {
      const { contentFile: _ignored, ...noteObj } = note as typeof note & { contentFile?: string | null };
      const hydrated = this.specializedDocsService
        ? await this.specializedDocsService.hydrateDocument(noteObj)
        : noteObj;
      const text = extractSearchableText(hydrated).trim();
      if (!text) continue;
      payloadDocs.push({
        noteId: hydrated._id,
        title: (hydrated.title || 'Sin título').slice(0, 300),
        docType: (hydrated.docType || 'note').slice(0, 40),
        space: (hydrated.space || 'General').slice(0, 200),
        text: text.slice(0, 480_000),
      });
    }

    if (!payloadDocs.length) {
      return { indexedDocuments: 0, indexedChunks: 0 };
    }

    let indexedDocuments = 0;
    let indexedChunks = 0;
    for (let i = 0; i < payloadDocs.length; i += 250) {
      const batch = payloadDocs.slice(i, i + 250);
      const res = await this.request<RagIndexResult>('POST', '/internal/rag/index', userId, {
        documents: batch,
      });
      indexedDocuments += res.indexedDocuments || 0;
      indexedChunks += res.indexedChunks || 0;
    }

    return { indexedDocuments, indexedChunks };
  }

  async querySpaceRag(userId: string, dto: RagQueryDto): Promise<RagQueryResult> {
    const normalizedSpace = dto.space?.trim();
    return this.request<RagQueryResult>('POST', '/internal/rag/query', userId, {
      query: dto.query,
      ...(normalizedSpace && normalizedSpace !== 'all' ? { space: normalizedSpace } : {}),
      ...(dto.limit ? { limit: dto.limit } : {}),
    });
  }

  private conversationId(id: string): string {
    if (!/^(default|[a-f0-9-]{36})$/.test(id)) throw new BadRequestException('Chat no válido.');
    return id;
  }

  private async request<T>(method: string, path: string, userId: string, body?: object): Promise<T> {
    if (!userId?.trim() || userId.length > 200) throw new UnauthorizedException();
    const serviceUrl = this.configService.get<string>('AI_SERVICE_URL')?.replace(/\/$/, '');
    const serviceToken = this.configService.get<string>('AI_SERVICE_TOKEN')?.trim();
    if (!serviceUrl || !serviceToken) {
      this.logger.error('AI bridge is not configured');
      throw new ServiceUnavailableException('El servicio de IA no está configurado.');
    }

    const configuredTimeout = Number(this.configService.get<string>('AI_SERVICE_TIMEOUT_MS'));
    const timeout = Number.isFinite(configuredTimeout) ? configuredTimeout : 1_260_000;
    try {
      const response = await fetch(`${serviceUrl}${path}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          'x-ai-service-token': serviceToken,
          'x-weave-user-id': userId,
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(timeout),
      });
      if (!response.ok) {
        if (response.status === 409) {
          throw new ConflictException('La conversación cambió o tiene una respuesta pendiente. Recarga el historial.');
        }
        if (response.status === 422) {
          const diagnostic = await this.validationDiagnostic(response);
          this.logger.error(`AI service validation failed: ${diagnostic}`);
          throw new BadRequestException(
            `La solicitud de IA contiene campos inválidos: ${diagnostic}`,
          );
        }
        this.logger.error(`AI service responded with HTTP ${response.status}`);
        throw new BadGatewayException('El servicio de IA no pudo completar la solicitud.');
      }
      return (await response.json()) as T;
    } catch (error) {
      if (error instanceof BadGatewayException || error instanceof BadRequestException || error instanceof ConflictException) {
        throw error;
      }
      this.logger.error('AI service request failed without logging request content');
      throw new BadGatewayException(
        'No se pudo conectar con el servicio de IA. Intenta nuevamente en unos segundos.'
      );
    }
  }

  /** Extrae solo ubicación y tipo de error; nunca registra inputs o cuerpos completos. */
  private async validationDiagnostic(response: Response): Promise<string> {
    try {
      const payload = (await response.json()) as { detail?: unknown };
      if (Array.isArray(payload.detail)) {
        const details = payload.detail.slice(0, 10).flatMap((item: unknown) => {
          if (!item || typeof item !== 'object') return [];
          const { loc, type } = item as { loc?: unknown; type?: unknown };
          if (
            !Array.isArray(loc) ||
            !loc.every((part) => typeof part === 'string' || typeof part === 'number') ||
            typeof type !== 'string'
          ) return [];
          return [`${loc.join('.')} (${type})`];
        });
        if (details.length) return details.join(', ');
      }
    } catch {
      // Un error sin JSON conserva un diagnóstico genérico y seguro.
    }
    return 'contrato interno no válido';
  }
}
