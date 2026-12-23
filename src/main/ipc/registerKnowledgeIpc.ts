import { basename } from "node:path";
import { dialog, ipcMain } from "electron";
import { listRagFiles, removeRagFile } from "../rag";
import {
  listKnowledgeBases,
  createKnowledgeBase,
  updateKnowledgeBase,
  deleteKnowledgeBase,
  listDocuments,
  recoverInterruptedIndexes,
} from "../ragRepository";
import {
  ingestDocumentToKb,
  removeDocumentFromKb,
  rebuildDocumentIndex,
} from "../ragIndexer";
import { deleteKbVectors } from "../ragStore";
import { checkCapability } from '../runtime/capabilities';

export function registerKnowledgeIpcHandlers(): void {
  recoverInterruptedIndexes();
  ipcMain.handle("rag:list", () => {
    return listRagFiles();
  });

  ipcMain.handle("rag:remove", (_event, id: string) => {
    return removeRagFile(id);
  });

  ipcMain.handle("kb:list", () => {
    return listKnowledgeBases();
  });

  ipcMain.handle(
    "kb:create",
    (
      _event,
      data: {
        name: string;
        description?: string;
        chunkSize?: number;
        chunkOverlap?: number;
      },
    ) => {
      return createKnowledgeBase(data);
    },
  );

  ipcMain.handle(
    "kb:update",
    (_event, id: string, data: { name?: string; description?: string }) => {
      return updateKnowledgeBase(id, data);
    },
  );

  ipcMain.handle("kb:delete", async (_event, id: string) => {
    const docs = listDocuments(id);
    for (const doc of docs) {
      try {
        await removeDocumentFromKb(doc.id);
      } catch {
        // best-effort
      }
    }
    await deleteKbVectors(id);
    return deleteKnowledgeBase(id);
  });

  ipcMain.handle("kb:list-docs", (_event, kbId: string) => {
    return listDocuments(kbId);
  });

  ipcMain.handle("kb:add-files", async (event, kbId: string) => {
    const readiness = await checkCapability('document');
    if (readiness.status !== 'available') throw new Error(readiness.message);
    const result = await dialog.showOpenDialog({
      properties: ["openFile", "multiSelections"],
      filters: [
        {
          name: "Documents",
          extensions: ["txt", "md", "pdf", "docx", "csv", "json", "ts", "js"],
        },
        { name: "All Files", extensions: ["*"] },
      ],
    });

    if (result.canceled || result.filePaths.length === 0) return [];

    const added = [];
    for (const filePath of result.filePaths) {
      try {
        const doc = await ingestDocumentToKb(kbId, filePath, async (existing, sameSource) => {
          const choice = await dialog.showMessageBox({
            type: 'question', title: sameSource ? '更新知识库文档' : '发现同名文档',
            message: sameSource ? '用新内容更新「' + existing.fileName + '」？' : '已有其他来源的同名文档，是否同时保留？',
            detail: '已有来源：' + existing.originalPath + '\n本次选择：' + filePath + '\n' +
              (sameSource ? '新索引验证成功后才会替换旧内容。' : '两个来源都将参与检索，内容可能冲突。'),
            buttons: ['取消', sameSource ? '更新文档' : '同时保留'], defaultId: 0, cancelId: 0,
          });
          return choice.response === 1;
        });
        added.push(doc);
      } catch (err: unknown) {
        event.sender.send("kb:indexing-progress", {
          docId: "",
          kbId,
          status: "failed",
          message: `${basename(filePath)}: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
    }
    return added;
  });

  ipcMain.handle("kb:remove-doc", async (_event, docId: string) => {
    await removeDocumentFromKb(docId);
  });

  ipcMain.handle("kb:rebuild-doc", async (_event, docId: string) => {
    await rebuildDocumentIndex(docId);
  });
}
