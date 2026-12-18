import { v4 as uuidv4 } from "uuid";
import type { DocumentAttachment, ImageAttachment, Task, CodeChange } from "../../../preload/index";

export interface MessageModelInfo {
  evidence?: import('../../../shared/evidence').EvidenceSnapshot;
  model: string;
  scene: string;
  skill?: string;
  routeMs?: number;
  diagnostics?: {
    routeMs?: number;
    firstToolCallMs?: number;
    toolCount?: number;
    toolTotalMs?: number;
    lastToolFinishedMs?: number;
    finalAnswerStartMs?: number;
    firstTokenMs?: number;
    totalMs?: number;
  };
}

export interface Message {
  id: string;
  role: "user" | "assistant";
  content: string;
  attachments?: ImageAttachment[];
  documentAttachments?: DocumentAttachment[];
  task?: Task;
  toolCalls?: { toolName: string; input: unknown }[];
  toolResults?: { toolName: string; result: string }[];
  fileChanges?: CodeChange[];
  modelInfo?: MessageModelInfo;
  ragContextId?: string;
  durationMs?: number;
  firstTokenMs?: number;
  isStreaming?: boolean;
  isError?: boolean;
  isStopped?: boolean;
  bookmarked?: boolean;
}

export interface ConvMeta {
  id: string;
  title: string;
  agentProfileId: string | null;
  knowledgeBaseId?: string | null;
  projectId?: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface Conversation extends ConvMeta {
  messages: Message[];
  loaded: boolean;
  historyBefore?: string;
}

export function createConversation(
  agentProfileId: string | null,
): Conversation {
  return {
    id: uuidv4(),
    title: "新对话",
    agentProfileId,
    messages: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
    loaded: true,
  };
}

export function createMessage(
  role: "user" | "assistant",
  content: string,
  attachments?: ImageAttachment[],
  documentAttachments?: DocumentAttachment[],
): Message {
  return {
    id: uuidv4(),
    role,
    content,
    attachments,
    documentAttachments,
  };
}

export function generateTitle(firstMessage: string): string {
  const maxLen = 24;
  const clean = firstMessage.trim().replace(/\n/g, " ");
  return clean.length > maxLen ? `${clean.slice(0, maxLen)}...` : clean;
}

export function toStoredMessage(m: Message) {
  return {
    id: m.id,
    role: m.role,
    content: m.content,
    attachments: m.attachments,
    documentAttachments: m.documentAttachments,
    task: m.task,
    toolCalls: m.toolCalls,
    toolResults: m.toolResults,
    fileChanges: m.fileChanges,
    modelInfo: m.modelInfo,
    ragContextId: m.ragContextId,
    durationMs: m.durationMs,
    firstTokenMs: m.firstTokenMs,
    isError: m.isError,
    isStopped: m.isStopped,
    bookmarked: m.bookmarked,
  };
}
