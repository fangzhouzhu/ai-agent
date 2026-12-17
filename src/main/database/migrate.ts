import { workerData } from 'node:worker_threads'
import { ConversationStore } from './conversations'

// Complete the atomic first import before the renderer can start saving new chats.
new ConversationStore(workerData).close()
